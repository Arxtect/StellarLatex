import { inflateSync } from 'node:zlib'

/**
 * PDF bytes without what changes from run to run: dates, ID, build banner,
 * and the byte offsets those shift.
 */
export function normalizePdf(b64) {
  if (!b64) return null
  let s = Buffer.from(b64, 'base64').toString('latin1')
  // Object streams hide the Info dictionary; inflate every stream first.
  // The date sits in a compressed object stream, so its compressed length,
  // and every offset after it, can change by a byte from run to run: the
  // cross-reference stream (offsets only) is left out.
  s = s.replace(/stream\r?\n([\s\S]*?)(\r?)\nendstream/g, (m, body, cr, offset, whole) => {
    // The stream's dictionary: from its object's `obj` keyword to here.
    const dict = whole.slice(whole.lastIndexOf('obj', offset), offset)
    if (/\/Type\s*\/XRef/.test(dict)) return 'stream\n(xref stream)\nendstream'
    // A \r before \nendstream is either the end-of-line marker or the
    // compressed data's last byte (1 stream in 256): try both.
    for (const data of cr ? [body, body + cr] : [body]) {
      try {
        return `stream\n${inflateSync(Buffer.from(data, 'latin1')).toString('latin1')}\nendstream`
      } catch {}
    }
    return m
  })
  return s
    .replace(/\/(CreationDate|ModDate)\s*\(D:[^)]*\)/g, '/$1()')
    // xdvipdfmx stamps the time again, to the minute.
    .replace(/\/Creator\s*\( XeTeX output [0-9.:]+\)/g, '/Creator()')
    // The file ID is random; xdvipdfmx writes it as <hex> or, depending on
    // the bytes, as a (literal) string with escapes.
    .replace(/\/ID\s*\[\s*(?:<[0-9A-Fa-f]*>|\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\))\s*(?:<[0-9A-Fa-f]*>|\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\))\s*\]/g, '/ID[]')
    // The banner names the engine's build date and holds balanced parentheses.
    .replace(/\/PTEX\.Fullbanner\s*\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\)/gi, '/PTEX.Fullbanner()')
    .replace(/\/Length \d+/g, '/Length')
    .replace(/\d{10} \d{5} [nf]/g, 'xref')
    .replace(/startxref\s+\d+/g, 'startxref')
}

