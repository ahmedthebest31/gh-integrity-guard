/**
 * @fileoverview Local storage with a time to live, and the token wrapper.
 *
 * What the encryption here does and does not do
 * ---------------------------------------------
 * The optional Personal Access Token is encrypted with AES-GCM through the
 * browser's Web Crypto API before it is written to chrome.storage.local. That
 * protects the token at rest against anything that reads the storage file
 * without running this extension: a synced profile backup, a copied profile
 * folder, a storage dump pasted into a bug report. The token is never sent to
 * any server of ours, and there is no server of ours.
 *
 * It is not protection against someone who can run code inside the extension or
 * inside the browser profile, because the AES key is stored in the same
 * chrome.storage.local area as the ciphertext, and the extension has to be able
 * to decrypt without a passphrase. Anyone who can read the ciphertext can read
 * the key sitting next to it. What actually keeps the token safe is that it
 * never leaves the browser, that it only needs public read access, and that it
 * can be revoked on GitHub at any time.
 *
 * The scoring cache is not encrypted. It holds no secrets: public repository
 * numbers and the score computed from them.
 */

/**
 * Stores a value in chrome.storage.local with an expiration time.
 * @param {string} key - The key under which the value is stored.
 * @param {any} value - The value to store.
 * @param {number} [ttlInMinutes=1440] - Time to live in minutes (default 24 hours).
 * @returns {Promise<void>}
 */
/**
 * Stores a value in chrome.storage.local with an expiration time.
 * @param {string} key - The key under which the value is stored.
 * @param {any} value - The value to store.
 * @param {number} [ttlInMinutes=1440] - Time to live in minutes (default 24 hours).
 * @returns {Promise<void>}
 */
export const setWithExpiry = async (key, value, ttlInMinutes = 1440) => {
  const item = {
    value: value,
    expiry: Date.now() + ttlInMinutes * 60000,
  };
  try {
    await chrome.storage.local.set({ [key]: item });
  } catch (error) {
    // The one moment the store has to shrink is when it will not take a write.
    // Pruning here keeps the common path to a single set() instead of reading
    // the whole store on every score.
    await pruneExpired();
    try {
      await chrome.storage.local.set({ [key]: item });
    } catch (retryError) {
      console.error(`Error saving to storage with key ${key}:`, retryError);
    }
  }
};

/**
 * Removes every entry whose time to live has passed.
 * @returns {Promise<void>}
 */
const pruneExpired = async () => {
  try {
    const all = await chrome.storage.local.get(null);
    const now = Date.now();
    const stale = Object.keys(all).filter((key) => {
      const item = all[key];
      return item && typeof item === 'object' && typeof item.expiry === 'number' && now > item.expiry;
    });
    if (stale.length > 0) await chrome.storage.local.remove(stale);
  } catch (error) {
    console.warn('[gh-integrity-guard] Could not prune expired entries.', error);
  }
};



/**
 * Retrieves a value from chrome.storage.local, checking its TTL.
 * @param {string} key - The key to retrieve.
 * @returns {Promise<any|null>} The stored value, or null if expired or not found.
 */
export const getWithExpiry = async (key) => {
  try {
    const result = await chrome.storage.local.get(key);
    const item = result[key];
    
    if (!item) {
      return null;
    }
    
    // An entry with no numeric expiry (an older version, or a corrupted
    // write) is treated as expired rather than as valid forever.
    if (typeof item.expiry !== 'number' || Date.now() > item.expiry) {
      await chrome.storage.local.remove(key);
      return null;
    }

    return item.value;
  } catch (error) {
    console.error(`Error getting from storage with key ${key}:`, error);
    return null;
  }
};

/**
 * Retrieves or generates the AES-GCM key. The key lives in the same storage
 * area as the ciphertext it protects; see the note at the top of this file.
 * @returns {Promise<CryptoKey>}
 */
const KEY_NAME = '__integrity_guard_enc_key';

const importKeyString = async (keyString) => {
  const binaryDerString = atob(keyString);
  const binaryDer = new Uint8Array(binaryDerString.length);
  for (let i = 0; i < binaryDerString.length; i++) {
    binaryDer[i] = binaryDerString.charCodeAt(i);
  }
  return await crypto.subtle.importKey(
    "raw",
    binaryDer.buffer,
    { name: "AES-GCM" },
    true,
    ["encrypt", "decrypt"]
  );
};

const loadOrCreateKey = async () => {
  const result = await chrome.storage.local.get(KEY_NAME);
  const stored = result[KEY_NAME];
  if (stored) return await importKeyString(stored);

  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const exported = await crypto.subtle.exportKey("raw", key);
  const keyString = btoa(String.fromCharCode(...new Uint8Array(exported)));
  await chrome.storage.local.set({ [KEY_NAME]: keyString });

  // Another context (the options page, or the content script) may have written
  // its own key in the meantime. Whichever key is in storage now is the one the
  // ciphertext will be read with, so use that one instead of the one just made.
  const confirmed = await chrome.storage.local.get(KEY_NAME);
  if (confirmed[KEY_NAME] && confirmed[KEY_NAME] !== keyString) {
    return await importKeyString(confirmed[KEY_NAME]);
  }
  return key;
};

/**
 * Retrieves or generates the AES-GCM key, once per context. Two encrypt calls
 * racing here used to generate two keys and overwrite one with the other, which
 * left the first ciphertext unreadable for good.
 * @returns {Promise<CryptoKey>}
 */
let keyPromise = null;

const getEncryptionKey = async () => {
  keyPromise ??= loadOrCreateKey().catch((error) => {
    keyPromise = null;
    throw error;
  });
  return await keyPromise;
};

/**
 * Encrypts data (e.g., Personal Access Token) using AES-GCM.
 * @param {string} text - The plaintext to encrypt.
 * @returns {Promise<{iv: string, content: string}|null>}
 */
export const encryptData = async (text) => {
  try {
    const key = await getEncryptionKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encodedText = new TextEncoder().encode(text);
    
    const encryptedContent = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      encodedText
    );
    
    const encryptedContentArray = Array.from(new Uint8Array(encryptedContent));
    const ivArray = Array.from(iv);
    
    return {
      iv: btoa(String.fromCharCode(...ivArray)),
      content: btoa(String.fromCharCode(...encryptedContentArray))
    };
  } catch (error) {
    console.error("Encryption failed:", error);
    return null;
  }
};

/**
 * Decrypts data using AES-GCM.
 * @param {{iv: string, content: string}} encryptedObj - The encrypted object.
 * @returns {Promise<string|null>} The decrypted plaintext.
 */
export const decryptData = async (encryptedObj) => {
  try {
    const key = await getEncryptionKey();
    
    const ivString = atob(encryptedObj.iv);
    const iv = new Uint8Array(ivString.length);
    for (let i = 0; i < ivString.length; i++) {
      iv[i] = ivString.charCodeAt(i);
    }
    
    const contentString = atob(encryptedObj.content);
    const content = new Uint8Array(contentString.length);
    for (let i = 0; i < contentString.length; i++) {
      content[i] = contentString.charCodeAt(i);
    }
    
    const decryptedContent = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv },
      key,
      content
    );
    
    return new TextDecoder().decode(decryptedContent);
  } catch (error) {
    console.error("Decryption failed:", error);
    return null;
  }
};
