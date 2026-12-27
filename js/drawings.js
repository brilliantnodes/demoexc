// What a trader draws on a chart: levels ({kind: "level", p}) and lines from one point to another ({kind: "line",
// a, b}, each {t, p}: seconds and raw price). Kept in this browser, for each market of an exchange.

const MOST = 40; // of one market

export function drawings(vault, store = globalThis.localStorage) {
  const key = `zycord.drawings.${vault}`;
  const all = () => { try { return JSON.parse(store.getItem(key) || "{}"); } catch { return {}; } };
  return {
    of: (market) => all()[market] || [],
    save(market, list) { try { store.setItem(key, JSON.stringify({ ...all(), [market]: list.slice(-MOST) })); } catch { /* a browser that keeps nothing */ } },
  };
}

// away is how far, in pixels, the point (x, y) is from a drawing. scale.x(t) and scale.y(p) say where things are.
export function away(d, scale, x, y) {
  if (d.kind === "level") return Math.abs(scale.y(d.p) - y);
  const ax = scale.x(d.a.t), ay = scale.y(d.a.p), bx = scale.x(d.b.t), by = scale.y(d.b.p);
  const long = (bx - ax) ** 2 + (by - ay) ** 2;
  const at = long ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
  return Math.hypot(ax + at * (bx - ax) - x, ay + at * (by - ay) - y);
}

// nearest is the index of the drawing within `reach` pixels of a point, the last drawn first, or -1.
export function nearest(list, scale, x, y, reach = 8) {
  let best = -1, least = reach;
  list.forEach((d, i) => { const far = away(d, scale, x, y); if (far <= least) { best = i; least = far; } });
  return best;
}

// moved is a drawing shifted by dt seconds and dp of price.
export const moved = (d, dt, dp) => (d.kind === "level" ? { ...d, p: d.p + dp } : { ...d, a: { t: d.a.t + dt, p: d.a.p + dp }, b: { t: d.b.t + dt, p: d.b.p + dp } });
