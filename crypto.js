// 共用的加解密工具（瀏覽器端）。
const STORE = "kcalbank.key";
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));

export async function deriveKey(password, enc) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64d(enc.salt), iterations: enc.iter }, base, 256);
  return new Uint8Array(bits);
}

async function importKey(raw) {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
}

export async function decryptData(rawKey, enc) {
  const key = await importKey(rawKey);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(enc.iv) }, key, b64d(enc.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

export function saveKey(raw) { localStorage.setItem(STORE, b64e(raw)); }
export function clearKey() { localStorage.removeItem(STORE); }
export async function loadKey() {
  const s = localStorage.getItem(STORE);
  if (!s) return null;
  try { return b64d(s); } catch { return null; }
}
