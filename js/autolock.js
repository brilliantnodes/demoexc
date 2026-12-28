// Locks the trading key after a time without use, so that somebody who comes to an open computer cannot trade. Orders
// over time, chasing orders and trailing stops sign with the key in this page: while one runs the key stays open, and
// the trader is told so. It locks when the last of them has ended.

const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];

// autoLock is built out of minutes() (0: never), open() (the key is unlocked), busy() (orders at work need it), lock()
// and stays() (says once why it does not lock).
export function autoLock({ minutes, open, busy, lock, stays, now = Date.now, win = globalThis }) {
  let last = now(), told = false;

  // check locks the key if its time has come. It goes by the clock, because a computer that slept runs no timers.
  function check() {
    const m = minutes();
    if (!open()) { told = false; return false; }
    if (!(m > 0) || now() - last < m * 60_000) return false;
    if (busy()) {
      if (!told) { told = true; stays(); }
      return false;
    }
    lock(m);
    return true;
  }

  // used is called for every press and movement. The first one after a long time finds the key locked already.
  function used() {
    if (now() - last > 1000) check();
    last = now();
  }

  if (win.addEventListener) {
    for (const e of EVENTS) win.addEventListener(e, used, { capture: true, passive: true });
    win.document?.addEventListener("visibilitychange", check);
    win.setInterval(check, 5000);
  }
  return { check, used, waits: () => told && open() && busy() };
}
