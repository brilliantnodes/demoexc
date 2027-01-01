// The lines a chart can have besides its candles. Each takes the closing prices, oldest first, and gives a value
// for each of them: null while there are too few before it.

// average is the plain mean of the last n.
export function average(v, n) {
  let sum = 0;
  return v.map((x, i) => {
    sum += x - (i >= n ? v[i - n] : 0);
    return i >= n - 1 ? sum / n : null;
  });
}

// smooth is the exponential average: each new price counts 2/(n+1). It starts from the mean of the first n it has.
export function smooth(v, n) {
  const first = v.findIndex((x) => x !== null), k = 2 / (n + 1);
  let sum = 0, last = null;
  return v.map((x, i) => {
    if (first < 0 || i < first) return null;
    const at = i - first;
    if (at < n) { sum += x; last = at === n - 1 ? sum / n : null; return last; }
    return (last += (x - last) * k);
  });
}

// weighted is the weighted average: the newest of the last n prices counts n times, the one before it n-1 times, the oldest once.
export function weighted(v, n) {
  let sum = 0, all = 0; // of the last n: their sum, and their sum with the weights
  return v.map((x, i) => {
    all += n * x - sum;
    sum += x - (i >= n ? v[i - n] : 0);
    return i >= n - 1 ? all / ((n * (n + 1)) / 2) : null;
  });
}

// bands are Bollinger's: the average of n, and k standard deviations above and below it.
export function bands(v, n = 20, k = 2) {
  const mid = average(v, n);
  const wide = mid.map((m, i) => (m === null ? null : Math.sqrt(v.slice(i - n + 1, i + 1).reduce((t, x) => t + (x - m) ** 2, 0) / n) * k));
  return { mid, high: mid.map((m, i) => (m === null ? null : m + wide[i])), low: mid.map((m, i) => (m === null ? null : m - wide[i])) };
}

// strength is the relative strength index as Wilder smoothed it: 0 when prices only fell, 100 when they only rose.
export function strength(v, n = 14) {
  let up = 0, down = 0;
  return v.map((x, i) => {
    if (i === 0) return null;
    const by = x - v[i - 1], u = Math.max(by, 0), d = Math.max(-by, 0);
    if (i <= n) { up += u / n; down += d / n; } else { up += (u - up) / n; down += (d - down) / n; }
    if (i < n) return null;
    return up + down === 0 ? 50 : (100 * up) / (up + down);
  });
}

// trend is the MACD: the fast average less the slow one, its own average, and how far apart the two are.
export function trend(v, fast = 12, slow = 26, n = 9) {
  const a = smooth(v, fast), b = smooth(v, slow);
  const line = a.map((x, i) => (x === null || b[i] === null ? null : x - b[i]));
  const signal = smooth(line, n);
  return { line, signal, bars: line.map((x, i) => (x === null || signal[i] === null ? null : x - signal[i])) };
}
