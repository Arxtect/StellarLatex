// Compares engine builds on the corpus.
//
//   node bench/run.mjs --variants baseline,optimized [--docs a,b] [-n 7]
//
// Start the server first (node bench/server.mjs --offline). Each variant is a
// folder under build/engines; `name:flavor` picks the mirror flavor, which
// must hold a format file the build can load (default v1; `hawking:rc0` for
// the engine Hawking ships).
//
// Every iteration starts a new worker per variant and document, in a fresh
// random order, and runs Hawking's compile sequence on it:
//
//   load   start the worker until the engine reports it is ready
//   cold   first compile: TeX Live files come from the mirror
//   full   output folder cleared, compile again: TeX Live files are already
//          in the worker, so this is engine time only
//   edit   one source line changed, compile (no output flush), as when typing
//   sync   SyncTeX view and edit, to check the output
//
// The first iteration is a warm-up and isn't counted. Outputs are compared
// with the first variant's: the PDF with its dates, ID and build banner
// removed, the log's error and warning lines, and the SyncTeX answers.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { openBench } from './lib/browser.mjs'
import { normalizePdf } from './lib/pdf.mjs'
import { renderReport } from './lib/report.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variants: { type: 'string', default: 'baseline,optimized' },
    docs: { type: 'string', default: 'all' },
    n: { type: 'string', short: 'n', default: '7' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
    out: { type: 'string' },
    label: { type: 'string', default: '' },
  },
})

const variants = args.variants.split(',').map(v => {
  const [name, flavor = 'v1'] = v.split(':')
  return { name, flavor }
})
const corpusDir = path.join(here, 'corpus')
const allDocs = fs.readdirSync(corpusDir).filter(d => fs.existsSync(path.join(corpusDir, d, 'bench.json')))
const docs = args.docs === 'all' ? allDocs : args.docs.split(',')
const iterations = Number(args.n)

function loadDoc(name) {
  const dir = path.join(corpusDir, name)
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'bench.json'), 'utf8'))
  const files = []
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.name !== 'bench.json') {
        const buf = fs.readFileSync(path.join(dir, r))
        files.push(/\.(tex|bib|sty|cls)$/.test(e.name) ? { path: r, text: buf.toString('utf8') } : { path: r, b64: buf.toString('base64') })
      }
    }
  }
  walk('')
  return { name, config, files }
}

function engineAvailable(variant, engine) {
  return fs.existsSync(path.join(here, '..', 'build/engines', variant.name, `stellarlatex${engine}.js`))
}

function sessionSpec(variant, doc) {
  const { engine, main, edit } = doc.config
  return {
    engineUrl: `/engines/${variant.name}/stellarlatex${engine}.js`,
    endpoint: `${args.server}/texlive/${variant.flavor}/`,
    files: doc.files,
    mainFile: main,
    keepPdf: true,
    steps: [
      { kind: 'compile', label: 'cold' },
      { kind: 'compile', label: 'full', flushBuild: true },
      { kind: 'compile', label: 'edit', edit },
      { kind: 'synctex', label: 'sync', pdfPath: `/output/${main.replace(/\.tex$/, '.pdf')}`, texPath: main, line: 8 },
    ],
  }
}

const pdfDigest = b64 => {
  const n = normalizePdf(b64)
  return n === null ? null : createHash('sha256').update(n, 'latin1').digest('hex').slice(0, 16)
}

/** Error and warning lines of a log, without engine banners and paths that vary. */
function logDigest(log) {
  const lines = (log ?? '')
    .split('\n')
    .filter(l => /^!|Warning|^l\.\d+|Output written|pages?\)/.test(l))
    .map(l => l.replace(/\(\d+ bytes\)/, '(N bytes)'))
  return { lines, digest: createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16) }
}

function pages(log) {
  const m = /Output written on .*\((\d+) pages?/.exec(log ?? '')
  return m ? Number(m[1]) : null
}

const bench = await openBench(args.server)
const results = []
const startedAt = new Date().toISOString()
const pairs = []
for (const doc of docs.map(loadDoc)) {
  for (const v of variants) {
    if (engineAvailable(v, doc.config.engine)) pairs.push({ doc, v })
    else console.warn(`skip ${v.name}/${doc.name}: no ${doc.config.engine} build`)
  }
}

for (let it = 0; it <= iterations; it++) {
  const order = [...pairs].sort(() => Math.random() - 0.5)
  for (const { doc, v } of order) {
    const r = await bench.run(sessionSpec(v, doc))
    if (r.error) console.error(`${v.name}/${doc.name}: ${r.error}`)
    const steps = Object.fromEntries(r.steps.map(s => [s.label, s]))
    const row = {
      iteration: it,
      warmup: it === 0,
      variant: v.name,
      doc: doc.name,
      error: r.error ?? null,
      loadMs: r.loadMs,
    }
    for (const label of ['cold', 'full', 'edit']) {
      const s = steps[label]
      if (!s) continue
      row[label] = {
        ms: s.ms,
        ok: s.result === 'ok' && s.pdfSize > 0,
        status: s.status,
        pages: pages(s.log),
        pdf: pdfDigest(s.pdf),
        log: logDigest(s.log).digest,
        requests: s.net.requests,
        bytes: s.net.bytes,
      }
      if (it === 1) row[label].logLines = logDigest(s.log).lines
    }
    row.sync = steps.sync ? { view: steps.sync.view, edit: steps.sync.edit } : null
    results.push(row)
    process.stdout.write(`${it === 0 ? 'warm-up' : `#${it}`} ${v.name.padEnd(10)} ${doc.name.padEnd(16)} ` +
      `load ${fmt(row.loadMs)} cold ${fmt(row.cold?.ms)} full ${fmt(row.full?.ms)} edit ${fmt(row.edit?.ms)}\n`)
  }
}
await bench.close()

function fmt(ms) {
  return ms === undefined ? '   -  ' : `${ms.toFixed(0).padStart(5)}ms`
}

const { summary, checks } = renderReport({
  startedAt,
  label: args.label,
  iterations,
  browser: bench.browser,
  variants,
  docs,
  results,
})
console.log(`\n${summary}`)

const outFile = args.out ?? path.join(here, 'results', `${startedAt.replace(/[:.]/g, '-')}.json`)
fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify({ startedAt, args, browser: bench.browser, variants, docs, iterations, results, checks }, null, 2))
const mdFile = outFile.replace(/(\.json)?$/, '.md')
fs.writeFileSync(mdFile, summary + '\n')
console.log(`\nWrote ${path.relative(process.cwd(), outFile)} and ${path.relative(process.cwd(), mdFile)}`)
