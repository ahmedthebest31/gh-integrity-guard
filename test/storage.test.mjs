import test from 'node:test';
import assert from 'node:assert/strict';

// chrome.storage.local is the only browser API the storage layer touches, so a
// small in-memory stand-in is enough to test it for real.
const area = new Map();
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => (area.has(key) ? { [key]: area.get(key) } : {}),
      set: async (entries) => { for (const [key, value] of Object.entries(entries)) area.set(key, value); },
      remove: async (key) => { area.delete(key); },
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
