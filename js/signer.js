// Loads the WebAssembly trading-key signer (web/signer, built from the same Go code the operator
// verifies with) and wraps its JSON-string API.

let ready = null;

export function loadSigner() {
  if (ready) return ready;
  ready = (async () => {
    if (typeof Go === "undefined") throw new Error("wasm_exec.js did not load");
    const go = new Go();
    const done = new Promise((res) => { globalThis.zySignerReady = res; });
    const resp = await fetch("build/zysigner.wasm");
    if (!resp.ok) throw new Error("the signer is missing: run web/build.sh");
    const { instance } = await WebAssembly.instantiateStreaming(resp, go.importObject);
    go.run(instance);
    await done;
    return globalThis.zySigner;
  })();
  return ready;
}

function call(fn, ...args) {
  const out = JSON.parse(fn(...args.map(String)));
  if (out.error) throw new Error(out.error);
  return out;
}

export async function generate() {
  const s = await loadSigner();
  return call(s.generate);
}

export async function publicKey(key) {
  const s = await loadSigner();
  return call(s.publicKey, key);
}

export async function domain(chainId, vault) {
  const s = await loadSigner();
  return call(s.domain, chainId, vault).domain;
}

export async function signOrder(key, chainId, vault, order) {
  const s = await loadSigner();
  return call(s.signOrder, key, chainId, vault, JSON.stringify(order));
}

export async function signWithdrawal(key, chainId, vault, w) {
  const s = await loadSigner();
  return call(s.signWithdrawal, key, chainId, vault, JSON.stringify(w));
}

export async function signMove(key, chainId, vault, m) {
  const s = await loadSigner();
  return call(s.signMove, key, chainId, vault, JSON.stringify(m));
}

export async function signCancel(key, chainId, vault, c) {
  const s = await loadSigner();
  return call(s.signCancel, key, chainId, vault, JSON.stringify(c));
}

export async function signReferral(key, chainId, vault, r) {
  const s = await loadSigner();
  return call(s.signReferral, key, chainId, vault, JSON.stringify(r));
}

export async function signWaiting(key, chainId, vault, r) {
  const s = await loadSigner();
  return call(s.signWaiting, key, chainId, vault, JSON.stringify(r));
}

export async function signCancelAll(key, chainId, vault, r) {
  const s = await loadSigner();
  return call(s.signCancelAll, key, chainId, vault, JSON.stringify(r));
}

export async function signAlerts(key, chainId, vault, r) {
  const s = await loadSigner();
  return call(s.signAlerts, key, chainId, vault, JSON.stringify(r));
}
