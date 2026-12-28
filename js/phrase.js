// The anti-phishing phrase against false sites (specs/secret-phrase.md). The customer picks a phrase and a picture once. The
// browser keeps them for this address only, so a page at another address cannot read them, not even one that passes
// everything on to the real one: the phrase is never sent anywhere. It shows on each visit while the trading key is
// locked, and in every window that asks for something a thief could use.
import { plainCode } from "./secondfactor.js";

export const STORE = "zycord.secretPhrase";
const MIN = 6, MAX = 40;

export const PICTURES = [["🦊", "Fox"], ["🐢", "Turtle"], ["🦉", "Owl"], ["🐙", "Octopus"], ["🦋", "Butterfly"], ["🐘", "Elephant"], ["🌵", "Cactus"], ["🍄", "Mushroom"],
  ["🍋", "Lemon"], ["🍉", "Melon"], ["⛵", "Boat"], ["🚲", "Bicycle"], ["🎈", "Balloon"], ["🎻", "Violin"], ["⚓", "Anchor"], ["🔔", "Bell"]];

const WORDS = `amber apple autumn bakery barrel basket beach bicycle blanket bottle bridge bronze butter button cabin candle canyon carpet castle cherry
  chimney circus cloud coconut copper cotton cradle crystal curtain daisy desert dinner dragon drawer eagle engine feather ferry fiddle forest
  fountain galaxy garden ginger glacier glove granite guitar hammer harbor harvest hazel helmet hollow honey island jacket jungle kettle ladder
  lantern lemon library lizard magnet maple marble meadow mirror morning mountain muffin museum needle ocean olive orchard oyster paddle paper
  parrot pebble pencil pepper piano pillow planet pocket pumpkin puzzle quarry rabbit raisin ribbon river rocket saddle salmon sandal scarf
  shadow silver spider spoon stable summer sunset teapot thunder ticket tiger timber tower trumpet tulip tunnel turnip umbrella valley velvet
  violet walnut whistle willow window winter wizard zebra`.split(/\s+/);

const random = (n) => { // even over 0…n-1
  const top = Math.floor(2 ** 32 / n) * n;
  for (;;) { const [v] = crypto.getRandomValues(new Uint32Array(1)); if (v < top) return v % n; }
};

// suggest is three different words by chance.
export function suggest(pick = random) {
  const s = new Set();
  while (s.size < 3) s.add(WORDS[pick(WORDS.length)]);
  return [...s].join(" ");
}

// walletWords: 12 or more short words and nothing else are most likely the ones that open a wallet, of any kind.
export const walletWords = (text) => /^(\d{1,2}[.)]? )?[a-z]{3,8}( (\d{1,2}[.)]? )?[a-z]{3,8}){11,}$/i.test(clean(text));
export const WORDS_HERE = "That looks like the words of a wallet. Do not type them here: whoever has them can take your money.";

export const clean = (text) => String(text ?? "").normalize("NFC").replace(/[\s\p{C}]+/gu, " ").trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

// problem says why a text cannot be the phrase, or "". It is shown on the screen, so nothing that opens something may be in it.
export function problem(text) {
  const t = clean(text), n = [...t].length;
  if (walletWords(t)) return WORDS_HERE;
  if (plainCode(t)) return "That is a recovery code. Choose something that opens nothing.";
  if (n < MIN) return "Use at least 6 characters.";
  if (n > MAX) return "Use at most 40 characters.";
  return "";
}

export function load(store = globalThis.localStorage) {
  try {
    const v = JSON.parse(store.getItem(STORE) || "null");
    return v && typeof v.text === "string" && !problem(v.text) && PICTURES.some(([p]) => p === v.picture) ? { text: clean(v.text), picture: v.picture } : null;
  } catch { return null; }
}

// framed: another page holds this one in a frame. A false site could show the real phrase beside its own fields that way.
// The exchange's server forbids frames already; a plain file host cannot.
export const framed = (win = globalThis) => { try { return win.top !== win.self; } catch { return true; } };

// secretPhrase builds it out of what app.js hands it. `opens(text)` says whether the text is the passcode of a trading key.
export function secretPhrase({ h, modal, ask, toast, draw, opens, store = globalThis.localStorage }) {
  const hidden = framed();
  let more = false; // the page is drawn anew all the time: what the reader opened stays open
  const now = () => (hidden ? null : load(store));
  const line = (p) => h("span", { class: "phrase-line", translate: "no" }, h("span", { class: "phrase-pic", "aria-hidden": "true" }, p.picture), h("b", {}, p.text));

  // strip stands above the fields of a window that asks for a passcode, a backup or the 24 words.
  function strip() {
    const p = now();
    if (p) return h("div", { class: "phrase", "data-phrase": "here" }, h("span", { class: "small" }, "Your anti-phishing phrase"), line(p));
    if (hidden) return h("div", { class: "note bad mb" }, h("div", { "data-both": "" }, "This page is shown inside another page. Enter nothing here: open the exchange in a tab of its own."));
    return h("p", { class: "hint", "data-phrase": "none" }, "This browser has no anti-phishing phrase. If you chose one here, stop and check the address of this page.");
  }

  // show puts the phrase under the top bar of every page. It leaves when the key is unlocked, so that it is on fewer screenshots.
  function show(box, locked) {
    const p = locked ? now() : null, is = p ? `${p.picture} ${p.text}` : "";
    if (box.dataset.is === is) return;
    box.dataset.is = is;
    box.hidden = !p;
    box.replaceChildren(...(p ? [h("span", {}, "Your anti-phishing phrase"), line(p), h("span", { class: "phrase-why" }, "If it is missing, enter nothing: the site may be false.")] : []));
  }

  function choose() {
    if (hidden) { toast("This page is shown inside another page. Enter nothing here: open the exchange in a tab of its own.", "bad"); return; }
    const old = now();
    let picture = old?.picture || PICTURES[random(PICTURES.length)][0], text, err, save;
    const pics = PICTURES.map(([p, name]) => h("button", { type: "button", "aria-label": name, title: name, "aria-pressed": String(p === picture), onclick: () => {
      picture = p;
      pics.forEach((b, i) => b.setAttribute("aria-pressed", String(PICTURES[i][0] === p)));
    } }, p));
    const go = async () => {
      const t = clean(text.value);
      err.textContent = problem(t);
      if (err.textContent) return;
      save.disabled = true;
      try {
        if (await opens(t) || (t !== text.value && await opens(text.value))) { err.textContent = "That is your passcode. The phrase is shown on the screen, so choose something else."; return; }
        store.setItem(STORE, JSON.stringify({ text: t, picture }));
      } catch { err.textContent = "This browser keeps nothing, so it cannot keep a phrase."; return; } finally { save.disabled = false; }
      m.close();
      toast("Your anti-phishing phrase is set. This browser shows it from now on.", "ok");
      draw();
    };
    const m = modal(h("h2", {}, old ? "Change your anti-phishing phrase" : "Choose your anti-phishing phrase"),
      h("p", {}, "Something you recognise at once and nobody would guess. It is not a password: it opens nothing, and it is shown on the screen."),
      h("label", { class: "field" }, h("span", {}, "Your phrase"),
        h("div", { class: "input" }, text = h("input", { id: "phraseText", translate: "no", autocomplete: "off", spellcheck: "false", value: old?.text || "", onkeydown: (e) => e.key === "Enter" && !save.disabled && go() }))),
      h("button", { class: "btn-link small", type: "button", id: "phraseSuggest", onclick: () => { text.value = suggest(); err.textContent = ""; } }, "Suggest three words"),
      h("div", { class: "field mt" }, h("span", { class: "label" }, "Your picture"), h("div", { class: "phrase-pics", role: "group", "aria-label": "Your picture" }, pics)),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        save = h("button", { class: "btn", type: "button", id: "phraseSave", onclick: go }, "Save")));
    setTimeout(() => text.focus(), 30);
  }

  async function remove() {
    if (!(await ask("Remove your anti-phishing phrase?", h("p", {}, "This browser then shows none, so you can no longer tell by it that the site is the real one."), { confirm: "Remove" }))) return;
    try { store.removeItem(STORE); } catch { /* it kept nothing */ }
    draw();
  }

  // card is its part of the page Account safety. The phrase itself is not on it.
  function card() {
    const p = now();
    return h("div", { class: "card mt", id: "phraseCard" },
      h("div", { class: "card-head" }, h("h2", {}, "Anti-phishing phrase against false sites"), p ? h("span", { class: "pill ok" }, "On") : null),
      h("p", { class: "muted" }, "You choose a phrase and a picture. This browser shows them on each visit, before you enter anything. A false site at another address cannot read them, so if they are missing, stop."),
      h("div", { class: "phrase-btns" }, h("button", { class: p ? "btn btn-ghost" : "btn", type: "button", id: "phraseChoose", onclick: choose }, p ? "Change it" : "Choose a phrase"),
        p ? h("button", { class: "btn-link", type: "button", id: "phraseRemove", onclick: remove }, "Remove") : null),
      h("details", { class: "mt", open: more ? true : null, ontoggle: (e) => { more = e.target.open; } }, h("summary", {}, "What it cannot do"), h("ul", { class: "small muted" },
        h("li", {}, "It helps only if you notice that it is missing, and most people do not. A passkey is stronger: it does not work at a false address, whether you notice or not."),
        h("li", {}, "It does not help if a hacker changes the real site, or if a harmful program or browser extension is on this computer. They can read it."),
        h("li", {}, "Another browser, a private window or a new device does not have it, and neither has this one after its data is deleted. Check the address letter by letter there."),
        h("li", {}, "A false site may say that your phrase was lost and ask for a new one. If you did not delete anything, leave."))));
  }

  return { has: () => !!now(), strip, show, choose, card, is: (text) => { const p = load(store); return !!p && same(text, p.text); } };
}
