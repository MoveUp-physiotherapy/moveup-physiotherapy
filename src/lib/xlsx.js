// Writes a plain Excel file with several sheets. No library is needed: an .xlsx file is a zip of small XML files.
// Text stays text, so a phone number keeps its zeros and nothing can run as a formula.

const MOST = 32000 // Excel allows 32,767 characters in one cell
const letters = n => (n > 25 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26)
// eslint-disable-next-line no-control-regex
const xml = v => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

// A text that is too long for one cell goes on in extra columns.
function splitLong({ name, columns, rows }) {
  const parts = columns.map((_, i) => Math.max(1, ...rows.map(row => Math.ceil(String(row[i] ?? '').length / MOST))))
  if (parts.every(n => n === 1)) return { name, columns, rows }
  const spread = (row, cell) => row.flatMap((v, i) => Array.from({ length: parts[i] }, (_, n) => cell(v, n)))
  return { name, columns: spread(columns, (v, n) => n ? `${v} (part ${n + 1})` : v), rows: rows.map(row => spread(row, (v, n) => typeof v === 'string' ? v.slice(n * MOST, (n + 1) * MOST) : n ? null : v)) }
}

function sheetXml({ columns, rows }) {
  const cell = (v, x, y, style = '') => v == null || v === '' ? ''
    : typeof v === 'number' && Number.isFinite(v) ? `<c r="${letters(x)}${y}"${style}><v>${v}</v></c>`
    : `<c r="${letters(x)}${y}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`
  const width = i => rows.slice(0, 200).reduce((most, row) => Math.max(most, String(row[i] ?? '').length), String(columns[i]).length)
  return `${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${columns.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(45, width(i) + 3)}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + `<row r="1">${columns.map((v, x) => cell(v, x, 1, ' s="1"')).join('')}</row>`
    + rows.map((row, i) => `<row r="${i + 2}">${row.map((v, x) => cell(v, x, i + 2)).join('')}</row>`).join('') + '</sheetData></worksheet>'
}

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
async function squeeze(bytes) {
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) }
  catch { return null } // An older browser. The file is bigger then, and just as good.
}

async function zip(files) {
  const parts = [], list = []
  let at = 0
  for (const [path, content] of files) {
    const name = new TextEncoder().encode(path), raw = new TextEncoder().encode(content), small = await squeeze(raw), data = small || raw
    const same = [[2, 20], [2, 0x0800], [2, small ? 8 : 0], [2, 0], [2, 0x5c21], [4, crc32(raw)], [4, data.length], [4, raw.length], [2, name.length], [2, 0]]
    const bytes = fields => { const b = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0))); let p = 0; for (const [size, v] of fields) { size === 4 ? b.setUint32(p, v, true) : b.setUint16(p, v, true); p += size } return new Uint8Array(b.buffer) }
    const local = bytes([[4, 0x04034b50], ...same])
    parts.push(local, name, data)
    list.push(bytes([[4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name)
    at += local.length + name.length + data.length
    if (path === files.at(-1)[0]) {
      const size = list.reduce((n, x) => n + x.length, 0)
      return new Blob([...parts, ...list, bytes([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    }
  }
}

// sheets: [{ name, columns: ['Name', ...], rows: [[...], ...] }]
export function xlsxFile(sheets) {
  const all = sheets.map(splitLong), ns = 'http://schemas.openxmlformats.org', office = `${ns}/officeDocument/2006/relationships`, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${all.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${office}"><sheets>${all.map((s, i) => `<sheet name="${xml(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${ns}/package/2006/relationships">${all.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${all.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${head}<styleSheet xmlns="${ns}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...all.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
  ])
}
