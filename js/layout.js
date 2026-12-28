// Where the panels of a trading page stand, and what moving one does. Nothing here needs a page: panels.js draws it.
//
// An arrangement is { rows, off }. A row has columns side by side. A column is { p, w }: p names its panels, one below
// the other, and w is its width in proportion to its neighbours' (left out: the usual one). off names the panels that
// are hidden. They keep their place.

export const MOST = 4; // columns in a row

const list = (x) => (Array.isArray(x) ? x : []);
const places = (a) => a.rows.flatMap((row, r) => row.flatMap((col, c) => col.p.map((id, i) => ({ id, r, c, i }))));
const place = (a, id) => places(a).find((x) => x.id === id);
export const names = (a) => places(a).map((x) => x.id);
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// only keeps the panels that pass, and drops the columns and rows that are empty then.
const only = (a, pass) => ({ ...a, rows: a.rows.map((row) => row.map((c) => ({ ...c, p: c.p.filter(pass) })).filter((c) => c.p.length)).filter((row) => row.length) });

export const shown = (a) => only(a, (id) => !a.off.includes(id));
export const toggled = (a, id) => ({ ...a, off: a.off.includes(id) ? a.off.filter((x) => x !== id) : [...a.off, id].sort() });

// put moves a panel next to the panel `by`: "above" or "below" it in its column, into a new column "left" or "right"
// of that, or into a new row "over" or "under" its row.
export function put(a, id, { by, side }) {
  if (id === by && (side === "above" || side === "below")) return a;
  const to = place(a, by), after = Number(["below", "right", "under"].includes(side));
  const rows = a.rows.map((row) => row.map((c) => ({ ...c, p: c.p.map((x) => (x === id ? null : x)) }))); // its old place stays until the new one is found
  if (side === "over" || side === "under") rows.splice(to.r + after, 0, [{ p: [id] }]);
  else if (side === "left" || side === "right") rows[to.r].splice(to.c + after, 0, { p: [id] });
  else rows[to.r][to.c].p.splice(to.i + after, 0, id);
  return only({ ...a, rows }, (x) => x !== null);
}

// settle makes an arrangement that was kept fit the panels there are now. One it does not name (it is new, say) goes
// where it stands in `start`, the page as it comes: beside a panel of its column there, or into a row of its own.
// Only the panels in `may` can be hidden.
export function settle(kept, start, may) {
  const all = names(start), seen = new Set();
  const fresh = (id) => all.includes(id) && !seen.has(id) && !!seen.add(id);
  const rows = list(kept?.rows).map((row) => list(row).map((c) => ({ p: list(c?.p).filter(fresh), ...(c?.w > 0 && c.w < 1e5 ? { w: c.w } : {}) })));
  if (!seen.size) return start;
  let out = only({ rows, off: list(kept.off).filter((id) => may.includes(id)).sort() }, () => true);
  for (const id of all) {
    if (seen.has(id)) continue;
    const { r, c, i } = place(start, id), column = start.rows[r][c].p, there = (x) => seen.has(x);
    const before = column.slice(0, i).findLast(there), after = column.slice(i + 1).find(there), last = all.slice(0, all.indexOf(id)).findLast(there);
    out = put({ ...out, rows: [...out.rows, [{ p: [id] }]] }, id,
      before ? { by: before, side: "below" } : after ? { by: after, side: "above" } : last ? { by: last, side: "under" } : { by: names(out)[0], side: "over" });
    if (start.off.includes(id) && !out.off.includes(id)) out = toggled(out, id);
    seen.add(id);
  }
  return out;
}

// step moves a panel one place "up", "down", "left" or "right", as its buttons do. It returns null if there is nowhere
// to go. narrow: the page shows one column. room(columns) says whether these columns fit beside each other.
export function step(a, id, way, { narrow = false, room = () => true } = {}) {
  const { rows } = shown(a), { r, c, i } = place({ rows }, id), row = rows[r], col = row[c].p, back = way === "up" || way === "left";
  const go = (by, side) => put(a, id, { by, side });
  if (narrow) {
    const line = names({ rows }), by = line[line.indexOf(id) + (back ? -1 : 1)];
    return by && !["left", "right"].includes(way) ? go(by, back ? "above" : "below") : null;
  }
  const alone = col.length === 1, end = (p) => (back ? p.at(-1) : p[0]);
  if (way === "up" || way === "down") {
    const by = col[i + (back ? -1 : 1)], next = rows[r + (back ? -1 : 1)];
    if (by) return go(by, back ? "above" : "below");
    if (!alone || row.length > 1) return go(row.flatMap((x) => x.p).find((x) => x !== id), back ? "over" : "under");
    return next ? go(end(next[0].p), back ? "below" : "above") : null;
  }
  const next = row[c + (back ? -1 : 1)];
  if (next) return go(next.p.at(-1), "below");
  return !alone && row.length < MOST && room([...row.map((x) => x.p.filter((y) => y !== id)), [id]]) ? go(id, way) : null;
}

// aim says where a panel lands that is let go at (x, y): what put takes. rows says where everything stands on the
// screen: [{ box, cols: [{ box, panels: [{ id, box }] }] }], a box being { left, top, right, bottom }.
export function aim(rows, x, y, id, { narrow = false, room = () => true } = {}) {
  const STRIP = 8, first = (row) => row.cols[0].panels[0].id; // the strip between two rows is a little wider than it looks
  const row = rows.find((q) => y <= q.box.bottom - STRIP);
  if (!row) return { by: first(rows.at(-1)), side: "under" };
  if (y < row.box.top + STRIP) return { by: first(row), side: "over" };
  const away = ({ box: b }) => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
  const col = row.cols.reduce((a, b) => (away(b) < away(a) ? b : a)), edge = Math.min(60, (col.box.right - col.box.left) * 0.2);
  const side = x < col.box.left + edge ? "left" : x > col.box.right - edge ? "right" : null;
  if (side && !narrow) {
    const others = row.cols.map((c) => c.panels.map((p) => p.id).filter((p) => p !== id)).filter((c) => c.length);
    if (others.length < MOST && room([...others, [id]])) return { by: col.panels[0].id, side };
  }
  const by = col.panels.find(({ box: b }) => y < (b.top + b.bottom) / 2);
  return by ? { by: by.id, side: "above" } : { by: col.panels.at(-1).id, side: "below" };
}
