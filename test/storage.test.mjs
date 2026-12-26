import test from 'node:test';
import assert from 'node:assert/strict';

// chrome.storage.local is the only browser API the storage layer touches, so a
// small in-memory stand-in is enough to test it for real.
const area = new Map();
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => {
        if (key === null || key === undefined) return Object.fromEntries(area);
        if (Array.isArray(key)) return Object.fromEntries(key.filter((k) => area.has(k)).map((k) => [k, area.get(k)]));
        return area.has(key) ? { [key]: area.get(key) } : {};
      },
      set: async (entries) => { for (const [key, value] of Object.entries(entries)) area.set(key, value); },
      remove: async (key) => {
        for (const k of (Array.isArray(key) ? key : [key])) area.delete(k);
      },
    },
  },
};

const { setWithExpiry, getWithExpiry, encryptData, decryptData } = await import('../src/storage.js');

test('a value round-trips through storage', async () => {
  await setWithExpiry('round_trip', { score: 42 }, 60);
  assert.deepEqual(await getWithExpiry('round_trip'), { score: 42 });
});

test('a missing key reads as null', async () => {
  assert.equal(await getWithExpiry('never_written'), null);
});

test('an expired entry is dropped on read', async () => {
  area.set('expired', { value: { score: 1 }, expiry: Date.now() - 1000 });
  assert.equal(await getWithExpiry('expired'), null);
  assert.equal(area.has('expired'), false, 'expired entry should be removed from storage');
});

test('an entry without an expiry is treated as expired', async () => {
  area.set('legacy', { value: 'x' });
  assert.equal(await getWithExpiry('legacy'), null);
});

test('the token wrapper round-trips and does not store plaintext', async () => {
  const secret = 'ghp_example_token_value_1234567890';
  const encrypted = await encryptData(secret);
  assert.ok(encrypted && encrypted.iv && encrypted.content);
  assert.ok(!JSON.stringify(encrypted).includes(secret), 'ciphertext must not contain the token');
  assert.equal(await decryptData(encrypted), secret);
});

test('decrypting tampered content fails closed', async () => {
  const encrypted = await encryptData('ghp_example_token_value_1234567890');
  const tampered = { iv: encrypted.iv, content: encrypted.content.slice(0, -4) + 'AAAA' };
  assert.equal(await decryptData(tampered), null);
});

test('a write that hits the quota prunes expired entries and retries', async () => {
  area.set('stale_one', { value: 'x', expiry: Date.now() - 60000 });
  area.set('stale_two', { value: 'y', expiry: Date.now() - 1000 });
  const realSet = chrome.storage.local.set;
  let failed = false;
  chrome.storage.local.set = async (entries) => {
    if (!failed) { failed = true; throw new Error('QUOTA_BYTES quota exceeded'); }
    return realSet(entries);
  };
  try {
    await setWithExpiry('fresh', { score: 7 }, 60);
  } finally {
    chrome.storage.local.set = realSet;
  }
  assert.equal(area.get('stale_one'), undefined, 'expired entries should be removed when the quota rejects a write');
  assert.equal(area.get('stale_two'), undefined);
  assert.ok(area.get('fresh'), 'the write should succeed after pruning');
});

test('a normal write does not read the whole store', async () => {
  let reads = 0;
  const realGet = chrome.storage.local.get;
  chrome.storage.local.get = async (key) => { reads += 1; return realGet(key); };
  try {
    await setWithExpiry('quiet', { score: 1 }, 60);
  } finally {
    chrome.storage.local.get = realGet;
  }
  assert.equal(reads, 0);
});

test('two encryptions that start together share one key', async () => {
  // A fresh module instance and an empty store, so neither call can find a key:
  // this is the race that used to leave the first ciphertext unreadable.
  area.clear();
  const fresh = await import('../src/storage.js?race');
  const [first, second] = await Promise.all([fresh.encryptData('first secret'), fresh.encryptData('second secret')]);
  assert.equal(await fresh.decryptData(first), 'first secret');
  assert.equal(await fresh.decryptData(second), 'second secret');
  assert.equal(typeof area.get('__integrity_guard_enc_key'), 'string');
});
