// Runs the test exchange (web/cmd/bnstatic) beside the page, so that the page stays quick while it works.
// The program is sent compressed and unpacked here, whatever the file host does.
importScripts("wasm_exec.js");

const feeds = new Map(); // id -> stop

// What opens a trading key with an authenticator app (2FA), kept in this browser because there is no server.
// Without it the key, which this browser keeps too, would stay shut after a reload.
globalThis.zyAuthenticators = {};
const answer = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const kept = (async () => {
  const open = indexedDB.open("zycord-demo", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("authenticators");
  const db = await answer(open), all = db.transaction("authenticators").objectStore("authenticators");
  const [ids, recs] = await Promise.all([answer(all.getAllKeys()), answer(all.getAll())]);
  ids.forEach((id, i) => { zyAuthenticators[id] = recs[i]; });
  return db;
})().catch(() => null); // a private window may refuse: then they last until the page is closed
globalThis.zyKeepAuthenticator = (id, rec) => kept.then((db) => {
  const at = db?.transaction("authenticators", "readwrite").objectStore("authenticators");
  if (rec === null) at?.delete(id); else at?.put(rec, id);
});
const started = (async () => {
  const resp = await fetch("exchange.wasm.gz");
  if (!resp.ok) throw new Error(`exchange.wasm.gz: ${resp.status}`);
  const bytes = await new Response(resp.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  await kept;
  const go = new Go();
  const ready = new Promise((res) => { globalThis.zyExchangeReady = res; });
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  go.run(instance).then(() => postMessage({ fatal: "it stopped" }));
  await ready;
  postMessage({ ready: true });
})();
started.catch((e) => postMessage({ fatal: String(e?.message || e) }));

onmessage = async ({ data: m }) => {
  try { await started; } catch { return; } // the page was told
  if (m.stop) { feeds.get(m.id)?.(); feeds.delete(m.id); return; }
  if (m.follow) { feeds.set(m.id, zyExchange.follow(m.path, (chunk) => postMessage({ id: m.id, chunk }))); return; }
  zyExchange.request(m.method, m.path, m.body, (status, type, body) => postMessage({ id: m.id, status, type, body }));
};
