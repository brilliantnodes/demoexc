// A clock for a page in the background: a browser slows the page's own timers down there, but not a worker's.
setInterval(() => postMessage(0), 3000);
