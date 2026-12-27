// The trading key store: the key is made in this browser by the WebAssembly signer, encrypted
// with a passcode the trader chooses (PBKDF2-SHA-256, 310,000 rounds, AES-256-GCM, Web Crypto),
// and kept in this browser's local storage. It is decrypted into memory only while the page is
// unlocked. The server never sees it.

const STORE = "zycord.tradingKey.v1";
const ROUNDS = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pass, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ROUNDS, hash: "SHA-256" }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(secret, pub, pass, vault) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await derive(pass, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(secret)));
  return { v: 1, kdf: "PBKDF2-SHA256", rounds: ROUNDS, salt: b64(salt), iv: b64(iv), ct: b64(ct), x: pub.x, y: pub.y,
    vault, created: new Date().toISOString() };
}

export async function open(box, pass) {
  const k = await derive(pass, unb64(box.salt));
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k, unb64(box.ct));
    return dec.decode(pt);
  } catch {
    throw new Error("That passcode does not open this trading key.");
  }
}

export function load() {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function save(box) {
  localStorage.setItem(STORE, JSON.stringify(box));
}

export function forget() {
  localStorage.removeItem(STORE);
}

export function valid(box) {
  return box && box.v === 1 && typeof box.ct === "string" && /^0x[0-9a-f]{64}$/i.test(box.x) && /^0x[0-9a-f]{64}$/i.test(box.y);
}
