// The foot of every page: the reader's language and colours, and links to everything the page has. A link whose page
// is not there (this server has no futures, or this copy of the page leaves it out) is not shown.
const GROUPS = [
  ["This demo", [["about", "How it works"], ["status", "Demo status"], ["check", "Check it yourself"], ["proofs", "Live proofs"], ["questions", "Questions and answers"]]],
  ["Trade", [["trade", "Buy and sell ZCD"], ["futures", "Futures"], ["convert", "Convert"], ["whatif", "“What if” lab"], ["study", "Study"], ["vaults", "Shared vaults"], ["fees", "Fees"]]],
  ["Your account", [["wallet", "Wallet"], ["quality", "Trade quality"], ["funds", "Deposit & withdraw"], ["accounts", "Accounts"], ["rewards", "Rewards"], ["record", "Track record"], ["tax", "Tax records"], ["phone", "Alerts on your phone"], ["settings", "Settings"]]],
  ["Safety", [["safety", "Account safety"], ["heir", "Inheritance"], ["scams", "Spot a scam"], ["escape", "Leaving on your own"]]],
  ["Rules and rights", [["risk", "Risk warning"], ["terms", "Terms of use"], ["privacy", "What we know about you"], ["complaints", "How to complain"], ["authorities", "Requests from authorities"]]],
];

// shown gives the groups with the links that lead somewhere: has(route) says whether a page is there.
export const shown = (has) => GROUPS.map(([name, links]) => [name, links.filter(([route]) => has(route))]).filter(([, links]) => links.length);

const ICONS = {
  lang: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18",
  currency: "M12 3a9 9 0 100 18 9 9 0 000-18zM14.8 9.2c-.6-1-1.600-1.400-2.800-1.400-1.600 0-2.800.8-2.800 2.100 0 2.900 5.800 1.300 5.800 4.200 0 1.300-1.300 2.100-3 2.100-1.400 0-2.500-.5-3.100-1.600M12 6v12",
  theme: "M20 14.500A8.500 8.500 0 019.500 4 8.500 8.500 0 1020 14.500z",
};

// Zycord's own places, exactly as zycord.com links to them (28 Dec 2026). Coins attract false accounts: add only what
// that page links to. It has no account on X, YouTube or Reddit. The marks are from simple-icons 16.42.0 (CC0).
export const COMMUNITY = [
  ["zycord.com", "https://zycord.com/", "", ICONS.lang],
  ["Bitcointalk", "https://bitcointalk.org/index.php?topic=5592720.0", "", "M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5"],
  ["Discord", "https://discord.gg/8DXTADJ6Es", "full", "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"],
  ["Telegram", "https://t.me/+ufeCItfHJWU3ZjBl", "full", "M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"],
  ["GitLab", "https://gitlab.com/zycord-group/zycord-node", "full", "m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z"],
];

// footer fills the element once and again after a change of the settings. `choices` lists [key, name]; now(key) is the
// present value in words, and pick(key) lets the reader change it.
export function footer({ h, el, has, choices, now, pick }) {
  const icon = (d, cls = "") => {
    const make = (tag, attrs) => { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
    const svg = make("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: cls });
    svg.append(make("path", { d }));
    return svg;
  };
  const values = choices.map(([key, name]) => {
    const value = h("span", { class: "foot-value", translate: key === "theme" ? null : "no" });
    return { key, value, row: h("button", { type: "button", id: `foot-${key}`, onclick: () => pick(key) }, icon(ICONS[key]), h("span", {}, h("span", { class: "foot-name" }, name), value)) };
  });
  const tell = () => { for (const { key, value } of values) value.textContent = now(key); };
  tell();
  addEventListener("zycord-settings", tell);
  el.replaceChildren(
    h("div", { class: "foot-in" },
      h("section", { class: "foot-choices" }, h("h2", {}, "Your choices"), values.map((v) => v.row),
        h("div", { class: "foot-community" }, h("h2", {}, "Zycord community"),
          h("ul", {}, COMMUNITY.map(([name, href, cls, d]) => h("li", {}, h("a", { href, target: "_blank", rel: "noopener noreferrer", translate: "no" }, icon(d, cls), name)))),
          h("p", {}, "These belong to the Zycord project and its community. They did not make this demo."))),
      h("nav", { "aria-label": "All pages" }, shown(has).map(([name, links]) =>
        h("section", {}, h("h2", {}, name), h("ul", {}, links.map(([route, text]) => h("li", {}, h("a", { href: `#/${route}` }, text)))))))),
    h("p", { class: "foot-end" }, "A software demo with made-up tokens. Not an exchange, not an offer and not advice."));
}
