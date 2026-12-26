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
 * Removes entries whose time to live has passed. Expired entries used to sit in
 * storage until something happened to read them, so a browser that scored a few
 * hundred repositories kept every one of them for good. Called on every write,
 * which is one small local read and keeps the store bounded.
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

export const setWithExpiry = async (key, value, ttlInMinutes = 1440) => {
  try {
    const now = new Date();
    const item = {
      value: value,
      expiry: now.getTime() + ttlInMinutes * 60000,
    };
    await chrome.storage.local.set({ [key]: item });
    await pruneExpired();
  } catch (error) {
    console.error(`Error saving to storage with key ${key}:`, error);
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
const getEncryptionKey = async () => {
  const keyName = '__integrity_guard_enc_key';
  const result = await chrome.storage.local.get(keyName);
  let keyString = result[keyName];
  
  if (!keyString) {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
    const exported = await crypto.subtle.exportKey("raw", key);
    const exportedKeyBuffer = new Uint8Array(exported);
    keyString = btoa(String.fromCharCode(...exportedKeyBuffer));
    await chrome.storage.local.set({ [keyName]: keyString });
    return key;
  }
  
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
