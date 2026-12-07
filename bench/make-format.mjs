// Builds the LaTeX format file for an engine build and installs it as the
// mirror's override for a flavor (see server.mjs).
//
//   node bench/make-format.mjs --variant baseline --engine pdftex --flavor v1
//
// The endpoint's own format only loads in the engine build that made it, and
// the v1.0 sources don't produce that build. The format is made the way
// TeX Live's fmtutil makes pdflatex.fmt / xelatex.fmt: babel's hyphen.cfg,
// a language.dat generated from the hyphenation packages' AddHyphen
// entries, and no local fonttext.cfg. Those three files are written into the
// work folder, where the engine looks before its TeX Live lookup (which
// would otherwise pick Omega's hyphen.cfg and CSLaTeX's fonttext.cfg).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { openBench } from './lib/browser.mjs'
import { TexliveMirror } from './texlive-mirror.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variant: { type: 'string', default: 'baseline' },
    engine: { type: 'string', default: 'pdftex' },
    flavor: { type: 'string', default: 'v1' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
  },
})

const mirror = new TexliveMirror({
  cacheDir: path.join(here, '.cache'),
  tlArchive:
    'https://mirrors.tuna.tsinghua.edu.cn/tex-historic-archive/systems/texlive/2025/tlnet-final/',
})

async function languageDat() {
  await mirror.runfileIndex()
  const db = fs.readFileSync(path.join(here, '.cache/tl2025/texlive.tlpdb'), 'utf8')
  const lines = [
    '% Generated like TeX Live\'s language.dat (tlmgr generate language.dat)',
    'english\t\thyphen.tex\t% do not change!',
    '=usenglish',
    '=USenglish',
    '=american',
    'dumylang\tdumyhyph.tex\t%for testing a new language.',
    'nohyphenation\tzerohyph.tex\t%a language with no patterns at all.',
  ]
  for (const m of db.matchAll(/^execute AddHyphen\s+(.*)$/gm)) {
    const fields = Object.fromEntries(
      m[1].trim().split(/\s+/).map(kv => kv.split('=')).map(([k, ...v]) => [k, v.join('=')]),
    )
    if (fields.databases && !fields.databases.split(',').includes('dat')) continue
    if (!fields.file) continue
    lines.push(`${fields.name} ${fields.file}`)
    for (const syn of (fields.synonyms ?? '').split(',').filter(Boolean)) lines.push(`=${syn}`)
  }
  return lines.join('\n') + '\n'
}

/** `execute AddHyphen` fields of the TeX Live 2025 database, quotes kept together. */
function addHyphenEntries(db) {
  const entries = []
  for (const m of db.matchAll(/^execute AddHyphen\s+(.*)$/gm)) {
    const fields = {}
    for (const kv of m[1].matchAll(/(\w+)=("[^"]*"|\S*)/g)) fields[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1')
    entries.push(fields)
  }
  return entries
}

/** language.dat.lua, as `tlmgr generate language.dat.lua` writes it. LuaTeX
 * formats load hyphenation patterns at run time from what it lists. */
async function languageDatLua() {
  await mirror.runfileIndex()
  const db = fs.readFileSync(path.join(here, '.cache/tl2025/texlive.tlpdb'), 'utf8')
  const base = await mirror.extractPackage('hyphen-base')
  const head = fs.readFileSync(path.join(base, 'tex/generic/config/language.us.lua'), 'utf8')
  const q = s => `'${s}'`
  const out = [head.trimEnd()]
  for (const f of addHyphenEntries(db)) {
    if (f.databases && !f.databases.split(',').includes('lua')) continue
    if (!f.name || !f.file) continue
    const synonyms = (f.synonyms ?? '').split(',').filter(Boolean)
    out.push(`\t['${f.name}'] = {`)
    out.push(`\t\tloader = ${q(f.file)},`)
    if (f.lefthyphenmin) out.push(`\t\tlefthyphenmin = ${f.lefthyphenmin},`)
    if (f.righthyphenmin) out.push(`\t\trighthyphenmin = ${f.righthyphenmin},`)
    out.push(`\t\tsynonyms = { ${synonyms.map(q).join(', ')} },`)
    if (f.file_patterns) out.push(`\t\tpatterns = ${q(f.file_patterns)},`)
    if (f.file_exceptions) out.push(`\t\thyphenation = ${q(f.file_exceptions)},`)
    if (f.luaspecial) out.push(`\t\tspecial = ${q(f.luaspecial)},`)
    out.push('\t},')
  }
  out.push('}')
  return out.join('\n') + '\n'
}

const babel = await mirror.extractPackage('babel')
const files = [
  { path: 'hyphen.cfg', text: fs.readFileSync(path.join(babel, 'tex/generic/babel/hyphen.cfg'), 'utf8') },
  { path: 'language.dat', text: await languageDat() },
  { path: 'fonttext.cfg', text: '\\input{fonttext.ltx}\n' },
]
if (args.engine === 'luatex') files.push({ path: 'language.dat.lua', text: await languageDatLua() })

const bench = await openBench(args.server)
const r = await bench.run({
  engineUrl: `/engines/${args.variant}/stellarlatex${args.engine}.js`,
  endpoint: `${args.server}/texlive/${args.flavor}/`,
  files,
  mainFile: 'main.tex',
  steps: [{ kind: 'format', label: 'format' }],
})
await bench.close()
const step = r.steps[0]
if (r.error || !step || step.result !== 'ok' || !step.fmt) {
  console.error(r.error ?? step?.log?.slice(-4000))
  process.exit(1)
}
const out = path.join(here, '.cache/overrides', args.flavor, args.engine, '10', `stellarlatex${args.engine}.fmt`)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.from(step.fmt, 'base64'))
const tail = step.log.trim().split('\n').slice(-6).join('\n')
console.log(`${tail}\nWrote ${path.relative(process.cwd(), out)} (${fs.statSync(out).size} bytes) in ${(step.ms / 1000).toFixed(1)} s`)
