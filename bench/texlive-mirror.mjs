// A local stand-in for the TeX Live endpoint the engines fetch from
// (setTexliveEndpoint), so benchmarks don't depend on the network.
//
// The engine asks for `<engine>/<format>/<name>` and `<engine>/pk/<dpi>/<name>`
// and expects 200 with a `fileid` (or `pkid`) header naming the file, or 301
// when the file doesn't exist. Every answer is kept in the store, so a run
// replays exactly what earlier runs saw. A file not in the store is taken, in
// order, from:
//
// 1. the real endpoint (`upstream`), when it answers 200 or 301;
// 2. TeX Live 2025 (`tlArchive`, the frozen tlnet of that year):
//    - `99/<pkg>.tar.xz` is rebuilt like the endpoint's archives: the files
//      tlpkg.txt lists for <pkg>, flat, in that order, xz -6;
//    - any other file is looked up by name (plus the format's suffixes)
//      among the runfiles of all packages, else answered with 301; also
//      when the real endpoint answered 301, since it may serve a package's
//      files only as its archive.
//
// With `offline`, only the store is used and a miss is an error, so a
// benchmark can't silently fetch over the network.
import { execFile as execFileCb } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { fontRecords, formatFontList } from './lib/fontlist.mjs'

const execFile = promisify(execFileCb)

/**
 * The decoded segments of an endpoint path (`pdftex/26/article.cls`), or
 * null if one is empty, `.` or `..`, or holds a slash, backslash or NUL
 * once decoded: those would name a file outside the folder they are
 * joined to.
 */
export function pathSegments(relPath) {
  const segments = []
  for (const raw of relPath.split('/')) {
    let segment
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (segment === '' || segment === '.' || segment === '..' || /[/\\\0]/.test(segment)) {
      return null
    }
    segments.push(segment)
  }
  return segments
}

/** tar flags for a ustar archive owned by 0:0, for GNU tar (Linux) or bsdtar (macOS). */
let ownerZero
function ownerZeroFlags() {
  ownerZero ??= execFile('tar', ['--version']).then(({ stdout }) =>
    /GNU tar/.test(stdout)
      ? ['--format=ustar', '--owner=0', '--group=0', '--numeric-owner']
      : ['--format', 'ustar', '--uid', '0', '--gid', '0'],
  )
  return ownerZero
}

/**
 * TeX Live packages whose OpenType/TrueType fonts the synthesized
 * xetexfontlist.txt indexes. The endpoint's list covers all of TeX Live;
 * these are the families documents most often ask for by name, without
 * downloading every font package.
 */
const FONTLIST_PACKAGES = [
  'lm', 'lm-math', 'tex-gyre', 'tex-gyre-math', 'fandol',
  'libertinus-fonts', 'stix2-otf', 'sourcecodepro',
]

/** Suffixes kpathsea tries per format number (common/kpathsea/type.h). */
const FORMAT_SUFFIXES = {
  3: ['.tfm'],
  4: ['.afm'],
  6: ['.bib'],
  7: ['.bst'],
  10: ['.fmt'],
  11: ['.map'],
  20: ['.ofm', '.tfm'],
  23: ['.ovf', '.vf'],
  25: ['.eps', '.epsi'],
  26: ['.tex'],
  30: ['.pro'],
  32: ['.pfb', '.pfa'],
  33: ['.vf'],
  35: ['.ist'],
  36: ['.ttf', '.ttc', '.TTF', '.TTC', '.dfont'],
  37: ['.t42', '.T42'],
  44: ['.enc'],
  46: ['.sfd'],
  47: ['.otf', '.OTF'],
  49: ['.lig'],
  51: ['.lua', '.luatex', '.luc', '.luctex', '.texlua', '.texluc', '.tlu'],
  52: ['.fea'],
  53: ['.cid', '.cidmap'],
  54: ['.mlbib', '.bib'],
  55: ['.mlbst', '.bst'],
}

const SHARED_LISTS = new Set(['tlpkg.txt', 'vfpkg.txt', 'pdftex.map', 'UnicodeData.txt', 'xetexfontlist.txt'])

export class TexliveMirror {
  constructor({ cacheDir, upstream, tlArchive, offline = false, log = () => {} }) {
    this.store = path.join(cacheDir, 'store')
    this.tlDir = path.join(cacheDir, 'tl2025')
    this.upstream = upstream?.replace(/\/?$/, '/')
    this.tlArchive = tlArchive?.replace(/\/?$/, '/')
    this.offline = offline
    this.log = log
    this.inflight = new Map()
    this.tlIndex = null
    this.tlpkg = new Map()
  }

  /** Returns { status, body?, headers } for a request path below the endpoint. */
  async get(relPath) {
    const segments = pathSegments(relPath)
    // The key names files in the store; it must not leave it.
    if (!segments) return { status: 400, headers: {}, source: 'bad-path' }
    const key = segments.join('/')
    if (!this.inflight.has(key)) {
      this.inflight.set(
        key,
        this.resolve(key).finally(() => this.inflight.delete(key)),
      )
    }
    return this.inflight.get(key)
  }

  storePath(key) {
    return path.join(this.store, ...key.split('/').map(encodeURIComponent))
  }

  async resolve(key) {
    const file = this.storePath(key)
    const stored = await readStored(file)
    if (stored) return { ...stored, source: 'store' }
    if (this.offline) {
      return { status: 404, headers: {}, source: 'offline-miss' }
    }
    const parts = key.split('/')
    const [engine] = parts
    const isPk = parts[1] === 'pk'
    const format = Number(parts[1])
    const name = parts.slice(2).join('/')
    let answer = await this.fromUpstream(key)
    if (!answer) {
      answer = isPk
        ? { status: 301, headers: {} }
        : await this.synthesize(engine, format, name)
    } else if (answer.status === 301 && !isPk && format !== 99 && this.tlArchive) {
      // The endpoint serves files of TeX Live packages as archives and may
      // not answer them by name, which the engines do for font packages
      // (amsfonts, lm, cm-super): TeX Live has them.
      const synthesized = await this.synthesize(engine, format, name)
      if (synthesized.status === 200) answer = synthesized
    }
    if (answer.status === 200 || answer.status === 301) {
      await writeStored(file, answer)
    }
    this.log(`${answer.status} ${key} (${answer.source})`)
    return answer
  }

  async fromUpstream(key) {
    if (!this.upstream) return null
    try {
      const res = await fetch(this.upstream + key, { redirect: 'manual' })
      if (res.status === 301) {
        return { status: 301, headers: {}, source: 'upstream' }
      }
      if (res.status !== 200) return null
      const headers = {}
      for (const name of ['fileid', 'pkid']) {
        const value = res.headers.get(name)
        if (value) headers[name] = value
      }
      return {
        status: 200,
        headers,
        body: Buffer.from(await res.arrayBuffer()),
        source: 'upstream',
      }
    } catch {
      return null
    }
  }

  async synthesize(engine, format, name) {
    // The endpoint xz-compresses these (see ctan_get_file). They describe
    // TeX Live, not an engine; the CDN only has pdfTeX's copies.
    if (engine !== 'pdftex' && SHARED_LISTS.has(name)) {
      const shared = await this.get(`pdftex/${format}/${name}`)
      return { ...shared, source: `pdftex copy (${shared.source})` }
    }
    if (!this.tlArchive) return { status: 502, headers: {}, source: 'none' }
    // The index of fonts by name that XeTeX and LuaTeX read
    // (XeTeXFontMgr_FC.cpp), built from FONTLIST_PACKAGES.
    if (name === 'xetexfontlist.txt') {
      const body = await this.buildFontList()
      return { status: 200, headers: { fileid: name }, body, source: 'tl2025' }
    }
    if (format === 99) {
      if (!name.endsWith('.tar.xz')) {
        return { status: 502, headers: {}, source: 'none' }
      }
      const pkg = name.slice(0, -'.tar.xz'.length)
      const files = (await this.tlpkgFiles(engine)).get(pkg)
      if (!files) return { status: 301, headers: {}, source: 'tl2025' }
      const body = await this.buildFlatArchive(pkg, files)
      if (!body) return { status: 301, headers: {}, source: 'tl2025' }
      return { status: 200, headers: { fileid: name }, body, source: 'tl2025' }
    }
    const index = await this.runfileIndex()
    const candidates = [name, ...(FORMAT_SUFFIXES[format] ?? []).map(s => name + s)]
    for (const candidate of candidates) {
      const hit = index.get(candidate)
      if (!hit) continue
      const dir = await this.extractPackage(hit.pkg)
      const body = await fsp.readFile(path.join(dir, hit.path)).catch(() => null)
      if (!body) continue
      return { status: 200, headers: { fileid: candidate }, body, source: 'tl2025' }
    }
    return { status: 301, headers: {}, source: 'tl2025' }
  }

  /** Package name -> file names, from the endpoint's own tlpkg.txt. */
  async tlpkgFiles(engine) {
    if (this.tlpkg.has(engine)) return this.tlpkg.get(engine)
    const stored = await this.get(`${engine}/99/tlpkg.txt`)
    if (stored.status !== 200) throw new Error('tlpkg.txt is not available')
    const text = (await xzDecompress(stored.body)).toString('utf8')
    const map = new Map()
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const m = /^(.*) (\d+)$/.exec(lines[i])
      if (!m) continue
      const count = Number(m[2])
      map.set(m[1], lines.slice(i + 1, i + 1 + count))
      i += count
    }
    this.tlpkg.set(engine, map)
    return map
  }

  /** Runfile name -> { pkg, path } over all TeX Live 2025 packages. */
  async runfileIndex() {
    if (this.tlIndex) return this.tlIndex
    const dbFile = path.join(this.tlDir, 'texlive.tlpdb')
    if (!fs.existsSync(dbFile)) {
      await fsp.mkdir(this.tlDir, { recursive: true })
      const res = await fetch(this.tlArchive + 'tlpkg/texlive.tlpdb.xz')
      if (!res.ok) throw new Error(`texlive.tlpdb.xz: ${res.status}`)
      const xz = Buffer.from(await res.arrayBuffer())
      await fsp.writeFile(dbFile, await xzDecompress(xz))
    }
    const index = new Map()
    let pkg = null
    let inRun = false
    for (const line of (await fsp.readFile(dbFile, 'utf8')).split('\n')) {
      if (line.startsWith('name ')) {
        pkg = line.slice(5)
        inRun = false
      } else if (line.startsWith('runfiles')) {
        inRun = true
      } else if (inRun && line.startsWith(' ')) {
        if (pkg.includes('.')) continue // binaries per platform
        const rel = line.trim().split(' ')[0].replace(/^RELOC\//, '')
        const base = rel.slice(rel.lastIndexOf('/') + 1)
        if (!index.has(base)) index.set(base, { pkg, path: rel })
      } else if (!line.startsWith(' ')) {
        inRun = false
      }
    }
    this.tlIndex = index
    return index
  }

  /** Downloads and unpacks a TeX Live 2025 package once; returns its folder. */
  async extractPackage(pkg) {
    const dir = path.join(this.tlDir, 'x', pkg)
    if (fs.existsSync(path.join(dir, '.done'))) return dir
    await fsp.mkdir(dir, { recursive: true })
    const archive = path.join(this.tlDir, 'a', `${pkg}.tar.xz`)
    if (!fs.existsSync(archive)) {
      await fsp.mkdir(path.dirname(archive), { recursive: true })
      const res = await fetch(`${this.tlArchive}archive/${pkg}.tar.xz`)
      if (!res.ok) throw new Error(`${pkg}.tar.xz: ${res.status}`)
      await fsp.writeFile(archive, Buffer.from(await res.arrayBuffer()))
    }
    await execFile('tar', ['-xJf', archive, '-C', dir])
    await fsp.writeFile(path.join(dir, '.done'), '')
    return dir
  }

  /** xetexfontlist.txt (xz-compressed, as the endpoint serves it). */
  async buildFontList() {
    const records = []
    for (const pkg of FONTLIST_PACKAGES) {
      const dir = await this.extractPackage(pkg)
      const fonts = (await listFiles(dir)).filter(f => /\.(otf|ttf|ttc)$/i.test(f)).sort()
      for (const rel of fonts) records.push(...fontRecords(await fsp.readFile(path.join(dir, rel)), path.basename(rel)))
    }
    return xzCompress(Buffer.from(formatFontList(records), 'utf8'))
  }

  /** A flat tar.xz of `files` (by name) taken from TeX Live 2025's `pkg`. */
  async buildFlatArchive(pkg, files) {
    let dir
    try {
      dir = await this.extractPackage(pkg)
    } catch {
      return null
    }
    const byName = new Map()
    for (const rel of await listFiles(dir)) {
      const base = path.basename(rel)
      if (!byName.has(base)) byName.set(base, rel)
    }
    const flat = await fsp.mkdtemp(path.join(this.tlDir, 'flat-'))
    const present = []
    for (const name of files) {
      const rel = byName.get(name)
      if (!rel || present.includes(name)) continue
      await fsp.copyFile(path.join(dir, rel), path.join(flat, name))
      present.push(name)
    }
    if (present.length === 0) {
      await fsp.rm(flat, { recursive: true })
      return null
    }
    const tarFile = path.join(flat, '..', `${path.basename(flat)}.tar`)
    // ustar, numeric owner 0, like the endpoint's archives.
    await execFile('tar', [...(await ownerZeroFlags()), '-cf', tarFile, '-C', flat, ...present])
    await execFile('xz', ['-6', '-T1', '-f', tarFile])
    const body = await fsp.readFile(`${tarFile}.xz`)
    await fsp.rm(flat, { recursive: true })
    await fsp.rm(`${tarFile}.xz`)
    return body
  }
}

async function listFiles(dir, prefix = '') {
  const out = []
  for (const entry of await fsp.readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = path.join(prefix, entry.name)
    if (entry.isDirectory()) out.push(...(await listFiles(dir, rel)))
    else if (entry.isFile() && entry.name !== '.done') out.push(rel)
  }
  return out
}

async function xzCompress(buffer) {
  const tmp = path.join(fs.mkdtempSync('/tmp/xz-'), 'f')
  await fsp.writeFile(tmp, buffer)
  await execFile('xz', ['-6', '-T1', tmp])
  const out = await fsp.readFile(`${tmp}.xz`)
  await fsp.rm(path.dirname(tmp), { recursive: true })
  return out
}

async function xzDecompress(buffer) {
  const tmp = path.join(fs.mkdtempSync('/tmp/xz-'), 'f.xz')
  await fsp.writeFile(tmp, buffer)
  await execFile('xz', ['-d', tmp])
  const out = await fsp.readFile(tmp.slice(0, -3))
  await fsp.rm(path.dirname(tmp), { recursive: true })
  return out
}

async function readStored(file) {
  try {
    const meta = JSON.parse(await fsp.readFile(`${file}.meta.json`, 'utf8'))
    const body = meta.status === 200 ? await fsp.readFile(file) : undefined
    return { status: meta.status, headers: meta.headers, body }
  } catch {
    return null
  }
}

async function writeStored(file, answer) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  if (answer.status === 200) await fsp.writeFile(file, answer.body)
  const meta = {
    status: answer.status,
    headers: answer.headers,
    source: answer.source,
    sha256: answer.body ? createHash('sha256').update(answer.body).digest('hex') : null,
  }
  await fsp.writeFile(`${file}.meta.json`, JSON.stringify(meta))
}
