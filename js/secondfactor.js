// A second factor for the trading key: a passkey (this computer's screen lock, a phone or a
// security key). The key is what trades, so a code that only a server checks would not stop someone
// who has copied it. Here the passkey takes part in the encryption instead: the stored key opens
// only with the passcode AND a secret that the device works out for this site alone (WebAuthn's prf
// extension) and never gives to anyone else. If the device is lost, the recovery code takes its
// place; without that too, the trader's wallet can still ask for the exit.
//
// Stored form (v 2): the trading key under a random data key, and the data key wrapped once for
// the passkey and once for the recovery code, each together with the passcode.
//
// With an authenticator app instead (v 3, authenticator.js): the exchange's share takes the place of the
// passkey's secret. The share is also stored beside the trading key, under the same data key, so that
// whoever opens the key can take the authenticator off, even with the recovery code.

const ROUNDS = 310000; // PBKDF2-SHA-256, as in keystore.js
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------------------------------------------------------------- encryption

// wrapKey is the AES key made of the passcode and the second secret. Neither alone gives it.
async function wrapKey(pass, salt, second, use) {
  const p = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const first = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: ROUNDS, hash: "SHA-256" }, p, 256));
  const both = new Uint8Array(first.length + second.length);
  both.set(first);
  both.set(second, first.length);
  const k = await crypto.subtle.importKey("raw", both, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`zycord trading key, passcode and ${use}`) }, k,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function encrypt(key, bytes) {
  const iv = random(12);
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes)) };
}
const decrypt = async (key, { iv, ct }) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(ct)));

async function wrap(dataKey, pass, second, use) {
  const salt = random(16);
  return { use, salt: b64(salt), ...(await encrypt(await wrapKey(pass, salt, second, use), dataKey)) };
}

// protect seals `secret` for the passcode with the passkey's or the recovery code's secret.
// `passkey` is { id, salt, transports, secret } from createPasskey, `code` is from newCode.
export async function protect(secret, box, pass, passkey, code) {
  return { v: 2, ...(await sealed(secret, box, pass, passkey.secret, "passkey", code)),
    passkey: { id: passkey.id, salt: passkey.salt, transports: passkey.transports, phone: passkey.phone } };
}

// protectWithCode does the same for an authenticator app: `app` is { id, share } from the exchange, the share in hex.
export async function protectWithCode(secret, box, pass, app, code) {
  return { v: 3, ...(await sealed(JSON.stringify({ secret, share: app.share }), box, pass, unhex(app.share), "authenticator", code)), authenticator: { id: app.id } };
}

async function sealed(text, box, pass, second, use, code) {
  const dataKey = random(32);
  const k = await crypto.subtle.importKey("raw", dataKey, "AES-GCM", false, ["encrypt"]);
  return { kdf: "PBKDF2-SHA256", rounds: ROUNDS, x: box.x, y: box.y, vault: box.vault, created: box.created, ...(await encrypt(k, enc.encode(text))),
    wraps: [await wrap(dataKey, pass, second, use), await wrap(dataKey, pass, codeBytes(code), "recovery code")] };
}

const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));

// unprotect opens a v 2 or v 3 box with the passcode and the second secret, and gives the text in it.
export async function unprotect(box, pass, second, use) {
  const w = box.wraps.find((x) => x.use === use);
  let dataKey;
  try {
    dataKey = await decrypt(await wrapKey(pass, unb64(w.salt), second, use), w);
  } catch {
    throw new Error(use === "authenticator" ? "The passcode is not right." : `The passcode or the ${use} is not right.`); // the exchange has checked its code
  }
  return dec.decode(await decrypt(await crypto.subtle.importKey("raw", dataKey, "AES-GCM", false, ["decrypt"]), box));
}

// method is what opens the key besides the passcode: "passkey", "authenticator", or "" for nothing.
export const method = (box) => ({ 2: "passkey", 3: "authenticator" })[box?.v] || "";

export const isProtected = (box) => method(box) !== "";

export const valid = (box) => isProtected(box) && typeof box.ct === "string" && typeof box[method(box)]?.id === "string" && Array.isArray(box.wraps) && box.wraps.length === 2;

// ---------------------------------------------------------------- recovery code

const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I, L, O, U

// newCode is 125 random bits as five groups of five characters.
export const newCode = () => [...random(25)].map((b) => LETTERS[b & 31]).join("").replace(/(.{5})(?=.)/g, "$1-");

// plainCode reads a code as people type it; null if it cannot be one.
export function plainCode(text) {
  const s = String(text ?? "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return s.length === 25 && [...s].every((c) => LETTERS.includes(c)) ? s : null;
}

export function codeBytes(text) {
  const s = plainCode(text);
  if (!s) throw new Error("A recovery code has 25 letters and digits.");
  return enc.encode(s);
}

// ---------------------------------------------------------------- the passkey

// obstacle says why this browser cannot use a passkey here, or "".
export function obstacle(loc = location) {
  if (/^[\d.]+$|^\[/.test(loc.hostname)) return `Passkeys need this page under a name, not a number. Open ${loc.protocol}//localhost:${loc.port}/ instead and restore your backup there.`;
  if (!globalThis.PublicKeyCredential || !navigator.credentials) return "This browser has no passkeys. Try a current Edge, Chrome, Safari or Firefox.";
  return "";
}

export const PHONE = "A QR code appears. Scan it with your phone's camera. If Windows shows a list first, choose your phone in it. Bluetooth has to be on, on both.";

// handheld: this page is open on a phone itself, where a QR code for a phone makes no sense.
export const handheld = (nav = navigator) => nav.userAgentData?.mobile ?? /Android|iPhone|iPad/.test(nav.userAgent);

const NO_SECRET = "This passkey cannot protect a key. Try again with your phone or a security key, or update the device and the browser.";

const said = (e) => new Error(e.name === "NotAllowedError" ? "The passkey was cancelled or took too long. Nothing has changed." :
  e.name === "SecurityError" ? "The browser does not allow passkeys at this address." : e.message);

// onPhone asks for a passkey on a phone: the browser then goes to its QR code, or, where Windows shows the
// windows itself (Windows 11), it leaves this computer's own screen lock out and offers the phone.
export const onPhone = { hints: ["hybrid"] };

async function passkeySecret({ id, salt, transports, phone }) {
  let c;
  try {
    c = await navigator.credentials.get({ publicKey: { challenge: random(32), userVerification: "required", timeout: phone ? 300000 : 120000, ...(phone ? onPhone : {}),
      allowCredentials: [{ type: "public-key", id: unb64(id), transports: transports?.length ? transports : undefined }],
      extensions: { prf: { eval: { first: unb64(salt) } } } } });
  } catch (e) { throw said(e); }
  const first = c.getClientExtensionResults().prf?.results?.first;
  if (!first) throw new Error(NO_SECRET);
  return new Uint8Array(first);
}

// createPasskey makes a passkey on a device the trader picks, then uses it once: some devices
// create one that later gives no secret. phone: it is to be on a phone, by the browser's QR code.
export async function createPasskey(name, site, phone = false) {
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: { rp: { name: site }, user: { id: random(16), name, displayName: name }, challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], timeout: phone ? 300000 : 120000, ...(phone ? onPhone : {}),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required", ...(phone ? { authenticatorAttachment: "cross-platform" } : {}) }, extensions: { prf: {} } } });
  } catch (e) { throw said(e); }
  if (c.getClientExtensionResults().prf?.enabled === false) throw new Error(NO_SECRET);
  const passkey = { id: b64(c.rawId), salt: b64(random(32)), transports: c.response.getTransports?.() || [], phone };
  return { ...passkey, secret: await passkeySecret(passkey) };
}

// openProtected gives { secret, share }: the trading key, and with an authenticator its share. It opens with the
// recovery code or the exchange's share if one is given, else with the passkey.
export async function openProtected(box, pass, { code, share } = {}) {
  const text = code ? await unprotect(box, pass, codeBytes(code), "recovery code") :
    share ? await unprotect(box, pass, unhex(share), "authenticator") : await unprotect(box, pass, await passkeySecret(box.passkey), "passkey");
  return box.v === 3 ? JSON.parse(text) : { secret: text };
}
