// A small Markdown renderer for the escape guide draft: headings, paragraphs, lists, tables,
// block quotes, code blocks, inline code, bold and italics. It builds DOM nodes with textContent
// only, so nothing in the file can run as HTML. Links are shown as text.

function inline(parent, text) {
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const t = m[0];
    let n;
    if (t.startsWith("`")) { n = document.createElement("code"); n.textContent = t.slice(1, -1); }
    else if (t.startsWith("**")) { n = document.createElement("strong"); n.textContent = t.slice(2, -2); }
    else if (t.startsWith("*")) { n = document.createElement("em"); n.textContent = t.slice(1, -1); }
    else { n = document.createElement("span"); n.className = "md-link"; n.textContent = t.slice(1, t.indexOf("]")); }
    parent.append(n);
    last = m.index + t.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

export function render(md) {
  const root = document.createElement("div");
  root.className = "md";
  const lines = md.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      const buf = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) buf.push(lines[i]);
      code.textContent = buf.join("\n");
      pre.append(code);
      root.append(pre);
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const n = document.createElement(`h${h[1].length + 1}`);
      inline(n, h[2]);
      root.append(n);
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const q = document.createElement("blockquote");
      const buf = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) buf.push(lines[i].replace(/^>\s?/, ""));
      const p = document.createElement("p");
      inline(p, buf.join(" "));
      q.append(p);
      root.append(q);
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i]);
      const table = document.createElement("table");
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      rows.forEach((r, k) => {
        if (k === 1 && /^[\s|:-]+$/.test(r)) return;
        const tr = document.createElement("tr");
        cells(r).forEach((c) => {
          const td = document.createElement(k === 0 ? "th" : "td");
          inline(td, c);
          tr.append(td);
        });
        table.append(tr);
      });
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      wrap.append(table);
      root.append(wrap);
      continue;
    }
    const li = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const list = document.createElement(ordered ? "ol" : "ul");
      for (; i < lines.length; ) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
        if (!m) break;
        const item = document.createElement("li");
        let text = m[3];
        for (i++; i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s/.test(lines[i]); i++) text += " " + lines[i].trim();
        inline(item, text);
        list.append(item);
      }
      root.append(list);
      continue;
    }
    if (line.trim() === "") { i++; continue; }
    const buf = [];
    for (; i < lines.length && lines[i].trim() !== "" && !/^(#|>|\||```|\s*([-*]|\d+\.)\s)/.test(lines[i]); i++) buf.push(lines[i]);
    const p = document.createElement("p");
    inline(p, buf.join(" "));
    root.append(p);
  }
  return root;
}
