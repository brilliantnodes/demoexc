// Runs before the page shows, so that a dark page does not flash white first. js/settings.js has the choice.
(() => {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const set = () => {
    let choice;
    try { choice = JSON.parse(localStorage.getItem("zycord.settings") || "{}").theme; } catch { /* as the device */ }
    document.documentElement.dataset.theme = choice === "dark" || (choice !== "light" && dark.matches) ? "dark" : "light";
  };
  set();
  dark.addEventListener("change", set);
  addEventListener("zycord-settings", set);
  addEventListener("storage", set); // chosen in another tab
})();
