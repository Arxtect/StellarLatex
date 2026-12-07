// Builds xetexfontlist.txt, the font name index the engines read to find
// fonts by name (XeTeXFontMgr_FC.cpp parses it; LuaTeX's font name lookup
// uses it too). One record per face, with the names and style data XeTeX's
// own font manager takes from FreeType and HarfBuzz:
//
//   readNames (XeTeXFontMgr_FC.cpp)       family, style and full names, PostScript name
//   getOpSizeRecAndStyleFlags,
//   getOpSize (XeTeXFontMgr.cpp)          weight, width, slant, style bits, design size
//
// Only sfnt fonts (.otf, .ttf, .ttc) are indexed.

const MAC_ROMAN_HIGH =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø' +
  '¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ'

function macRoman(bytes) {
  let s = ''
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : MAC_ROMAN_HIGH[b - 128]
  return s
}

function utf16be(bytes) {
  let s = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
  return s
}

function tables(buf, offset) {
  const n = buf.readUInt16BE(offset + 4)
  const t = new Map()
  for (let i = 0; i < n; i++) {
    const rec = offset + 12 + i * 16
    const tag = buf.toString('latin1', rec, rec + 4)
    t.set(tag, { offset: buf.readUInt32BE(rec + 8), length: buf.readUInt32BE(rec + 12) })
  }
  return t
}

/** Offsets of the faces in a font file (one, or several for a .ttc). */
function faceOffsets(buf) {
  if (buf.toString('latin1', 0, 4) !== 'ttcf') return [0]
  const n = buf.readUInt32BE(8)
  return Array.from({ length: n }, (_, i) => buf.readUInt32BE(12 + i * 4))
}

const FULL = 4, FAMILY = 1, STYLE = 2, PREF_FAMILY = 16, PREF_STYLE = 17, PSNAME = 6

function readNames(buf, t) {
  const name = t.get('name')
  const out = { full: [], family: [], style: [], prefFamily: [], prefStyle: [], ps: null }
  if (!name) return out
  const base = name.offset
  const count = buf.readUInt16BE(base + 2)
  const strings = base + buf.readUInt16BE(base + 4)
  const lists = { [FULL]: out.full, [FAMILY]: out.family, [STYLE]: out.style, [PREF_FAMILY]: out.prefFamily, [PREF_STYLE]: out.prefStyle }
  let psWin = null, psMac = null
  for (let i = 0; i < count; i++) {
    const r = base + 6 + i * 12
    const platform = buf.readUInt16BE(r), encoding = buf.readUInt16BE(r + 2)
    const language = buf.readUInt16BE(r + 4), id = buf.readUInt16BE(r + 6)
    const len = buf.readUInt16BE(r + 8), off = strings + buf.readUInt16BE(r + 10)
    const bytes = buf.subarray(off, off + len)
    if (id === PSNAME) {
      if (platform === 3 && psWin === null) psWin = utf16be(bytes)
      else if (platform === 1 && encoding === 0 && psMac === null) psMac = macRoman(bytes)
      continue
    }
    const list = lists[id]
    if (!list) continue
    // As readNames: the Mac Roman English name goes first, others after,
    // each name once.
    if (platform === 1 && encoding === 0 && language === 0) {
      const s = macRoman(bytes)
      const at = list.indexOf(s)
      if (at >= 0) list.splice(at, 1)
      list.unshift(s)
    } else if (platform === 0 || platform === 3) {
      const s = utf16be(bytes)
      if (!list.includes(s)) list.push(s)
    }
  }
  out.ps = (psWin ?? psMac ?? '').replace(/[^\x21-\x7e]/g, '')
  return out
}

/** The GPOS 'size' feature as HarfBuzz reads it (hb_ot_layout_get_size_params). */
function sizeParams(buf, t) {
  const gpos = t.get('GPOS')
  if (!gpos) return null
  const g = gpos.offset
  const list = g + buf.readUInt16BE(g + 6)
  const n = buf.readUInt16BE(list)
  for (let i = 0; i < n; i++) {
    const rec = list + 2 + i * 6
    if (buf.toString('latin1', rec, rec + 4) !== 'size') continue
    const feature = list + buf.readUInt16BE(rec + 4)
    const paramsOffset = buf.readUInt16BE(feature)
    if (!paramsOffset) return null
    const read = at => ({
      designSize: buf.readUInt16BE(at),
      subFamilyID: buf.readUInt16BE(at + 2),
      nameCode: buf.readUInt16BE(at + 4),
      minSize: buf.readUInt16BE(at + 6),
      maxSize: buf.readUInt16BE(at + 8),
    })
    const valid = p =>
      p.designSize !== 0 &&
      ((p.subFamilyID === 0 && p.nameCode === 0 && p.minSize === 0 && p.maxSize === 0) ||
        !(p.designSize < p.minSize || p.designSize > p.maxSize || p.nameCode < 256 || p.nameCode > 32767))
    // Old Adobe tools counted the offset from the FeatureList; HarfBuzz
    // tries there when the proper place doesn't hold valid parameters.
    let p = read(feature + paramsOffset)
    if (!valid(p)) p = read(list + paramsOffset)
    if (!valid(p)) return null
    return p
  }
  return null
}

const points = decipoints => (decipoints * 72.27) / 72 / 10

/** Records for every face of one font file. */
export function fontRecords(buf, fileName) {
  const records = []
  faceOffsets(buf).forEach((offset, index) => {
    const t = tables(buf, offset)
    const names = readNames(buf, t)
    if (!names.ps) return
    const family = names.prefFamily.length ? names.prefFamily : names.family
    const style = names.prefStyle.length ? names.prefStyle : names.style
    const rec = {
      path: fileName, index, family, style, full: names.full, ps: names.ps,
      subFamily: names.style[0] ?? '',
      weight: 0, width: 0, slant: 0, isReg: 0, isBold: 0, isItalic: 0,
      designSize: 10, minSize: 0, maxSize: 0, subFamilyID: 0, nameCode: 0,
    }
    const size = sizeParams(buf, t)
    if (size) {
      rec.designSize = points(size.designSize)
      if (size.subFamilyID || size.nameCode || size.minSize || size.maxSize) {
        rec.minSize = points(size.minSize)
        rec.maxSize = points(size.maxSize)
        rec.subFamilyID = size.subFamilyID
        rec.nameCode = size.nameCode
      }
    }
    const os2 = t.get('OS/2')
    if (os2) {
      rec.weight = buf.readUInt16BE(os2.offset + 4)
      rec.width = buf.readUInt16BE(os2.offset + 6)
      const sel = buf.readUInt16BE(os2.offset + 62)
      rec.isReg = (sel >> 6) & 1
      rec.isBold = (sel >> 5) & 1
      rec.isItalic = sel & 1
    }
    const head = t.get('head')
    if (head) {
      const mac = buf.readUInt16BE(head.offset + 44)
      if (mac & 1) rec.isBold = 1
      if (mac & 2) rec.isItalic = 1
    }
    const post = t.get('post')
    if (post) {
      const angle = buf.readInt32BE(post.offset + 4) / 65536
      rec.slant = Math.trunc(1000 * Math.tan((-angle * Math.PI) / 180))
    }
    records.push(rec)
  })
  return records
}

/** xetexfontlist.txt for the records, in XeTeXFontMgr_FC's format. */
export function formatFontList(records) {
  const lines = []
  records.forEach((r, id) => {
    lines.push(id, r.path, r.index)
    for (const list of [r.family, r.style, r.full]) lines.push(list.length, ...list)
    lines.push(r.ps, r.subFamily, r.weight, r.width, r.slant, r.isReg, r.isBold, r.isItalic)
    const size = x => Number(x.toFixed(6))
    lines.push(size(r.designSize), size(r.minSize), size(r.maxSize), r.subFamilyID, r.nameCode)
  })
  return lines.join('\n') + '\n'
}
