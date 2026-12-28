// What the reader set for this browser: language, colours, sounds and messages. Kept here only, never sent anywhere.

const STORE = "zycord.settings";
const START = { lang: "en", theme: "device", sound: false, notify: false };

export function settings(store = globalThis.localStorage) {
  const read = () => { try { return { ...START, ...JSON.parse(store.getItem(STORE) || "{}") }; } catch { return { ...START }; } };
  return {
    get: read,
    set(change) {
      try { store.setItem(STORE, JSON.stringify({ ...read(), ...change })); } catch { return false; } // a browser that keeps nothing
      globalThis.dispatchEvent?.(new Event("zycord-settings"));
      return true;
    },
  };
}

// settingsDialog is the window behind the button in the top bar. `alerts` is alerts.js, `phone` is
// phonealerts.js and `language` is lang.js.
export function settingsDialog({ h, modal, toast, prefs, alerts, phone, language }) {
  return () => {
    const now = prefs.get();
    const save = (change) => { if (!prefs.set(change)) toast("This browser does not keep settings.", "bad"); };
    const group = (name, key, list, { turn, plain } = {}) => {
      const el = h("div", { class: "seg many", role: "group", "aria-label": name }, list.map(([v, label]) => h("button", { type: "button", class: now[key] === v ? "on" : "", "aria-pressed": String(now[key] === v), translate: plain ? "no" : null,
        onclick: (e) => {
          save({ [key]: v });
          turn?.(v);
          for (const b of e.currentTarget.parentNode.children) { const on = b === e.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }
        } }, label)));
      return h("div", { class: "field" }, h("span", { class: "label" }, name), el);
    };
    const tick = (id, key, label, note, turn) => h("label", { class: "check" }, h("input", { type: "checkbox", id, checked: now[key] ? true : null, onchange: turn }), h("span", {}, label, h("br"), h("span", { class: "muted small" }, note)));
    const box = modal(h("h2", {}, "Settings"),
      group("Colours", "theme", [["device", "As my device"], ["light", "Light"], ["dark", "Dark"]]),
      tick("setSound", "sound", "Play sounds", "When an order of yours trades, a price alert is reached, or your futures margin runs low.", (e) => {
        save({ sound: e.target.checked });
        if (e.target.checked) alerts.play("good");
      }),
      tick("setNotify", "notify", "Tell me when this page is in the background", "Your browser then shows a message on your screen. The page has to stay open in a tab.", async (e) => {
        const el = e.target;
        if (el.checked) {
          const no = await alerts.allow();
          if (no) { el.checked = false; toast(no, "bad"); }
        }
        save({ notify: el.checked });
      }),
      phone.entry(() => box.close()),
      h("p", { class: "hint" }, "These settings are kept in this browser only."),
      h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => box.close() }, "Done")));
  };
}
