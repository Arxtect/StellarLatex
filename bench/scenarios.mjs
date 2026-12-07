// Runs compile sequences the corpus doesn't cover on two engine builds and
// compares each compile: result, normalized PDF and the whole log. Each one
// exercises a corner of the format snapshot (texmfmp.c): map commands that
// change pdftex.map's entries before or after its first use, a project that
// brings its own map or dvipdfmx.cfg, a document without fonts, switching
// main files, a format build in the middle of a session.
//
//   node bench/scenarios.mjs --variants round1,optimized [--only name]
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { openBench } from './lib/browser.mjs'
import { normalizePdf } from './lib/pdf.mjs'

const { values: args } = parseArgs({
  options: {
    variants: { type: 'string', default: 'round1,optimized' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
    only: { type: 'string' },
  },
})

const article = body => `\\documentclass{article}
\\begin{document}
${body}
\\end{document}
`
const compile = (label, extra = {}) => ({ kind: 'compile', label, ...extra })
const here = path.dirname(fileURLToPath(import.meta.url))
// A project file: `text`, or the bytes of `file` (relative to bench/).
const fileB64 = f => (f.file ? fs.readFileSync(path.join(here, f.file)) : Buffer.from(f.text)).toString('base64')
const luaArticle = body => article(body).replace('\\documentclass{article}', '\\documentclass{article}\\usepackage{fontspec}')

const scenarios = [
  {
    name: 'mapline-before-fonts',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: `\\pdfmapline{=cmr10 CMR10 <cmss10.pfb}\n${article('Text in cmr10, embedded from cmss10.')}` }],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'mapline-dup-warning',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: `\\pdfmapline{+cmr10 CMR10 <cmr10.pfb}\n${article('A duplicate map line.')}` }],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'mapline-after-use',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: article('Used first.\\par\\pdfmapline{=cmr10 CMR10 <cmss10.pfb}Then replaced.') }],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'mapfile-replaces-default',
    engine: 'pdftex',
    files: [
      { path: 'only.map', text: 'cmr10 CMR10 <cmss10.pfb\ncmbx12 CMBX12 <cmbx12.pfb\n' },
      { path: 'main.tex', text: `\\pdfmapfile{only.map}\n${article('Only one map file.')}` },
    ],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'project-pdftex-map',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: article('Some text.') }],
    steps: [
      compile('without'),
      // flushBuild empties /tmp, so the lookup isn't answered from its cache
      compile('with', { files: [{ path: 'pdftex.map', text: 'cmr10 CMR10 <cmss10.pfb\n' }], flushBuild: true }),
      compile('again'),
    ],
  },
  {
    name: 'no-fonts',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: '\\documentclass{article}\\pagestyle{empty}\\begin{document}\\null\\end{document}\n' }],
    steps: [compile('first'), compile('again', { flushBuild: true })],
  },
  {
    name: 'switch-main',
    engine: 'pdftex',
    files: [
      { path: 'main.tex', text: article('Main \\input{chap/part}') },
      { path: 'chap/part.tex', text: 'Part.' },
      { path: 'sub/other.tex', text: article('Other, in a folder: \\input{../chap/part}') },
    ],
    steps: [compile('main'), compile('other', { mainFile: 'sub/other.tex' }), compile('main again', { mainFile: 'main.tex' })],
  },
  {
    name: 'format-then-compile',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: article('After a format build.') }],
    steps: [compile('before'), { kind: 'format', label: 'format' }, compile('after'), compile('again')],
  },
  {
    name: 'endpoint-reset',
    engine: 'pdftex',
    files: [{ path: 'main.tex', text: article('Endpoint set twice.') }],
    steps: [compile('before'), { kind: 'endpoint', label: 'endpoint' }, compile('after')],
  },
  {
    name: 'file-added-later',
    engine: 'pdftex',
    // v1.0 cached the miss and kept it after later.tex was added (db.cpp);
    // the second compile differs from builds without the fix.
    fixed: 'later.tex is read once it exists',
    files: [{ path: 'main.tex', text: article('Before \\InputIfFileExists{later}{}{(later.tex missing)} after.') }],
    steps: [compile('missing'), compile('added', { files: [{ path: 'later.tex', text: 'LATER-TEXT' }] })],
  },
  {
    name: 'xetex-own-cfg',
    engine: 'xetex',
    files: [
      { path: 'dvipdfmx.cfg', text: 'f kanjix.map\n' },
      { path: 'main.tex', text: article('No pdftex.map: $x^2$') },
    ],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'xetex-mapline-special',
    engine: 'xetex',
    files: [{ path: 'main.tex', text: `\\special{pdf:mapline cmr10 cmss10}\n${article('Math $\\sum x$ and text.')}` }],
    steps: [compile('first'), compile('again')],
  },
  {
    name: 'xetex-cfg-added',
    engine: 'xetex',
    files: [{ path: 'main.tex', text: article('Math $\\sum x$.') }],
    steps: [
      compile('plain'),
      compile('own cfg', { files: [{ path: 'dvipdfmx.cfg', text: 'f kanjix.map\n' }], flushBuild: true }),
    ],
  },
  // LuaTeX's format snapshot (luatex.wasm/src/luatexwasm.c): it holds the
  // command line, so it serves one main file; a different format found
  // later is loaded into its memory.
  {
    name: 'luatex-switch-main',
    engine: 'luatex',
    files: [
      { path: 'main.tex', text: luaArticle('Main \\input{chap/part}') },
      { path: 'chap/part.tex', text: 'Part.' },
      { path: 'sub/other.tex', text: luaArticle('Other, in a folder: \\input{../chap/part}') },
    ],
    steps: [compile('main'), compile('other', { mainFile: 'sub/other.tex' }), compile('main again', { mainFile: 'main.tex' })],
  },
  {
    name: 'luatex-project-format',
    engine: 'luatex',
    files: [{ path: 'main.tex', text: luaArticle('A format in the project replaces the server\'s.') }],
    steps: [
      compile('server format'),
      compile('project format', {
        files: [{ path: 'stellarlatexluatex.fmt', file: '.cache/overrides/v1/luatex/10/stellarlatexluatex.fmt' }],
        flushBuild: true,
      }),
      compile('again'),
    ],
  },
  {
    name: 'luatex-bibtex',
    engine: 'luatex',
    files: [
      { path: 'refs.bib', text: '@book{knuth,author={Donald E. Knuth},title={The {\\TeX}book},year={1984},publisher={Addison-Wesley}}\n' },
      { path: 'main.tex', text: luaArticle('Cited \\cite{knuth}.\\bibliographystyle{plain}\\bibliography{refs}') },
    ],
    steps: [compile('first'), compile('again', { flushBuild: true })],
  },
  {
    name: 'luatex-file-added-later',
    engine: 'luatex',
    files: [{ path: 'main.tex', text: luaArticle('Before \\InputIfFileExists{later}{}{(later.tex missing)} after.') }],
    steps: [compile('missing'), compile('added', { files: [{ path: 'later.tex', text: 'LATER-TEXT' }] })],
  },
  {
    name: 'luatex-endpoint-reset',
    engine: 'luatex',
    files: [{ path: 'main.tex', text: luaArticle('Endpoint set twice.') }],
    steps: [compile('before'), { kind: 'endpoint', label: 'endpoint' }, compile('after')],
  },
]

const variants = args.variants.split(',')
const digest = b64 => {
  const n = normalizePdf(b64)
  return n === null ? null : createHash('sha256').update(n, 'latin1').digest('hex').slice(0, 12)
}
const normalizeLog = log =>
  (log ?? '')
    .replace(/\d{4}[./-]\d{1,2}[./-]\d{1,2}/g, '<date>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '<time>')
    .replace(/\(Arxtect [^)]*\)/g, '(Arxtect <build>)')
    // xdvipdfmx's random /ID changes the PDF's length by a byte now and then
    .replace(/\d+ bytes written/g, 'N bytes written')

const bench = await openBench(args.server)
let failed = 0
for (const sc of scenarios) {
  if (args.only && !args.only.split(',').includes(sc.name)) continue
  const runs = []
  for (const v of variants) {
    const r = await bench.run({
      engineUrl: `/engines/${v}/stellarlatex${sc.engine}.js`,
      endpoint: `${args.server}/texlive/v1/`,
      files: sc.files.map(f => ({ path: f.path, b64: fileB64(f) })),
      mainFile: 'main.tex',
      keepPdf: true,
      steps: sc.steps.map(s => ({
        ...s,
        files: s.files?.map(f => ({ path: f.path, b64: fileB64(f) })),
      })),
    })
    if (r.error) console.error(`${v}/${sc.name}: ${r.error}`)
    runs.push(r.steps)
  }
  sc.steps.forEach((s, i) => {
    if (s.kind === 'endpoint') return
    const [a, b] = runs.map(steps => steps[i])
    const same =
      a && b && a.result === b.result && a.status === b.status &&
      digest(a.pdf) === digest(b.pdf) && normalizeLog(a.log) === normalizeLog(b.log)
    if (!same && !sc.fixed) failed++
    const pdf = a?.pdf ? `pdf ${digest(a.pdf)}` : 'no pdf'
    console.log(`${same ? 'same   ' : 'DIFFERS'} ${sc.name} / ${s.label}: ${a?.result} ${a?.status ?? ''}, ${pdf}${!same && sc.fixed ? ` (expected: ${sc.fixed})` : ''}`)
    if (!same && a && b) {
      const la = normalizeLog(a.log).split('\n')
      const lb = normalizeLog(b.log).split('\n')
      for (let k = 0, shown = 0; k < Math.max(la.length, lb.length) && shown < 6; k++) {
        if (la[k] !== lb[k]) {
          console.log(`    ${k + 1}: ${la[k]}\n    ${k + 1}: ${lb[k]}`)
          shown++
        }
      }
      if (digest(a.pdf) !== digest(b.pdf)) console.log(`    pdf ${digest(a.pdf)} vs ${digest(b.pdf)}`)
    }
  })
}
await bench.close()
process.exit(failed ? 1 : 0)
