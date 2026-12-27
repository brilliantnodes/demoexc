// The owner wallet. In live mode this is the trader's own Zycord wallet (zcd ui) over its site
// connection on loopback (zycord-node docs/OPERATING.md, "Site connections, for integrators"):
// the page asks once to connect, the trader approves on the wallet's own screen, and every
// request lands on the wallet's approval screen. The wallet never tells the page its addresses.
// In sandbox mode the server simulates the wallet.

const TOKEN = "zycord.walletToken.v1";

export class ZcdWallet {
  constructor(connector) {
    this.base = connector.replace(/\/$/, "");
    this.token = sessionStorage.getItem(TOKEN) || "";
    this.kind = "zcd";
  }

  get connected() { return !!this.token; }

  async req(method, path, body, auth = true) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth) headers.Authorization = `Bearer ${this.token}`;
    let resp;
    try {
      resp = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error("Your Zycord wallet is not answering. Open it (zcd ui), unlock it, and turn on Site connections in Settings.");
    }
    const out = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      this.disconnectLocal();
      throw new Error("The wallet no longer knows this site. Connect again.");
    }
    if (!resp.ok) throw new Error(out.error || `wallet answered ${resp.status}`);
    return out;
  }

  // connect asks the wallet to show "this site wants to connect" and waits for the answer.
  async connect(onWaiting) {
    const { id } = await this.req("POST", "/v1/connect", undefined, false);
    onWaiting?.();
    for (let i = 0; i < 120; i++) {
      await sleep(1000);
      const st = await this.req("GET", `/v1/connect/${encodeURIComponent(id)}`, undefined, false);
      if (st.status === "approved" && st.token) {
        this.token = st.token;
        sessionStorage.setItem(TOKEN, st.token);
        return this.info();
      }
      if (st.status === "rejected") throw new Error("The connection was declined in the wallet.");
      if (st.status === "expired") throw new Error("The connection request expired. Try again.");
    }
    throw new Error("No answer from the wallet.");
  }

  info() { return this.req("GET", "/v1/wallet"); }

  disconnectLocal() {
    this.token = "";
    sessionStorage.removeItem(TOKEN);
  }

  async disconnect() {
    try { await this.req("DELETE", "/v1/connect"); } finally { this.disconnectLocal(); }
  }

  // send puts a request on the wallet's approval screen and follows it to the end.
  async send(body, onWaiting) {
    await this.req("POST", "/v1/sign", body); // {"waiting": true}: the request is followed by its own id
    onWaiting?.();
    const id = body.id;
    for (let i = 0; i < 600; i++) {
      await sleep(1500);
      const a = await this.req("GET", `/v1/sign/${encodeURIComponent(id)}`);
      switch (a.status) {
        case "pending": continue;
        case "submitted": case "signed": return a;
        case "uncertain": return { ...a, uncertain: true };
        case "rejected": throw new Error("You declined it in the wallet.");
        case "expired": throw new Error("The request expired before it was approved.");
        case "unknown": throw new Error("The wallet lost track of this request.");
        default: if (a.status) return a;
      }
    }
    throw new Error("No answer from the wallet.");
  }
}

export class SandboxWallet {
  constructor() { this.kind = "sandbox"; }
  get connected() { return true; }
  async act(action) {
    const resp = await fetch("api/sandbox/wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) });
    const out = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(out.error || `sandbox wallet answered ${resp.status}`);
    return out;
  }
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
