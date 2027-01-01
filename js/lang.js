// The page in another language. The page's code writes English and knows nothing of this: once a language is
// chosen, what it writes is replaced before the browser paints it. A text without a translation stays English.
//
// The texts are in js/lang/<code>.js, English to translation:
//   {0} {1} …  a value: an amount, a name, or a text that has a translation of its own
//   <>         an element inside the sentence, such as a link. Its own text is a text of its own.
// Where one English word has two meanings, the element says which text to look up: data-say="Close position".
// An element marked data-both is a warning that must not be misread: its English stands under the translation.

// Each has a file js/lang/<code>.js, loaded when the language is chosen. es and zh have every text of the page;
// in the others a text may be missing, and is then shown in English.
const TRANSLATED = [["es", "Español"], ["zh", "中文"], ["ru", "Русский"], ["fr", "Français"], ["de", "Deutsch"], ["pt", "Português (Brasil)"], ["tr", "Türkçe"], ["uk", "Українська"], ["ja", "日本語"], ["ko", "한국어"], ["id", "Bahasa Indonesia"], ["vi", "Tiếng Việt"], ["hi", "हिन्दी"], ["th", "ไทย"], ["ha", "Hausa"]];
export const LANGUAGES = [["en", "English"], ...TRANSLATED];

const MARKS = ["title", "aria-label", "placeholder", "label"];
const LEAVE = "script, style, svg style, [translate=no]";
const MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec";
const DATE = new RegExp(`^(\\d{1,2}) (${MONTHS})( \\d{4})?(?=(,? \\d{1,2}:\\d\\d(:\\d\\d)?( UTC)?)?$)`);
const HOLE = /\{(\d)\}/g;
const letters = (s) => (s.match(/\p{L}/gu) || []).length;

// speaker turns a language's texts into say(english), which returns the translation, or null if there is none.
export function speaker({ words, months, joint = " ", stop = "." }) {
  const exact = new Map(), forms = [], kept = new Map();
  for (const [from, to] of Object.entries(words)) {
    if (!/\{\d\}/.test(from)) { exact.set(from, to); continue; }
    const parts = from.split(/\{\d\}/), order = [...from.matchAll(HOLE)].map((m) => Number(m[1]));
    const size = letters(from.replace(HOLE, "").replace(/<>/g, "aaaa")); // an element tells as much as a word
    forms.push({ to, order, size, length: parts.join("").length, after: parts.slice(1), probe: parts.reduce((a, b) => (b.length > a.length ? b : a)),
      re: new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.*?)")}$`, "s") });
  }
  forms.sort((a, b) => b.size - a.size || b.length - a.length); // the form that says most comes first
  const none = new Set(); // what has no translation, while one text is looked up
  let guesses = 0; // how often a form was taken although a value in it has words nobody translated

  const date = (t) => {
    const m = DATE.exec(t);
    return m && months(m[1], MONTHS.replace("?", "").split("|").findIndex((x) => m[2].startsWith(x.slice(0, 3))), m[3]?.trim()) + (joint ? t.slice(m[0].length) : t.slice(m[0].length).replace(/^, /, " "));
  };

  // whole translates a text as one piece. A reason the page made a sentence of has a full stop more than its text.
  function whole(t, deep) {
    const to = piece(t, deep);
    if (to !== null || !/[^.]\.$/.test(t)) return to;
    const bare = piece(t.slice(0, -1), deep, true);
    return bare === null || /[.。।!?]$/.test(bare) ? bare : bare + stop;
  }

  function piece(t, deep, strict) {
    if (exact.has(t)) return exact.get(t);
    const day = date(t);
    if (day) return day;
    const key = `${deep}${strict ? "." : ""} ${t}`;
    if (deep > 3 || none.has(key)) return null;
    let loose = null;
    for (const f of forms) {
      if (!t.includes(f.probe)) continue;
      const m = f.re.exec(t);
      if (!m) continue;
      const got = {};
      let sure = true, fits = f.size >= 8 && !strict;
      f.order.forEach((n, i) => {
        const v = m[i + 1], before = guesses, to = value(v, deep + 1);
        got[n] = to ?? v;
        // Several sentences in one value: only in brackets, at the end of a form, or as whole sentences before its own.
        if (/[.!?] \S/.test(v) && !/^\s*\(.*\)$/s.test(v) && (f.size < 5 || (letters(f.after[i]) && !/[.!?]\s*$/.test(v)))) sure = fits = false;
        if (to !== null && guesses === before) return;
        sure = false; // words nobody translated: a name, or the wrong form for this text
        if (/<>|[.!?] |\.$/.test(v)) fits = false;
      });
      if (!sure && (!fits || loose)) continue;
      let out = f.to.replace(HOLE, (_, n) => got[n] ?? "");
      if (!joint) out = out.replace(/([。！？]) (?=\P{ASCII})/gu, "$1"); // a sentence that stood in a value
      if (sure) return out;
      loose = out;
    }
    if (loose) guesses++;
    else none.add(key);
    return loose;
  }

  // value translates what stood in a {0}, with the spaces and brackets around it. An amount or a symbol stays as it is;
  // null means words without a translation.
  function value(t, deep) {
    const [, before, core, after] = /^(\s*\((?=[^()]*\)\s*$)|\s*)(.*?)((?<=^\s*\([^()]*)\)\s*|\s*)$/s.exec(t);
    const ends = /\.$/.test(core); // the full stop of the sentence is no part of a value
    const to = letters(core) ? find(core, deep) : ends ? null : core;
    if (to !== null) return before + to + after;
    return ends || /<>|(?<!\p{L})\p{Ll}{3}/u.test(core) || /\p{Lu}\p{Ll}{2}/u.test(core) ? null : t;
  }

  // find translates a text: whole, or its parts between " · ", or as many of its sentences at a time as it can.
  // A text that is shown may stay English in part; one that stood in a {0} may not (the form was the wrong one).
  function find(t, deep) {
    const one = whole(t, deep);
    if (one !== null || deep > 3) return one;
    const dots = t.split(" · ");
    if (dots.length > 1) {
      const said = dots.map((p) => find(p, deep + 1));
      return (deep ? said.every((s, i) => s !== null || !letters(dots[i])) : said.some((s) => s !== null)) ? said.map((s, i) => s ?? dots[i]).join(" · ") : null;
    }
    const parts = t.split(/(?<=[.!?…]) (?=[^\s\p{Ll}])/u), out = [];
    if (parts.length < 2 || parts.length > 12) return null;
    let some = false;
    for (let i = 0; i < parts.length;) {
      let to = null, end = parts.length - (i === 0 ? 1 : 0); // all of them were tried above
      for (; end > i; end--) if ((to = whole(parts.slice(i, end).join(" "), deep + 1)) !== null) break;
      if (to === null && deep) return null;
      if (to === null) { out.push(parts[i++]); continue; }
      out.push(to);
      some = true;
      i = end;
    }
    return some ? out.join(joint) : null;
  }

  return (text) => {
    const t = text.replace(/\s+/g, " ").trim();
    none.clear();
    if (!letters(t)) return null;
    if (t.includes("<>")) return whole(t, 0); // its elements have to keep their places
    if (!kept.has(t)) {
      if (kept.size > 4000) kept.clear(); // prices change all the time
      kept.set(t, find(t, 0));
    }
    return kept.get(t);
  };
}

// spaced gives a translation the spaces its English had at the ends: they separate it from what stands beside it.
const spaced = (from, to) => /^\s*/.exec(from)[0] + to + /\s*$/.exec(from)[0];

// beside does so at the two ends of a sentence with elements. Next to an element the translation says itself whether there
// is a space: "Read <> first." is "먼저 <>를 읽으세요." in Korean.
const beside = (from, to, first, last) => (to.trim() ? (first ? /^\s*/.exec(from)[0] + to.trimStart() : to).replace(/\s*$/, (end) => (last ? /\s*$/.exec(from)[0] : end)) : from);

// runs lists what an element holds directly: an array of text nodes that stand together, or null for an element.
function runs(el) {
  const out = [];
  for (const n of el.childNodes) {
    if (n.nodeType === 3) { if (Array.isArray(out.at(-1))) out.at(-1).push(n); else out.push([n]); }
    else if (n.nodeType === 1) out.push(null);
  }
  return out;
}

// translation keeps a document in the chosen language.
export function translation({ doc = globalThis.document, load = (code) => import(`./lang/${code}.js`) } = {}) {
  const texts = new WeakMap(), marks = new WeakMap(); // what stood there in English, and what was put there
  let say = null, code = "en", asked = 0;

  const english = (n) => { const k = texts.get(n); return k && k.out === n.data ? k.src : n.data; };
  function put(n, src, out) {
    texts.set(n, { src, out });
    if (n.data !== out) n.data = out;
  }

  function texted(el) {
    const list = runs(el);
    if (!list.some(Array.isArray)) return;
    const src = list.map((r) => r && r.map(english));
    const set = (i, to) => list[i].forEach((n, k) => put(n, src[i][k], k ? "" : to));
    if (say && list.length > 1) { // the sentence with its elements in it
      const said = say(src.map((r) => (r ? r.join("") : "<>")).join(""));
      // between[i] is the text before the i-th element, and last the text after all of them
      const between = [null];
      list.forEach((r, i) => { if (r) between[between.length - 1] = i; else between.push(null); });
      const parts = said?.split("<>") || [];
      if (parts.length === between.length && between.every((i, k) => i !== null || !parts[k].trim())) {
        between.forEach((i, k) => { if (i !== null) set(i, beside(src[i].join(""), parts[k], !k, k === parts.length - 1)); });
        return;
      }
    }
    list.forEach((r, i) => {
      if (!r) return;
      const all = src[i].join(""), said = say?.(list.length === 1 && el.dataset?.say || all);
      if (said !== null && said !== undefined) set(i, spaced(all, said));
      else r.forEach((n, k) => { const one = r.length > 1 ? say?.(src[i][k]) : null; put(n, src[i][k], one ? spaced(src[i][k], one) : src[i][k]); });
    });
  }

  function marked(el) {
    for (const name of MARKS) {
      const now = el.getAttribute(name);
      if (now === null) continue;
      if (!marks.has(el)) marks.set(el, {});
      const k = marks.get(el)[name], src = k && k.out === now ? k.src : now, out = say?.(src) ?? src;
      marks.get(el)[name] = { src, out };
      if (out !== now) el.setAttribute(name, out);
    }
  }

  // both keeps the English of a warning with it; css/language.css shows it.
  const source = (n) => (n.nodeType === 3 ? english(n) : n.nodeType === 1 ? [...n.childNodes].map(source).join("") : "");
  function both(el) {
    const src = say ? source(el).replace(/\s+/g, " ").trim() : "";
    if (!src) el.removeAttribute("data-english");
    else if (el.dataset.english !== src) el.dataset.english = src;
  }

  function under(el) {
    if (el.closest(LEAVE)) return;
    texted(el);
    marked(el);
    for (const c of el.children) under(c);
    if (el.hasAttribute("data-both")) both(el);
  }

  const watch = globalThis.MutationObserver && new MutationObserver((list) => {
    const whole = new Set(), own = new Set(), attr = new Set();
    for (const m of list) {
      if (m.type === "attributes") attr.add(m.target);
      else if (m.type === "characterData") { if (m.target.parentElement) own.add(m.target.parentElement); }
      else { own.add(m.target); for (const n of m.addedNodes) if (n.nodeType === 1) whole.add(n); }
    }
    const here = (el) => el.nodeType === 1 && el.isConnected;
    for (const el of whole) if (here(el) && !whole.has(el.parentNode)) under(el);
    for (const el of own) if (here(el) && !whole.has(el) && !el.closest(LEAVE)) { texted(el); const box = el.closest("[data-both]"); if (box) both(box); }
    for (const el of attr) if (here(el) && !el.closest(LEAVE)) marked(el);
    watch.takeRecords(); // what was just written here
  });

  return {
    // use changes the language. If its texts do not load, the page stays as it is and use returns false.
    async use(next) {
      const turn = ++asked;
      if (!LANGUAGES.some(([c]) => c === next)) next = "en";
      if (next === code) return true;
      let words = null;
      if (next !== "en") {
        try { words = (await load(next)).default; } catch { return false; }
        if (turn !== asked) return true; // another one was chosen meanwhile
      }
      watch?.disconnect();
      code = next;
      say = words && speaker(words);
      doc.documentElement.lang = words?.tag || "en";
      under(doc.documentElement);
      if (say) watch?.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: MARKS });
      return true;
    },
    // say is for a text that is not shown in the page, such as a message of the browser.
    say: (text) => say?.(text) ?? text,
  };
}
