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

// checkRecords checks a file with an account's records (internal/ledger) and says what is in it. progress(done) hears how many
// of its batches are checked.
export async function checkRecords(file, chainId, vault, progress = () => {}) {
  const s = await loadSigner(), out = JSON.parse(await s.checkRecords(JSON.stringify(file), String(chainId), vault, progress));
  if (out.error) throw new Error(out.error);
  return out;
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

// A trader's record (web/signer/ring.go). body is {proof, keys}: a statement or proof, and the keys of its whole crowd.
export async function prove(key, chainId, vault, body) {
  const s = await loadSigner();
  return call(s.prove, key, chainId, vault, JSON.stringify(body));
}

export async function checkUnnamed(chainId, vault, body) {
  const s = await loadSigner();
  return call(s.checkUnnamed, chainId, vault, JSON.stringify(body));
}

export async function crowdPart(chainId, vault, body) {
  const s = await loadSigner();
  return call(s.crowdPart, chainId, vault, JSON.stringify(body));
}

export async function mark(key, chainId, vault) {
  const s = await loadSigner();
  return call(s.mark, key, chainId, vault);
}

export async function signNamed(key, chainId, vault, named) {
  const s = await loadSigner();
  return call(s.signNamed, key, chainId, vault, JSON.stringify(named));
}

export async function checkNamed(chainId, vault, { acct, name, at, x, y, sig }) {
  const s = await loadSigner();
  return call(s.checkNamed, chainId, vault, JSON.stringify({ acct, name, at }), x, y, sig);
}
