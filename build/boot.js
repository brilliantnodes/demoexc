// Loaded before the page's own scripts: everything the page asks of its server ("api/...") goes to the
// test exchange running in this browser (worker.js) instead. No request of the page leaves it.
(() => {
  // A reload starts another exchange, in which an account number of the last one can be somebody else's. So what this
  // browser noted about the last one's orders and plans goes, unless another tab still shows it (it holds the lock).
  const past = /^zycord\.(orders|withdrawals|between|program|proofs)\./;
  const begin = async (tries = 4) => {
    const alone = await navigator.locks.request("zycord.demo", { ifAvailable: true }, (lock) => {
      if (lock) for (const k of Object.keys(localStorage)) if (past.test(k)) localStorage.removeItem(k);
      return !!lock;
    });
    if (!alone && tries) return setTimeout(begin, 100, tries - 1); // the page before this one may be going
    navigator.locks.request("zycord.demo", { mode: "shared" }, () => new Promise(() => {}));
  };
  navigator.locks && begin().catch(() => {}); // a browser that keeps nothing has nothing to forget

  const worker = new Worker("build/worker.js");
  const waiting = new Map(), feeds = new Map();
  let next = 1, broken = null;

  worker.onmessage = ({ data: m }) => {
    if (m.fatal) return fail(m.fatal);
    if (m.chunk !== undefined) return feeds.get(m.id)?.take(m.chunk);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    w.resolve(new Response(m.body, { status: m.status, headers: { "Content-Type": m.type } }));
  };
  worker.onerror = (e) => fail(e.message || "the browser refused it");

  function fail(why) {
    broken = new Error(`The demo could not run in this browser: ${why}. Try a current Chrome, Edge, Firefox or Safari.`);
    for (const w of waiting.values()) w.reject(broken);
    waiting.clear();
    const show = () => document.getElementById("view")?.replaceChildren(document.createTextNode(broken.message));
    document.readyState === "loading" ? addEventListener("DOMContentLoaded", show) : show();
  }

  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (what, opts = {}) => {
    if (typeof what !== "string" || !what.startsWith("api/")) return real(what, opts);
    if (broken) return Promise.reject(broken);
    return new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, method: opts.method || "GET", path: "/" + what, body: opts.body || "" });
    });
  };

  // The live feed (ui/js/feed.js) only needs addEventListener and close.
  globalThis.EventSource = class {
    constructor(url) {
      this.id = next++;
      this.on = {};
      this.rest = "";
      feeds.set(this.id, this);
      worker.postMessage({ id: this.id, follow: true, path: "/" + url });
    }
    addEventListener(name, f) { (this.on[name] ||= []).push(f); }
    close() { feeds.delete(this.id); worker.postMessage({ id: this.id, stop: true }); }
    take(text) {
      const events = (this.rest + text).split("\n\n");
      this.rest = events.pop();
      for (const ev of events) {
        let name = "message";
        const data = [];
        for (const line of ev.split("\n")) {
          if (line.startsWith("event:")) name = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        }
        if (data.length) for (const f of this.on[name] || []) f({ data: data.join("\n") });
      }
    }
  };
})();
