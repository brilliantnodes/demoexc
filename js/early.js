// Runs before the page shows, so that a dark page does not flash white first, and prices never show in another colour than
// the reader chose. js/settings.js has the choices, css/tints.css the colours.
(() => {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const set = () => {
    let kept = {};
    try { kept = JSON.parse(localStorage.getItem("zycord.settings") || "{}") || {}; } catch { /* as the device */ }
    const page = document.documentElement.dataset, tint = ["classic", "eyes"].includes(kept.tint) ? kept.tint : "zycord", up = kept.up === "red" ? "red" : "green";
    page.theme = kept.theme === "dark" || (kept.theme !== "light" && dark.matches) ? "dark" : "light";
    if (tint === "zycord" && up === "green") { delete page.tint; delete page.up; } else { page.tint = tint; page.up = up; }
  };
  set();
  dark.addEventListener("change", set);
  addEventListener("zycord-settings", set);
  addEventListener("storage", set); // chosen in another tab
})();
