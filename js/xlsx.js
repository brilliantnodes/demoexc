// Writes an Excel workbook (.xlsx) in the browser. A plain text table would open wrongly wherever Excel expects
// another decimal sign than a point; here a number is a number and a date is a date everywhere.

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// What a cell can be: a text, or one of these. null is an empty cell.
export const num = (text) => ({ n: text });    // a decimal number, as text so that no digit is lost on the way
export const count = (n) => ({ i: n });        // a whole number, such as a batch's
export const time = (unix) => ({ t: unix });   // a time in seconds, shown on this computer's clock
export const utc = (unix) => ({ u: unix });    // the same in universal time, the same for every reader
export const head = (text) => ({ h: text });   // a column's title

// serial is a time as Excel counts it: days since the end of 1899, on the local clock.
export function serial(unix) {
  const d = new Date(unix * 1000);
  return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 86400000 + 25569).toFixed(8);
}

function column(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function cell(v, ref) {
  if (v === null || v === undefined || v === "") return "";
  if (v.n !== undefined) return `<c r="${ref}" s="3"><v>${esc(v.n)}</v></c>`;
  if (v.i !== undefined) return `<c r="${ref}"><v>${esc(v.i)}</v></c>`;
  if (v.t !== undefined) return `<c r="${ref}" s="1"><v>${serial(v.t)}</v></c>`;
  if (v.u !== undefined) return `<c r="${ref}" s="1"><v>${(v.u / 86400 + 25569).toFixed(8)}</v></c>`;
  return `<c r="${ref}"${v.h !== undefined ? ' s="2"' : ""} t="inlineStr"><is><t xml:space="preserve">${esc(v.h ?? v)}</t></is></c>`;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org";
const MAIN = `xmlns="${NS}/spreadsheetml/2006/main"`;

function sheetXml({ widths = [], rows, freeze }) {
  const pane = freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : "";
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  return `${XML}<worksheet ${MAIN}>${pane}${cols}<sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, column(x) + (y + 1))).join("")}</row>`).join("")}</sheetData></worksheet>`;
}

const STYLES = `${XML}<styleSheet ${MAIN}><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/><numFmt numFmtId="165" formatCode="#,##0.00######"/></numFmts>` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// workbook makes the file out of sheets { name, widths, freeze, rows }; `freeze` rows stay in sight at the top.
export function workbook(sheets) {
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="${NS}/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = (list) => `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${list.join("")}</Relationships>`;
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  return zip([
    ["[Content_Types].xml", `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
      `${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", rels([rel("rId1", "officeDocument", "xl/workbook.xml")])],
    ["xl/workbook.xml", `${XML}<workbook ${MAIN} xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", rels([...sheets.map((_, i) => rel(`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`)), rel(`rId${sheets.length + 1}`, "styles", "styles.xml")])],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(data) {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// zip packs the files without compressing them.
function zip(files) {
  const enc = new TextEncoder(), parts = [], index = [];
  let at = 0;
  const put = (list, sig, fields, ...tail) => {
    const b = new DataView(new ArrayBuffer(4 + fields.reduce((n, [size]) => n + size, 0)));
    b.setUint32(0, sig, true);
    let p = 4;
    for (const [size, v] of fields) { if (size === 2) b.setUint16(p, v, true); else b.setUint32(p, v, true); p += size; }
    for (const x of [new Uint8Array(b.buffer), ...tail]) { list.push(x); if (list === parts) at += x.length; }
  };
  for (const [name, text] of files) {
    const n = enc.encode(name), data = enc.encode(text), start = at;
    // version, flags (names in UTF-8), stored, time, date (1 Jan 1980), checksum, sizes, name length, extra
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, crc32(data)], [4, data.length], [4, data.length], [2, n.length], [2, 0]];
    put(parts, 0x04034b50, common, n, data);
    put(index, 0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, start]], n);
  }
  const start = at, size = index.reduce((n, x) => n + x.length, 0);
  parts.push(...index);
  put(parts, 0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, start], [2, 0]]);
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}
