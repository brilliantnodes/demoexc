// The panels of a trading page: draws them where the arrangement (layout.js) puts them, and lets the reader move, hide
// and widen them. The page as it comes is `start`; what the reader changed is kept in this browser (settings.js).
//
// While the page is being arranged, the panels are cut short, so that all of them are in reach, and nothing in them
// can be pressed: no order goes out by mistake.
import { icon } from "./chart.js";
import { aim, put, same, settle, shown, step, toggled } from "./layout.js";

const GAP = 18; // between columns, as in css/panels.css
const EDGE = 50; // a panel held this near the header or the bottom of the window scrolls the page
const phone = matchMedia("(max-width: 820px)"), small = matchMedia("(max-width: 1100px)"); // also in css/panels.css
const WAYS = [["left", "Move left", "M15 5l-7 7 7 7"], ["right", "Move right", "M9 5l7 7-7 7"], ["up", "Move up", "M5 15l7-7 7 7"], ["down", "Move down", "M5 9l7 7 7-7"]];

// arranger makes the panels of the page `page`. all is { id: { name, w, min, el, hides } }: w is the usual width in
// proportion to a neighbour's, min the least in pixels, el() draws the panel, hides says that it can be hidden, wide
// that it takes the whole width of a small window.
// extra names the panel with a button of its own above the page.
export function arranger({ h, prefs, draw, page, start, all, extra }) {
  const may = Object.keys(all).filter((id) => all[id].hides);
  let on = false, past = [], lost = null, held = null, focus = null;
  let box = null; // holds the panels on the page

  const now = () => settle(lost ?? prefs.get().layout?.[page], start, may);
  function change(next, back = false) {
    const was = now();
    if (!next || same(was, next)) return;
    if (on && !back) past.push(was);
    lost = prefs.set({ layout: { ...prefs.get().layout, [page]: same(next, start) ? undefined : next } }) ? null : next; // a browser that keeps nothing
    draw();
  }
  function arrange(yes) {
    on = yes;
    past = [];
    focus = "arrange";
    draw();
  }
  addEventListener("hashchange", () => { held?.(); on = false; });

  const panelOf = (id) => box?.querySelector(`[data-panel="${id}"]`);
  const least = (ids) => Math.max(...ids.map((id) => all[id].min));
  const room = (cols) => !(small.matches && cols.flat().some((id) => all[id].wide)) && cols.reduce((sum, ids) => sum + least(ids) + GAP, -GAP) <= box.clientWidth;
  const how = () => ({ narrow: phone.matches, room });

  // ---- moving with the pointer

  function grab(e, id) {
    if (e.button || held || e.target.closest("button") || (e.pointerType !== "mouse" && !e.target.closest(".panel-bar"))) return; // a finger on the rest scrolls the page
    const el = e.currentTarget, a = now(), from = { x: e.clientX, y: e.clientY };
    const top = document.querySelector(".top").offsetHeight + EDGE;
    let at = from, ghost = null, mark = null, to = null, frame = 0;
    e.preventDefault(); // no text gets selected
    try { el.setPointerCapture(e.pointerId); } catch { return; }

    const where = () => [...box.children].map((row) => ({ box: row.getBoundingClientRect(), cols: [...row.children].map((col) => ({ box: col.getBoundingClientRect(),
      panels: [...col.querySelectorAll(":scope > .panel")].map((p) => ({ id: p.dataset.panel, box: p.getBoundingClientRect() })) })) }));
    function look() {
      ghost.style.transform = `translate(${at.x + 12}px, ${at.y + 12}px)`;
      to = aim(where(), at.x, at.y, id, how());
      if (same(put(a, id, to), a)) to = null; // it is there already
      mark.hidden = !to;
      if (!to) return;
      const p = panelOf(to.by).getBoundingClientRect(), col = panelOf(to.by).parentNode.getBoundingClientRect(), row = panelOf(to.by).closest(".panel-row").getBoundingClientRect();
      const [x, y, w, tall] = { above: [p.left, p.top - GAP / 2, p.width, 0], below: [p.left, p.bottom + GAP / 2, p.width, 0], over: [row.left, row.top - GAP / 2, row.width, 0], under: [row.left, row.bottom + GAP / 2, row.width, 0],
        left: [col.left - GAP / 2, col.top, 0, col.height], right: [col.right + GAP / 2, col.top, 0, col.height] }[to.side];
      Object.assign(mark.style, { left: `${x - 3}px`, top: `${y - 3}px`, width: `${w + 6}px`, height: `${tall + 6}px` });
    }
    function scroll() { // as long as the panel is held near an edge
      const by = at.y < top ? -12 : at.y > innerHeight - EDGE ? 12 : 0;
      if (by) { scrollBy(0, by); look(); }
      frame = requestAnimationFrame(scroll);
    }
    const move = (e) => {
      at = { x: e.clientX, y: e.clientY };
      if (!ghost) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
        ghost = h("div", { class: "panel-ghost" }, all[id].name);
        mark = h("div", { class: "panel-mark" });
        document.body.append(mark, ghost);
        el.classList.add("held");
        frame = requestAnimationFrame(scroll);
      }
      look();
    };
    const done = (yes) => {
      cancelAnimationFrame(frame);
      ghost?.remove();
      mark?.remove();
      el.classList.remove("held");
      for (const [name, f] of wires) el.removeEventListener(name, f);
      removeEventListener("keydown", key);
      held = null;
      if (yes && to) change(put(a, id, to));
    };
    const key = (e) => { if (e.key === "Escape") done(false); };
    const wires = [["pointermove", move], ["pointerup", () => done(true)], ["pointercancel", () => done(false)], ["lostpointercapture", () => done(false)]];
    for (const [name, f] of wires) el.addEventListener(name, f);
    addEventListener("keydown", key);
    held = done;
  }

  // ---- widening: the line between two columns

  function widen(c, by, keep) {
    const cols = [...box.querySelectorAll(".panel-col")].filter((x) => x.parentNode === c.parentNode), i = cols.indexOf(c), px = cols.map((x) => x.getBoundingClientRect().width);
    const ids = (x) => [...x.querySelectorAll(":scope > .panel")].map((p) => p.dataset.panel);
    const move = Math.max(least(ids(cols[i - 1])) - px[i - 1], Math.min(px[i] - least(ids(c)), by));
    px[i - 1] += move;
    px[i] -= move;
    cols.forEach((x, k) => { x.style.flexGrow = Math.round(px[k]); });
    if (!keep) return;
    const next = structuredClone(now()), first = cols.map((x) => ids(x)[0]);
    for (const col of next.rows.flat()) { const k = first.findIndex((id) => col.p.includes(id)); if (k >= 0) col.w = Math.round(px[k]); }
    change(next);
  }
  function edge(id) {
    const line = h("div", { class: "panel-edge", role: "separator", "aria-orientation": "vertical", "aria-label": "Drag to change the width", title: "Drag to change the width", tabindex: "0", "data-act": `edge ${id}`,
      onkeydown: (e) => { const by = { ArrowLeft: -24, ArrowRight: 24 }[e.key]; if (by) { e.preventDefault(); focus = `edge ${id}`; widen(line.parentNode, by, true); } },
      onpointerdown: (e) => {
        if (e.button || held) return;
        e.preventDefault();
        try { line.setPointerCapture(e.pointerId); } catch { return; }
        let last = e.clientX, moved = false;
        const move = (e) => { moved = true; widen(line.parentNode, e.clientX - last, false); last = e.clientX; };
        const done = () => { line.removeEventListener("pointermove", move); if (held === done) { held = null; if (moved) widen(line.parentNode, 0, true); } };
        line.addEventListener("pointermove", move);
        for (const x of ["pointerup", "pointercancel", "lostpointercapture"]) line.addEventListener(x, done, { once: true });
        held = done;
      } });
    return line;
  }

  // ---- drawing

  function bar(id) {
    const act = (name, label, d, go) => h("button", { type: "button", class: "tool", title: label, "aria-label": label, "data-act": `${name} ${id}`, onclick: () => { focus = `${name} ${id}`; go(); } }, icon(d));
    return h("div", { class: "panel-bar" }, h("span", { class: "panel-grip", "aria-hidden": "true" }), h("b", {}, all[id].name), h("span", { class: "tool-gap" }),
      WAYS.map(([way, label, d]) => act(way, label, d, () => change(step(now(), id, way, how())))),
      all[id].hides ? act("hide", "Hide", "M6 6l12 12M18 6L6 18", () => change(toggled(now(), id))) : null);
  }

  // placed looks after the new panels once they are on the page: only then is it known what fits beside what.
  function placed(a, was, moved) {
    if (on) {
      for (const [way] of WAYS) for (const b of box.querySelectorAll(`[data-act^="${way} "]`)) b.disabled = !step(a, b.dataset.act.split(" ")[1], way, how());
      for (const line of box.querySelectorAll(".panel-edge")) {
        const right = line.parentNode, left = right.previousElementSibling;
        line.hidden = left.offsetTop !== right.offsetTop; // the column did not fit beside the other
        line.setAttribute("aria-valuenow", Math.round((left.offsetWidth / (left.offsetWidth + right.offsetWidth)) * 100));
      }
    }
    if (!was) return; // what was pressed is a new button now. One that can go no further cannot have the focus: another of the panel gets it
    const id = was.split(" ")[1], el = document.querySelector(`[data-act="${was}"]:not(:disabled)`) || panelOf(id)?.querySelector(".panel-bar button:not(:disabled)") || document.querySelector(`#arrange [data-act="tick ${id}"]`);
    el?.focus({ preventScroll: true });
    if (moved) el?.closest(".panel")?.scrollIntoView({ block: "nearest" });
  }

  function head(a) {
    const tick = (id) => { const there = !a.off.includes(id); return h("label", { class: "tick" }, h("input", { type: "checkbox", checked: there ? true : null, "data-act": `tick ${id}`, onchange: () => { focus = `tick ${id}`; change(toggled(a, id)); } }), h("span", {}, all[id].name)); };
    const btn = (cls, label, off, go) => h("button", { type: "button", class: `btn ${cls}`, disabled: off ? true : null, onclick: go }, label);
    return h("div", { class: "card mt", id: "arrange" },
      h("div", {}, h("h2", {}, "Arrange this page"), h("p", { class: "muted small" }, phone.matches ? "Drag a panel by its bar, or use its arrows. You can trade again when you press Done." : "Drag a panel to where you want it, or use its arrows. Drag the space between two panels to make one wider. You can trade again when you press Done.")),
      h("div", { class: "arrange-show", role: "group", "aria-label": "Panels to show" }, may.map(tick)),
      h("div", { class: "row-btns" }, btn("btn-ghost", "Back to the simple layout", same(a, start), () => change(start)),
        btn("btn-ghost", "Undo", !past.length, () => change(past.pop(), true)), btn("", "Done", false, () => arrange(false))));
  }

  // rows are the panels where the arrangement has them.
  function rows(a) {
    return shown(a).rows.map((row) => {
      const own = row.every((c) => c.w); // a new column has no width of its own yet: then none counts
      return h("div", { class: `panel-row${row.some((c) => c.p.includes("ticket")) ? " trade-grid" : ""}` }, row.map((c, i) => {
        const col = h("div", { class: `panel-col${c.p.some((id) => all[id].wide) ? " wide" : ""}` }, on && i ? edge(c.p[0]) : null, c.p.map((id) => h("div", { class: "panel", "data-panel": id, role: on ? "group" : null, "aria-label": on ? all[id].name : null, onpointerdown: on ? (e) => grab(e, id) : null },
          on ? [bar(id), h("div", { class: "panel-in", inert: true }, all[id].el())] : all[id].el())));
        col.style.flexGrow = own ? c.w : Math.max(...c.p.map((id) => all[id].w));
        col.style.setProperty("--least", `${least(c.p)}px`);
        return col;
      }));
    });
  }

  return {
    held: () => !!held, // the page is not drawn anew under a hand
    // tools are the buttons above the page.
    tools() {
      const there = !now().off.includes(extra);
      return h("div", { class: "page-tools" },
        h("button", { type: "button", class: `tool${there ? " on" : ""}`, "aria-pressed": String(there), "data-act": "extra", onclick: () => {
          focus = "extra";
          change(toggled(now(), extra));
          if (!there) panelOf(extra)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        } }, all[extra].name),
        h("button", { type: "button", class: `tool${on ? " on" : ""}`, "aria-pressed": String(on), "data-act": "arrange", onclick: () => arrange(!on) }, "Arrange page"));
    },
    view() {
      const a = now(), moved = !!focus, was = focus ?? document.activeElement?.dataset?.act;
      focus = null;
      box = h("div", { class: `panels mt${on ? " arranging" : ""}${on || !same(a.rows, start.rows) ? " own" : ""}` }, rows(a));
      queueMicrotask(() => { if (box.isConnected) placed(a, was, moved); });
      return [on ? head(a) : null, box];
    },
  };
}
