// The language button in the top bar: a list of the languages, each under its own name, so that nobody has to read
// English to find it. It changes the same setting as the Settings window (settings.js, `lang`).
import { LANGUAGES } from "./lang.js";

export function languageButton({ button, h, prefs, language, toast }) {
  if (LANGUAGES.length < 2) return; // a copy of the page with one language only
  const code = h("span", { class: "lang-code", translate: "no" });
  const list = h("div", { class: "lang-menu", id: "langMenu", role: "menu", "aria-label": "Language", hidden: true });
  const items = LANGUAGES.map(([c, name]) => h("button", { type: "button", role: "menuitemradio", lang: c, translate: "no", tabindex: "-1", "data-lang": c, onclick: () => choose(c) }, name));
  const now = () => { const c = prefs.get().lang; return LANGUAGES.some(([x]) => x === c) ? c : "en"; };

  function show() {
    code.textContent = now().toUpperCase();
    for (const i of items) i.setAttribute("aria-checked", String(i.dataset.lang === now()));
  }
  function open(on, back) {
    list.hidden = !on;
    button.setAttribute("aria-expanded", String(on));
    if (on) items.find((i) => i.dataset.lang === now()).focus();
    else if (back) button.focus();
  }
  async function choose(c) {
    open(false, true);
    if (!await language.use(c)) return toast("The language did not load. Try again.", "bad");
    if (!prefs.set({ lang: c })) toast("This browser does not keep settings.", "bad");
  }

  list.append(...items);
  button.append(code);
  button.after(list);
  button.onclick = () => open(list.hidden);
  list.addEventListener("keydown", (e) => {
    const at = items.indexOf(document.activeElement), last = items.length - 1;
    const to = { ArrowDown: at === last ? 0 : at + 1, ArrowUp: at <= 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (to !== undefined) { e.preventDefault(); items[to].focus(); }
    if (e.key === "Escape") { e.stopPropagation(); open(false, true); }
    if (e.key === "Tab") open(false, true); // the focus goes on from the button
  });
  document.addEventListener("pointerdown", (e) => { if (!list.hidden && !button.parentNode.contains(e.target)) open(false); });
  addEventListener("zycord-settings", show); // changed in the Settings window
  show();
  button.hidden = false;
}
