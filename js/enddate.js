// Orders that end on a date (specs/order-tools.md). The trader signs the date with the order: the operator takes the
// order out of the book after it, and the proof lets no batch later than it trade the order.
import { when } from "./format.js";

const DAY = 86400;
export const NEVER = 2 ** 32 - 1; // what an order without an end carries
export const LEAST = 60, MOST = 366 * DAY; // seconds from now
export const EXPIRED = "expired"; // the operator's reason

const CHOICES = [["", "Until I cancel it"], ["1", "For 1 day"], ["7", "For 7 days"], ["30", "For 30 days"], ["date", "Until a date I choose"]];

// endOf is when an order ends, from the number it carries; 0 if it does not.
export const endOf = (expiry) => (expiry && Number(expiry) < NEVER ? Number(expiry) : 0);

// localText is a time in the form a date field has: the trader's own clock, to the minute.
export function localText(sec) {
  const d = new Date(sec * 1000), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

// readEnd turns a choice into { until }, Unix seconds and 0 for no end, or into { bad }.
export function readEnd({ choice, text }, now) {
  if (!choice) return { until: 0 };
  if (choice !== "date") return { until: Math.floor(now) + Number(choice) * DAY };
  const until = Math.floor(new Date(text || "").getTime() / 1000);
  if (!Number.isFinite(until)) return { bad: "Choose the date and the time at which the order ends." };
  if (until < now + LEAST) return { bad: "The order has to end at least a minute from now." };
  if (until > now + MOST) return { bad: "The order can end at most a year from now." };
  return { until };
}

// choiceOf is the choice that stands for an order's own end.
export const choiceOf = (until) => (until ? { choice: "date", text: localText(until) } : { choice: "", text: "" });

// endField is the control. E holds the choice, so that it outlives the form. now() is the time in Unix seconds, and
// changed() is called when the trader chooses something else.
export function endField(h, E, { now, changed = () => {} }) {
  let date;
  const says = h("p", { class: "hint", "data-end": "says" });
  const show = () => {
    picker.hidden = E.choice !== "date";
    const { until, bad } = readEnd(E, now());
    says.textContent = until && !bad ? `It ends on ${when(until)}. What has not traded by then leaves the book.` : "";
    says.hidden = !says.textContent;
  };
  const select = h("select", { class: "coin", "aria-label": "How long the order waits", "data-end": "choice",
    onchange: () => {
      delete select.dataset.open;
      E.choice = select.value;
      if (E.choice === "date" && !E.text) date.value = E.text = localText(now() + DAY);
      show();
      changed();
    },
    // While the menu may be open the page does not draw itself again (app.js tick).
    onmousedown: () => { select.dataset.open = "1"; },
    onkeydown: (e) => { if (e.key === "Escape") delete select.dataset.open; else if (e.key !== "Tab") select.dataset.open = "1"; },
    onblur: () => { delete select.dataset.open; } }, CHOICES.map(([v, label]) => h("option", { value: v, selected: v === E.choice }, label)));
  const picker = h("div", { class: "input end-date" }, date = h("input", { type: "datetime-local", "aria-label": "Date and time at which the order ends", "data-end": "date",
    value: E.text, min: localText(now() + LEAST), max: localText(now() + MOST), oninput: () => { E.text = date.value; show(); changed(); } }));
  const el = h("div", { class: "field end-field" }, h("span", { class: "label" }, "Keep the order"), select, picker, says);
  show();
  return { el, read: () => readEnd(E, now()) };
}
