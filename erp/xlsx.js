// ============================================================================
//  EXCEL (.xlsx) O'QISH — kutubxonasiz
//
//  Zavod qoldiqni Excel'da yuritadi, shuning uchun fayl .xlsx bo'lib keladi.
//  npm dagi tayyor kutubxonalarning eng mashhuri (xlsx@0.18) prototype
//  pollution zaifligi bilan qolib ketgan, qolganlari esa shu bitta ish
//  uchun juda katta. .xlsx o'zi — ichida XML turgan ZIP arxiv, va bizga
//  undan faqat o'qish kerak, shuning uchun shu yerda o'qiladi.
//
//  Qo'llab-quvvatlanadi: birinchi varaq, matn va raqam kataklari, umumiy
//  satrlar jadvali (sharedStrings) va katak ichidagi satrlar (inlineStr).
//  Formulalar hisoblanmagan qiymati bilan olinadi — Excel uni faylga
//  o'zi yozib qo'yadi.
// ============================================================================
const zlib = require('zlib');

// ────────────────────────────────────────────────────────────────────── ZIP
// Markaziy katalogdan yuramiz: faqat u fayl nomi va o'rnini ishonchli
// beradi (lokal sarlavhada uzunliklar 0 bo'lishi mumkin).
function unzip(buf) {
  const EOCD = 0x06054b50;
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== EOCD) end--;
  if (end < 0) throw new Error('Fayl .xlsx emas (ZIP tuzilmasi topilmadi)');

  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const files = {};

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method  = buf.readUInt16LE(p + 10);
    const size    = buf.readUInt32LE(p + 20);      // siqilgan hajm
    const nameLen = buf.readUInt16LE(p + 28);
    const extLen  = buf.readUInt16LE(p + 30);
    const cmtLen  = buf.readUInt16LE(p + 32);
    const offset  = buf.readUInt32LE(p + 42);
    const name    = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extLen + cmtLen;

    // Lokal sarlavha: ma'lumot qayerdan boshlanishini shundan hisoblaymiz
    const lNameLen = buf.readUInt16LE(offset + 26);
    const lExtLen  = buf.readUInt16LE(offset + 28);
    const start    = offset + 30 + lNameLen + lExtLen;
    const raw      = buf.subarray(start, start + size);
    files[name] = method === 0 ? raw : zlib.inflateRawSync(raw);
  }
  return files;
}

// ────────────────────────────────────────────────────────────────────── XML
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, e) =>
  e[0] === '#'
    ? String.fromCodePoint(parseInt(e[1] === 'x' ? e.slice(2) : e.slice(1), e[1] === 'x' ? 16 : 10))
    : ENT[e] ?? m);

// <si> ichida bir nechta <t> bo'lishi mumkin (matn qismlarga bo'lingan) —
// hammasi birlashtiriladi, aks holda "Milano vitrina" dan "Milano" qoladi.
function sharedStrings(xml) {
  if (!xml) return [];
  return [...xml.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si]) =>
    unesc([...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')));
}

// "BC12" → { col: 54, row: 12 }. Ustun harflari 26 lik sanoq sistemasi.
function cellRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref || '');
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

// Excel sanani raqam qilib saqlaydi: 1900-01-01 dan boshlab kunlar soni.
// 1900 kabisa yili emas, lekin Excel uni kabisa deb hisoblaydi — shuning
// uchun 1899-12-30 dan sanaladi.
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const serialToDate = (n) => {
  const d = new Date(EXCEL_EPOCH + Math.round(n) * 86400000);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
};

// Sana formatidagi kataklarni ajratish uchun: styles.xml dagi numFmt
// raqami sana ko'rsatsa, qiymat kunlar soni deb o'qiladi.
const DATE_FMT = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57, 58]);
function dateStyles(stylesXml) {
  if (!stylesXml) return new Set();
  const xml = stylesXml.toString('utf8');
  const custom = new Set();
  for (const [, id, code] of xml.matchAll(/<numFmt[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g))
    if (/[dmy]/i.test(code) && !/[hs]/i.test(code)) custom.add(Number(id));

  const block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  const out = new Set();
  if (!block) return out;
  [...block[1].matchAll(/<xf[^>]*numFmtId="(\d+)"[^>]*\/?>/g)].forEach(([, id], i) => {
    const n = Number(id);
    if (DATE_FMT.has(n) || custom.has(n)) out.add(i);
  });
  return out;
}

// ──────────────────────────────────────────────────────────── ASOSIY FUNKSIYA
// Birinchi varaqni qatorlar massivi qilib qaytaradi: rows[r][c] — satr.
// Bo'sh katak '' bo'ladi, shunda ustun tartibi buzilmaydi.
function readSheet(buf) {
  const files = unzip(buf);
  const sheetName = Object.keys(files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort()[0];
  if (!sheetName) throw new Error('Faylda varaq topilmadi');

  const ss = sharedStrings(files['xl/sharedStrings.xml']);
  const dates = dateStyles(files['xl/styles.xml']);
  const xml = files[sheetName].toString('utf8');

  const rows = [];
  // Atributlar DANGASA olinadi: `[^>]*` ochko'z bo'lsa o'zi yopiladigan
  // katakdagi (`<c r="F2"/>`) yakuniy `/` ni ham yutadi va keyingi shart
  // `>` tarmog'iga tushib, bir nechta katakni bitta qilib qo'shib yuboradi.
  for (const [, attrs, body] of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const ref = /r="([A-Z]+\d+)"/.exec(attrs);
    const at = cellRef(ref?.[1]);
    if (!at) continue;
    const type = /t="([^"]+)"/.exec(attrs)?.[1];
    const style = Number(/s="(\d+)"/.exec(attrs)?.[1] ?? -1);

    let val = '';
    if (type === 'inlineStr') {
      val = unesc([...(body || '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
    } else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body || '')?.[1];
      if (v == null) val = '';
      else if (type === 's') val = ss[Number(v)] ?? '';
      else if (type === 'b') val = v === '1' ? 'ha' : "yo'q";
      else if (type === 'str' || type === 'e') val = unesc(v);
      else val = dates.has(style) && v !== '' ? serialToDate(Number(v)) : unesc(v);
    }

    (rows[at.row] ||= [])[at.col] = String(val).trim();
  }

  // Siyrak massivni to'ldiramiz: bo'sh katak undefined emas, '' bo'lsin
  const width = rows.reduce((n, r) => Math.max(n, r?.length || 0), 0);
  return rows.map((r) => Array.from({ length: width }, (_, i) => (r?.[i] ?? '')));
}

// ============================================================================
//  ★ YOZISH (zavod qarori, 2026-12; Tahlilchi AI «Excel qilib ber»).
//  Tashqi kutubxonasiz: bir nechta varaq, qalin sarlavha, filtr, tepa
//  qator qotirilgan, ustun kengligi matnga qarab. Matn — inlineStr, son —
//  son bo'lib yoziladi (Excel'da qo'shish va filtr ishlaydi).
// ============================================================================
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nm = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8); h.writeUInt32LE(0x21, 10); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, nm, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(0x21, 12);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nm);
    offset += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8);
  e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, e]);
}

const xesc = (v) => String(v ?? '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const harf = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
//  Varaq nomi: 31 belgi, []:*?/\ taqiqlangan, takrorlanmaydi.
function varaqNomi(nom, band) {
  let n = String(nom || 'Varaq').replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || 'Varaq';
  let k = 2, asl = n;
  while (band.has(n.toLowerCase())) n = (asl.slice(0, 28) + ' ' + k++).slice(0, 31);
  band.add(n.toLowerCase());
  return n;
}

//  varaqlar: [{ nomi, ustunlar: [matn], qatorlar: [[matn|son]] }]
function writeBook(varaqlar) {
  const band = new Set();
  const vs = varaqlar.map((v) => ({ ...v, nomi: varaqNomi(v.nomi, band) }));
  const files = [];
  files.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${vs.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`]);
  files.push(['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`]);
  files.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${vs.map((v, i) => `<sheet name="${xesc(v.nomi)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${vs.map((v, i) => v.qatorlar.length && v.ustunlar.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xesc(v.nomi).replace(/'/g, "''")}'!$A$1:$${harf(v.ustunlar.length - 1)}$${v.qatorlar.length + 1}</definedName></definedNames>` : '').join('').replace(/<\/definedNames><definedNames>/g, '')}</workbook>`]);
  files.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${vs.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${vs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`]);
  //  0 — oddiy, 1 — qalin sarlavha (kulrang fon), 2 — son «# ##0,##»
  files.push(['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]);
  vs.forEach((v, i) => {
    const kenglik = v.ustunlar.map((u, j) => Math.min(60, Math.max(8,
      String(u).length + 2, ...v.qatorlar.slice(0, 500).map((q) => String(q[j] ?? '').length + 1))));
    const katak = (val, r, c, st) => {
      const ref = harf(c) + r;
      if (typeof val === 'number' && Number.isFinite(val))
        return `<c r="${ref}" s="${st ?? 2}"><v>${val}</v></c>`;
      if (val === null || val === undefined || val === '') return '';
      return `<c r="${ref}" t="inlineStr"${st ? ` s="${st}"` : ''}><is><t xml:space="preserve">${xesc(val)}</t></is></c>`;
    };
    const qator = (arr, r, st) => `<row r="${r}">${arr.map((x, c) => katak(x, r, c, st)).join('')}</row>`;
    const oxirgi = harf(Math.max(0, v.ustunlar.length - 1)) + (v.qatorlar.length + 1);
    files.push([`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${kenglik.length ? `<cols>${kenglik.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${qator(v.ustunlar, 1, 1)}${v.qatorlar.map((q, r) => qator(q, r + 2)).join('')}</sheetData>${v.qatorlar.length && v.ustunlar.length ? `<autoFilter ref="A1:${oxirgi}"/>` : ''}</worksheet>`]);
  });
  return zip(files);
}

module.exports = { readSheet, writeBook };
