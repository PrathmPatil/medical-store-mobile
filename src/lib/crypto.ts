import './polyfillRandom';
import { gcm } from '@noble/ciphers/aes.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/** Match Node crypto.scryptSync defaults used by desktop Electron app */
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, dkLen: 64 };
const ENC_PREFIX = 'enc:v1:';
const MASTER_KEY_ID = 'msm.secret.master';
export const SECRET_MASK_UNCHANGED = '__SECRET_UNCHANGED__';

export function hashPassword(password: string): string {
  const salt = bytesToHex(randomBytes(16));
  const hash = bytesToHex(scrypt(password, salt, SCRYPT_OPTS));
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const test = bytesToHex(scrypt(password, salt, SCRYPT_OPTS));
  if (test.length !== hash.length) return false;
  let ok = 0;
  for (let i = 0; i < test.length; i++) ok |= test.charCodeAt(i) ^ hash.charCodeAt(i);
  return ok === 0;
}

let cachedMasterKey: Uint8Array | null = null;

function getMasterKeySync(): Uint8Array {
  if (cachedMasterKey) return cachedMasterKey;
  if (Platform.OS === 'web') {
    cachedMasterKey = randomBytes(32);
    return cachedMasterKey;
  }
  try {
    const existing = SecureStore.getItem(MASTER_KEY_ID);
    if (existing && existing.length === 64) {
      cachedMasterKey = hexToBytes(existing);
      return cachedMasterKey;
    }
    const fresh = bytesToHex(randomBytes(32));
    SecureStore.setItem(MASTER_KEY_ID, fresh);
    cachedMasterKey = hexToBytes(fresh);
    return cachedMasterKey;
  } catch {
    if (!cachedMasterKey) cachedMasterKey = randomBytes(32);
    return cachedMasterKey;
  }
}

/** Prefer calling at app start so the OS keychain holds the AES master key. */
export async function ensureMasterKey(): Promise<void> {
  // expo-secure-store is unreliable on web; use an in-memory key for preview.
  if (Platform.OS === 'web') {
    if (!cachedMasterKey) {
      try {
        const fromLs = typeof localStorage !== 'undefined' ? localStorage.getItem(MASTER_KEY_ID) : null;
        if (fromLs && fromLs.length === 64) {
          cachedMasterKey = hexToBytes(fromLs);
          return;
        }
        const fresh = bytesToHex(randomBytes(32));
        if (typeof localStorage !== 'undefined') localStorage.setItem(MASTER_KEY_ID, fresh);
        cachedMasterKey = hexToBytes(fresh);
      } catch {
        cachedMasterKey = randomBytes(32);
      }
    }
    return;
  }
  try {
    let existing = await SecureStore.getItemAsync(MASTER_KEY_ID);
    if (!existing || existing.length !== 64) {
      existing = bytesToHex(randomBytes(32));
      await SecureStore.setItemAsync(MASTER_KEY_ID, existing);
    }
    cachedMasterKey = hexToBytes(existing);
  } catch {
    if (!cachedMasterKey) cachedMasterKey = randomBytes(32);
  }
}

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const aes = gcm(getMasterKeySync(), iv);
  const data = new TextEncoder().encode(plain);
  const sealed = aes.encrypt(data); // ciphertext || tag
  const tag = sealed.slice(sealed.length - 16);
  const enc = sealed.slice(0, sealed.length - 16);
  return `${ENC_PREFIX}${bytesToHex(iv)}:${bytesToHex(tag)}:${bytesToHex(enc)}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  const parts = stored.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  const iv = hexToBytes(ivHex);
  const tag = hexToBytes(tagHex);
  const enc = hexToBytes(dataHex);
  const sealed = new Uint8Array(enc.length + tag.length);
  sealed.set(enc, 0);
  sealed.set(tag, enc.length);
  const aes = gcm(getMasterKeySync(), iv);
  const plain = aes.decrypt(sealed);
  return new TextDecoder().decode(plain);
}

export function isEncryptedSecret(stored: string): boolean {
  return stored.startsWith(ENC_PREFIX);
}

export function maskSecret(stored: string): string {
  if (!stored) return '';
  try {
    const plain = isEncryptedSecret(stored) ? decryptSecret(stored) : stored;
    if (!plain) return '';
    if (plain.length <= 4) return '••••';
    return `••••••••${plain.slice(-4)}`;
  } catch {
    return '••••••••';
  }
}

export function prepareSecretForStorage(incoming: string, _existingStored: string): string | null {
  const value = incoming ?? '';
  if (value === SECRET_MASK_UNCHANGED || value.startsWith('••••')) return null;
  if (!value.trim()) return '';
  return encryptSecret(value.trim());
}
