// Alerts that come while the page is closed (specs/phone-alerts.md): the exchange's server watches, and a message goes
// through the service of the browser's maker to every phone or computer the trader has added. Adding one takes the
// trading key, or a code that somebody with the key has made: so a phone gets alerts and never needs the key itself.

const STORE = "zycord.phonealerts"; // the exchanges (vaults) whose alerts this browser should get
const KINDS = [["price", "My price alerts"], ["trade", "My trades"], ["margin", "My futures margin runs low, or the exchange closes a position"]];
export const ALL = { price: true, trade: true, margin: true };

// bytes and same compare the exchange's key with the one a browser subscribed for.
export const bytes = (b64) => Uint8Array.from(atob(b64.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
export const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// device is what this browser is called in the list of devices.
export function device({ userAgent = "", maxTouchPoints = 0 } = {}) {
  const pick = (list) => list.find(([re]) => re.test(userAgent))?.[1];
  const browser = pick([[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\/|OPT\//, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]]) || "Browser";
  const ipad = /Macintosh/.test(userAgent) && maxTouchPoints > 1; // an iPad says that it is a Mac
  const on = ipad ? "iPad" : pick([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]]);
  return on ? `${browser} on ${on}` : browser;
}
const apple = (nav) => / on iP(hone|ad)$/.test(device(nav));

// hinder says why this browser cannot get alerts: "" if it can, "home" if it can from the Home Screen only.
export function hinder(win) {
  const nav = win.navigator;
  if (!win.isSecureContext) return "Alerts work only where the address begins with https.";
  if (apple(nav) && !nav.standalone) return "home";
  if (!nav.serviceWorker || !win.PushManager || !win.Notification) return "This browser cannot get alerts while the page is closed. Try another one, such as Chrome, Edge, Firefox or Safari.";
  return "";
}

// codeOf is the code in a phone's address ("#/phone/ABCD2345"), "" if there is none.
export const codeOf = (hash) => /^#\/phone\/([A-Za-z0-9]{8})$/.exec(hash)?.[1].toUpperCase() || "";

export function phoneAlerts({ h, S, post, modal, toast, prefs, book, unlock, sign, draw, win = globalThis }) {
  const nav = win.navigator, store = win.localStorage;
  const A = { sub: null, here: null, state: null, of: null, clock: 0, busy: false, err: "", want: { ...ALL } };
  const offered = () => Boolean(S.cfg?.alerts);
  const acct = () => (S.account?.found ? S.account.index : null);

  const kept = () => { try { return JSON.parse(store.getItem(STORE) || "[]"); } catch { return []; } };
  const keep = (yes) => { try { store.setItem(STORE, JSON.stringify([...kept().filter((v) => v !== S.cfg.vault), ...(yes ? [S.cfg.vault] : [])])); } catch { /* then nobody says that they have ended */ } };

  const accounts = () => (A.sub && A.here?.accounts) || []; // whose alerts this browser gets
  // on: this browser gets the alerts of the account in use.
  const on = () => accounts().includes(acct());
  const state = () => (A.of === acct() ? A.state : null);

  // ---------------------------------------------------------------- this browser

  // The helper gets a part of the address where no page is, so that it can never stand between the page and the server
  // (specs/site-checker.md).
  const HELPER = "alerts/";
  async function helper() {
    const reg = await nav.serviceWorker.getRegistration(HELPER);
    if (!reg || new URL(reg.scope).pathname.endsWith(`/${HELPER}`)) return reg;
    await reg.unregister(); // of a version of the page before 28 December 2026, for the whole address
    return null;
  }
  async function worker() {
    const reg = await nav.serviceWorker.register("sw.js", { scope: HELPER });
    const w = reg.active || reg.waiting || reg.installing;
    if (w && w.state !== "activated") await new Promise((go) => { w.addEventListener("statechange", () => ["activated", "redundant"].includes(w.state) && go()); });
    return reg;
  }

  // subscribe asks the browser for its right to show messages and for an address to send them to. It has to start
  // straight from a click.
  async function subscribe() {
    const may = win.Notification.requestPermission();
    const reg = await worker();
    if (await may !== "granted") throw new Error("Your browser does not allow messages from this page. You can change that beside the address, or in the settings of your phone.");
    const key = bytes(S.cfg.alerts);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !same(new Uint8Array(sub.options.applicationServerKey || []), key)) { await sub.unsubscribe(); sub = null; }
    try {
      return sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch { throw new Error("The message service of your browser does not answer. Some browsers have it turned off in their settings."); }
  }

  const said = (sub) => { const { endpoint, keys: { p256dh, auth } } = sub.toJSON(); return { sub: { endpoint, keys: { p256dh, auth } }, name: device(nav), lang: prefs.get().lang, want: A.want }; };
  const own = (change = {}) => post("api/alerts/device", { endpoint: A.sub.endpoint, ...change });

  // begin finds out whether this browser still gets alerts, and says so if it should and does not. Whoever needs to know
  // it waits for begin, which asks once.
  let begun = null;
  const begin = () => (begun ||= findOut());
  async function findOut() {
    if (!offered()) return;
    nav.serviceWorker?.addEventListener("message", (e) => { if (/^#\/[a-z]+$/.test(e.data?.go)) win.location.hash = e.data.go; });
    win.addEventListener("zycord-settings", () => { if (A.sub && A.lang !== prefs.get().lang) { A.lang = prefs.get().lang; own({ lang: A.lang }).catch(() => {}); } });
    if (hinder(win)) return;
    A.lang = prefs.get().lang;
    try {
      A.sub = await (await helper())?.pushManager.getSubscription() || null;
      if (A.sub && same(new Uint8Array(A.sub.options.applicationServerKey || []), bytes(S.cfg.alerts))) A.here = await own({ lang: A.lang });
    } catch { return; } // no answer is no news
    if (accounts().length) { A.want = A.here.want; return; }
    if (kept().includes(S.cfg.vault)) toast("This device gets no alerts any more. Turn them on again under Settings.", "bad");
    await end();
  }

  // end gives this browser's address back.
  async function end() {
    await A.sub?.unsubscribe().catch(() => {});
    A.sub = A.here = null;
    keep(false);
  }

  // ---------------------------------------------------------------- the account's devices

  // ask sends a request signed with the trading key. If this computer's clock is off, it goes by the exchange's.
  async function ask(q) {
    const key = await unlock(), index = acct(), { x, y } = S.box;
    if (index === null) throw new Error("Open an account first.");
    const text = JSON.stringify(q);
    for (let again = false; ; again = true) {
      const time = Math.floor(Date.now() / 1000) + A.clock;
      const { sig } = await sign(key, { acct: index, time, text });
      const out = await post("api/alerts/account", { x, y, time, text, sig });
      if (out.ok) {
        if (out.state.devices) { A.state = out.state; A.of = index; }
        return out.state;
      }
      if (again) throw new Error(out.reason);
      A.clock = out.now - Math.floor(Date.now() / 1000);
    }
  }

  const id = async () => (A.sub ? [...new Uint8Array(await win.crypto.subtle.digest("SHA-256", new TextEncoder().encode(A.sub.endpoint)))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("") : "");

  // turnOn adds this browser to the account in use, with the price alerts that wait in it.
  async function turnOn() {
    const sub = await subscribe();
    A.sub = sub;
    let st;
    try { st = await ask({ do: "device", device: said(sub) }); }
    catch (e) { if (!accounts().length) await end(); throw e; }
    keep(true);
    A.here = await own();
    if (A.want.price) for (const a of book().list()) if (!st.prices.some((p) => alike(p, a))) await far(a);
  }

  // turnOff ends the alerts of this browser, whatever account they are of; leave those of the account in use.
  async function turnOff() {
    await post("api/alerts/off", { endpoint: A.sub.endpoint });
    A.state = null;
    await end();
  }
  async function leave(id) {
    await ask({ do: "remove", id });
    A.here = await own();
    if (!accounts().length) await end();
  }

  // ---------------------------------------------------------------- price alerts

  const alike = (a, b) => a.market === b.market && String(a.at) === String(b.at);
  const price = (a) => ({ market: a.market, at: String(a.at), above: a.above });
  // far gives a price alert to the server too, and marks it so in this page.
  async function far(a) {
    await ask({ do: "price", price: price(a) });
    if (book().list().some((x) => alike(x, a))) book().add({ ...a, far: true, acct: acct() });
  }
  async function drop(a) {
    if (a.acct !== undefined && a.acct !== acct()) throw new Error(`It was set for account #${a.acct}. Remove it there.`);
    await ask({ do: "unprice", price: price(a) });
  }
  // done takes out an alert that was reached.
  const done = (a) => { if (A.state) A.state.prices = A.state.prices.filter((p) => !alike(p, a)); };
  // look asks which devices and alerts there are, if it can without a question to the trader.
  const look = async () => { if (offered() && S.key && acct() !== null) await ask({ do: "list" }).catch(() => {}); };
  // reaches: price alerts of this account go to a device.
  const reaches = () => offered() && acct() !== null && Boolean(state() ? state().devices.some((d) => d.want.price) : on() && A.here.want.price);
  // others are the price alerts that were set on another device, as far as this page knows.
  const others = (mine) => (state()?.prices || []).filter((p) => !mine.some((a) => alike(a, p)));

  // ---------------------------------------------------------------- windows

  const ticks = (change) => h("div", {}, h("p", { class: "small" }, h("b", {}, "Tell this device about")),
    KINDS.filter(([k]) => k !== "margin" || S.cfg.futures.length).map(([k, label]) => h("label", { class: "check" },
      h("input", { type: "checkbox", id: `want-${k}`, checked: A.want[k] ? true : null, onchange: (e) => { A.want = { ...A.want, [k]: e.target.checked }; change?.(); } }), h("span", {}, label))));
  const change = () => own({ want: A.want }).then((x) => { A.here = x; }, (e) => toast(e.message, "bad"));
  const test = () => own({ test: true }).then(() => toast("Sent. It should be here in a few seconds.", "ok"), (e) => toast(e.message, "bad"));
  const limits = () => h("p", { class: "hint" }, "A message can come late or not at all, for example without a connection. Never rely on alerts alone to protect a futures position.");
  const about = () => h("p", { class: "hint" }, "Messages are encrypted for your device and go through the message service of your browser's maker. No email address and no phone number is needed.");
  const button = (cls, label, f, off) => h("button", { class: cls, type: "button", disabled: off || null, onclick: f }, label);
  const steps = (...list) => h("ol", {}, list.map((x) => h("li", {}, x)));

  let shown = null; // the window that is open, so that a late answer does not open it again
  // open is the window behind Settings. err is what went wrong just now.
  const open = () => { A.state = null; return show(); }; // what other devices did meanwhile is asked for anew
  async function show(err = "") {
    const me = shown = {};
    await begin(); // else a window opened early would say for good that this device gets no alerts
    if (S.key && acct() !== null && !state()) await ask({ do: "list" }).catch((e) => { err ||= e.message; });
    const mine = await id();
    if (shown !== me) return;
    // The window of the trading key takes this one's place, so this one opens again after it.
    const act = (f) => async (e) => {
      e.currentTarget.disabled = true;
      let no = "";
      try { await f(); } catch (x) { no = x.message; }
      if (shown === me) { await show(no); draw(true); }
    };
    const why = hinder(win), st = state();
    const box = modal(h("h2", {}, "Alerts with the page closed"),
      acct() === null ? h("p", {}, "Open an account first. Then your phone and this computer can get alerts, even while this page is closed.") : [
        h("p", {}, `For account #${acct()}. A message on your phone or computer, even while this page is closed.`),
        on() ? [h("div", { class: "note ok", id: "alertsHere" }, h("div", {}, "This device gets alerts.")), ticks(change),
          h("p", {}, button("btn-link small", "Send a test", test), " · ", button("btn-link small", "Turn off on this device", act(turnOff)))] :
          why === "home" ? appleSteps() : why ? h("div", { class: "note info" }, why) : [ticks(), button("btn", "Turn on for this device", act(turnOn))],
        S.cfg.heirs ? h("p", { class: "small" }, "If your heir asks for this account, all its devices are told, whatever you choose here.") : null,
        h("p", { class: "mt" }, button("btn btn-ghost", "Add a phone", act(addPhone), st?.devices.length >= 10)),
        st ? [h("h3", { class: "mt" }, "Your devices"), st.devices.length ? h("ul", { class: "small", id: "devices" }, st.devices.map((d) => h("li", {}, h("span", { translate: "no" }, d.name), d.id === mine ? h("b", {}, " (this one)") : "", " ",
          button("btn-link small", "Remove", act(() => (d.id === mine ? leave(d.id) : ask({ do: "remove", id: d.id }))))))) : h("p", { class: "muted small" }, "None yet.")] :
          h("p", {}, button("btn-link small", "Show my devices", act(() => ask({ do: "list" })))),
        h("div", { class: "err", role: "alert" }, err), about(), limits()],
      h("div", { class: "actions" }, button("btn", "Done", () => { shown = null; box.close(); })));
  }

  const appleSteps = () => h("div", { class: "note info" }, h("div", {}, "On an iPhone or iPad, alerts need this page on the Home Screen:",
    steps("Tap the share button of your browser.", "Choose Add to Home Screen.", "Open Zycord from the Home Screen.")));

  // addPhone shows the code with which a phone joins, until one has.
  async function addPhone() {
    const { devices: had } = await ask({ do: "list" });
    const link = await ask({ do: "link", site: `${win.location.origin}${win.location.pathname}` });
    const me = shown = {};
    const alone = /^(localhost|127\.|\[::1\])/.test(win.location.hostname);
    const back = () => { if (shown === me) show(); };
    modal(h("h2", {}, "Scan this with your phone"),
      h("p", {}, "Point the camera of your phone at the code and open the link. Your trading key stays on this computer."),
      h("img", { class: "qr", alt: "QR code for your phone", src: `data:image/png;base64,${link.png}` }),
      alone ? h("div", { class: "note warn" }, h("div", {}, "This test version runs on this computer only, so a phone cannot reach it. To see how it works, open ", h("a", { href: link.url, id: "phoneLink" }, "this link"), " in another browser on this computer.")) : null,
      h("p", { class: "small" }, "Or open this page on your phone, go to Settings, then Alerts with the page closed, and type this code:"),
      h("p", { class: "code mono", id: "phoneCode", translate: "no" }, `${link.code.slice(0, 4)} ${link.code.slice(4)}`),
      h("p", { class: "hint" }, "The code works once, for 10 minutes. Whoever has it can get your alerts, but cannot trade or withdraw."),
      h("div", { class: "actions" }, button("btn btn-ghost", "Back", back)));
    const end = Date.now() + link.seconds * 1000;
    (async () => {
      while (shown === me && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 3000));
        if (shown !== me || !S.key) break;
        const now = (await ask({ do: "list" }).catch(() => null))?.devices;
        const fresh = now?.find((d) => !had.some((x) => x.id === d.id));
        if (fresh && shown === me) { toast(`Added to your alerts: ${fresh.name}.`, "ok"); break; }
      }
      back();
    })();
  }

  // ---------------------------------------------------------------- the phone's own page

  // join adds this device with a code. It has no trading key here and needs none.
  async function join(code) {
    A.busy = true;
    A.err = "";
    let sub = null;
    try {
      const plain = code.replace(/[\s-]/g, "");
      if (plain.length !== 8) throw new Error("The code has eight letters and digits.");
      const start = subscribe();
      draw(true);
      sub = await start;
      await post("api/alerts/join", { code: plain, device: said(sub) });
      A.sub = sub;
      A.here = await own();
      keep(true);
      A.typed = "";
      win.history.replaceState(null, "", "#/phone");
    } catch (e) {
      A.err = e.message;
      if (sub && !accounts().length) { A.sub = sub; await end(); }
    }
    A.busy = false;
    draw(true);
  }

  function view() {
    const why = offered() ? hinder(win) : "This exchange sends no alerts.", of = accounts(), n = of.length, code = codeOf(win.location.hash);
    let input;
    const form = () => h("div", {},
      h("label", { class: "field" }, h("span", {}, "The code from your computer"),
        h("div", { class: "input" }, input = h("input", { class: "mono", id: "joinCode", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "ABCD 2345", value: A.typed || code, oninput: () => { A.typed = input.value; }, "data-keep": "joinCode" }))),
      n ? null : ticks(), h("div", { class: "err", role: "alert" }, A.err),
      button("btn btn-lg", A.busy ? "Turning on…" : "Turn on alerts", () => join(input.value), A.busy));
    return h("div", {}, h("h1", {}, "Alerts on this device"),
      h("div", { class: "card", id: "phoneCard" },
        why === "home" ? h("div", {}, h("p", {}, "On an iPhone or iPad, alerts need this page on the Home Screen:"),
          steps("Tap the share button of your browser.", "Choose Add to Home Screen.", "Open Zycord from the Home Screen and type the code there."),
          code ? h("p", { class: "code mono", translate: "no" }, `${code.slice(0, 4)} ${code.slice(4)}`) : null) :
          why ? h("div", { class: "note info" }, why) :
            n ? h("div", {}, h("div", { class: "note ok mb", id: "alertsHere" }, h("div", {}, n === 1 ? `This device gets the alerts of account #${of[0]}.` : `This device gets the alerts of accounts ${of.map((a) => `#${a}`).join(", ")}.`)), ticks(change),
              h("p", {}, button("btn-link small", "Send a test", test), " · ", button("btn-link small", "Turn off on this device", () => turnOff().then(() => draw(true), (e) => toast(e.message, "bad")))),
              code || A.typed ? form() : h("p", { class: "hint" }, "To add another account, scan its code.")) :
              h("div", {}, code ? null : h("p", {}, "On your computer, open Settings, then Alerts with the page closed, then Add a phone. It shows a code."), form()),
        about(), limits()));
  }

  // atHome: opened from a phone's Home Screen, where there is no trading key.
  const atHome = () => offered() && !S.box && (nav.standalone === true || win.matchMedia?.("(display-mode: standalone)").matches);

  return { begin, end, open, view, atHome, offered, on, far, drop, done, reaches, others, look };
}
