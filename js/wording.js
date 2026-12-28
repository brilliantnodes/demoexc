// The line under every page in another language than English: a machine translated it, numbers have the English form, and
// whoever sees a wrong text can say so. A report holds the text, the language and the page, and nothing about the reader
// (specs/languages.md).
import { clean, WORDS_HERE, walletWords } from "./phrase.js";
import { plainCode } from "./secondfactor.js";

export const MOST = 300; // characters of each text, as in internal/site/wording_route.go

// problem says why a report cannot be sent, or "". Nothing that opens a wallet or a key may leave the browser this way.
export function problem(wrong, right) {
  if (!clean(wrong)) return "Copy the wrong text into the first field.";
  if ([wrong, right].some(walletWords)) return WORDS_HERE;
  if ([wrong, right].some((t) => plainCode(clean(t)) && /\d/.test(t))) return "That is a recovery code. Do not type it here.";
  return "";
}

// wordingReport adds the line to the foot of the page. `on` says whether this server takes reports.
export function wordingReport({ h, el, modal, toast, post, prefs, on }) {
  const now = () => prefs.get().lang || "en";

  function open() {
    let wrong, right, err, send;
    const field = (id) => h("textarea", { id, translate: "no", rows: 3, maxlength: MOST, spellcheck: "false", oninput: () => { err.textContent = ""; } });
    const go = async () => {
      err.textContent = problem(wrong.value, right.value);
      if (err.textContent) return;
      send.disabled = true;
      try {
        await post("api/wording", { lang: now(), page: (location.hash.replace(/^#\/?/, "").split(/[?/]/)[0] || "start").slice(0, 20), wrong: clean(wrong.value), right: clean(right.value) });
        m.close();
        toast("Thank you. Your report has arrived.", "ok");
      } catch (e) {
        err.textContent = e.status === 429 ? "There are too many reports right now. Try again tomorrow." : "The report did not arrive. Try again.";
        send.disabled = false;
      }
    };
    const m = modal(h("h2", {}, "Report a wrong translation"),
      h("p", { class: "muted" }, "Only these two texts, the language and the name of the page are sent. Never write a passcode, a code or the words of a wallet here."),
      h("label", { class: "field" }, h("span", {}, "The wrong text"), wrong = field("wrongText")),
      h("label", { class: "field" }, h("span", {}, "What it should say, if you know"), right = field("rightText")),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        send = h("button", { class: "btn", type: "button", id: "wordingSend", onclick: go }, "Send")));
    setTimeout(() => { if (document.activeElement !== right) wrong.focus(); }, 30); // not from under someone who types already
  }

  const line = h("p", { class: "foot-wording", id: "wording" }, h("span", {}, "Translated by machine. If in doubt, the English text counts."), " ",
    h("span", {}, "Numbers have the English form: 1,000.50 is one thousand and a half."), " ",
    on ? h("button", { class: "btn-link", type: "button", id: "wordingOpen", onclick: open }, "Report a wrong translation") : null);
  const show = () => { line.hidden = now() === "en"; };
  el.append(line);
  addEventListener("zycord-settings", show);
  show();
}
