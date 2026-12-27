// The operator's live feed (specs/operator-v0.14.md): the book and the latest trades of the market on the screen, as
// they change. The page still asks for everything every few seconds, so without a feed it only shows them later.

const EVENTS = ["book", "trades"];

// live follows one market at a time. on(name, data) gets each event of the market followed last.
export function live(url, on, Source = globalThis.EventSource) {
  let source = null, market = null;
  return {
    follow(m) {
      if (m === market || !Source) return;
      source?.close();
      [source, market] = [null, m];
      if (m === null) return;
      const s = source = new Source(`${url}?markets=${m}`); // it connects again by itself
      for (const name of EVENTS) {
        s.addEventListener(name, (e) => {
          if (source !== s) return;
          const data = JSON.parse(e.data);
          if (data.market === m) on(name, data);
        });
      }
    },
  };
}
