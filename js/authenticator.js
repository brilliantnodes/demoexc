// The authenticator app as the trading key's second factor (specs/web-authenticator.md). The key in this
// browser opens with the passcode AND a share of 32 random bytes that the exchange keeps, and gives only for a
// current six-digit code. So the code is part of the lock: a copied key and its passcode are not enough.
import { ago } from "./format.js";

// digits reads a code as people type it ("123 456"); null if it cannot be one.
export function digits(text) {
  const s = String(text ?? "").replace(/[\s-]/g, "");
  return /^[0-9]{6}$/.test(s) ? s : null;
}

// words is the sentence for an answer without a share.
export function words({ why, seconds = 0 }) {
  switch (why) {
    case "wrong": return "That code is not right. Use the one your app shows now.";
    case "used": return "That code was used already. Wait until your app shows the next one.";
    case "wait": return `Too many wrong codes. Try again in ${ago(seconds)}, or use the recovery code.`;
    case "clock": return `The clocks of your phone and of the exchange are about ${ago(Math.max(90, Math.abs(seconds)))} apart. Set the phone and this computer to automatic time, then enter a new code.`;
    case "unknown": return "The exchange does not know this authenticator. Use the recovery code.";
    case "busy": return "Too many people are setting up an authenticator right now. Try again in a few minutes.";
    default: return "The exchange could not check the code. Try again.";
  }
}

// authenticators talks to the exchange. post(path, body) gives its answer.
export function authenticators({ h, modal, post, on, test }) {
  // open gives the share for a code, and how many wrong codes came before it.
  async function open(id, code) {
    if (!on()) throw new Error(words({ why: "unknown" }));
    const out = await post("api/2fa/open", { id, code });
    if (!out.share) throw new Error(words(out));
    return out;
  }

  // forget takes an authenticator off the exchange. What it opened then needs the recovery code.
  const forget = (id, share) => post("api/2fa/remove", { id, share }).catch(() => {});

  // setUp shows the QR code and waits for the first code. It gives { id, share }, or null if the trader stops.
  async function setUp(site, name) {
    const made = await post("api/2fa/new", { site, name });
    if (!made.id) throw new Error(made.why === "busy" ? words(made) : words({}));
    return new Promise((resolve) => {
      let code, err, btn;
      const go = async () => {
        err.textContent = "";
        const d = digits(code.value);
        if (!d) { err.textContent = "The code has six digits."; return; }
        btn.disabled = true;
        try {
          const { share } = await open(made.id, d);
          m.close();
          resolve({ id: made.id, share });
        } catch (e) {
          err.textContent = e.message === words({ why: "unknown" }) ? "This QR code is too old. Close this window and start again." : e.message;
          code.select();
        }
        btn.disabled = false;
      };
      const m = modal(h("h2", {}, "Scan this with your authenticator app"),
        h("p", {}, "Open your authenticator app (Google Authenticator, Microsoft Authenticator, Authy or another one), press +, and point your phone at the code."),
        h("img", { class: "qr", alt: "QR code for your authenticator app", src: `data:image/png;base64,${made.png}` }),
        h("details", { class: "field" }, h("summary", {}, "I cannot scan it"),
          h("p", { class: "small" }, "On this phone or computer: ", h("a", { href: made.url }, "open my authenticator app"), "."),
          h("p", { class: "small" }, "Or type this key into the app. It is a time-based key."),
          h("p", { class: "code mono small", id: "authKey", translate: "no" }, made.secret.replace(/(.{4})(?=.)/g, "$1 "))),
        h("label", { class: "field" }, h("span", {}, "Enter the six digits it shows now"),
          h("div", { class: "input" }, code = codeInput(h, (e) => e.key === "Enter" && !btn.disabled && go()))),
        err = h("div", { class: "err" }),
        test() ? h("p", { class: "hint" }, "In this demo the part that belongs on a server is kept in your browser too. It shows how the software works, not how strong it is.") : null,
        h("div", { class: "actions" },
          h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); resolve(null); } }, "Cancel"),
          btn = h("button", { class: "btn", type: "button", onclick: go }, "Continue")));
      setTimeout(() => code.focus(), 30);
    });
  }

  return { open, forget, setUp };
}

// codeInput is the field for the six digits. Phones show digits only and offer a code they know.
export const codeInput = (h, onkeydown) => h("input", { class: "mono", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 8, placeholder: "123456", "data-code": "", onkeydown });
