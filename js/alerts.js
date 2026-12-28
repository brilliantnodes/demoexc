// Sounds, messages on the screen while the page is in the background, and price alerts. All of it runs in this
// page: the exchange knows nothing of it, and nothing comes once the page is closed. phonealerts.js has what does.

const KEEP = 20; // price alerts

// reached picks the alerts whose price has come. price(market) is the price now, null if it is not known.
export function reached(list, price) {
  return list.filter((a) => { const p = price(a.market); return p !== null && p !== undefined && (a.above ? BigInt(p) >= BigInt(a.at) : BigInt(p) <= BigInt(a.at)); });
}

// The sounds: notes in hertz, one after the other.
const TUNES = { good: [660, 880], bad: [440, 330, 262], price: [880, 880, 1175] };

export function alerts({ prefs, name, say = (t) => t, store = globalThis.localStorage, win = globalThis }) {
  let audio = null;

  function play(tune) {
    try {
      audio ||= new win.AudioContext();
      audio.resume?.();
      TUNES[tune].forEach((hz, i) => {
        const from = audio.currentTime + i * 0.13, tone = audio.createOscillator(), loud = audio.createGain();
        tone.frequency.value = hz;
        loud.gain.setValueAtTime(0.0001, from);
        loud.gain.exponentialRampToValueAtTime(0.18, from + 0.02);
        loud.gain.exponentialRampToValueAtTime(0.0001, from + 0.12);
        tone.connect(loud).connect(audio.destination);
        tone.start(from);
        tone.stop(from + 0.13);
      });
    } catch { /* no sound here */ }
  }

  // allow asks the browser for the right to show messages: "" if it has it, or what to do.
  async function allow() {
    if (!win.Notification) return "This browser cannot show messages.";
    if (win.Notification.permission === "default") await win.Notification.requestPermission();
    return win.Notification.permission === "granted" ? "" : "Your browser does not allow messages from this page. You can change that beside the address.";
  }

  // tell plays a sound, and shows a message if nobody is looking at the page. topic is "orders", "prices" or "margin";
  // the reader can turn the first two off.
  function tell(tune, text, topic) {
    const now = prefs.get();
    if ((topic === "orders" && now.tellOrders === false) || (topic === "prices" && now.tellPrices === false)) return;
    if (now.sound) play(tune);
    if (!now.notify || !win.document?.hidden || win.Notification?.permission !== "granted") return;
    try {
      const n = new win.Notification(name(), { body: say(text) });
      n.onclick = () => { win.focus(); n.close(); };
    } catch { /* some phones allow it to installed pages only */ }
  }

  // The price alerts of an exchange, by its vault.
  const book = (vault) => {
    const key = `zycord.pricealerts.${vault}`;
    const list = () => { try { return JSON.parse(store.getItem(key) || "[]"); } catch { return []; } };
    const save = (l) => store.setItem(key, JSON.stringify(l.slice(-KEEP)));
    return {
      list,
      add: (a) => save([...list().filter((x) => x.market !== a.market || x.at !== a.at), a]),
      drop: (a) => save(list().filter((x) => x.market !== a.market || x.at !== a.at)),
      // due takes out those that were reached and returns them.
      due(price) {
        const hit = reached(list(), price);
        if (hit.length) save(list().filter((x) => !hit.some((a) => x.market === a.market && x.at === a.at)));
        return hit;
      },
    };
  };

  return { play, allow, tell, book };
}
