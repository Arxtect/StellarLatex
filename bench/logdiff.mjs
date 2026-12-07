// Runs the same session on two engine builds and compares their whole
// compile logs (what the worker returns: the last pass's terminal output),
// line by line, after removing what changes from run to run.
//
//   node bench/logdiff.mjs --variants round1,optimized [--docs a,b]
//
// run.mjs compares only error and warning lines; this shows any change.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { openBench } from './lib/browser.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variants: { type: 'string', default: 'round1,optimized' },
    docs: { type: 'string', default: 'all' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
  },
})
const corpusDir = path.join(here, 'corpus')
const docs =
  args.docs === 'all'
    ? fs.readdirSync(corpusDir).filter(d => fs.existsSync(path.join(corpusDir, d, 'bench.json')))
    : args.docs.split(',')
const variants = args.variants.split(',').map(v => {
  const [name, flavor = 'v1'] = v.split(':')
  return { name, flavor }
})

function loadDoc(name) {
  const dir = path.join(corpusDir, name)
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'bench.json'), 'utf8'))
  const files = []
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.name !== 'bench.json') files.push({ path: r, b64: fs.readFileSync(path.join(dir, r)).toString('base64') })
    }
  }
  walk('')
  return { name, config, files }
}

// Dates, times, elapsed times and the build banner differ between runs.
const normalize = log =>
  (log ?? '')
    .replace(/\d{4}[./-]\d{1,2}[./-]\d{1,2}/g, '<date>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '<time>')
    .replace(/\(Arxtect [^)]*\)/g, '(Arxtect <build>)')
    // xdvipdfmx's random /ID changes the PDF's length by a byte now and then
    .replace(/\d+ bytes written/g, 'N bytes written')
    .split('\n')

const bench = await openBench(args.server)
let differing = 0
for (const doc of docs.map(loadDoc)) {
  const { engine, main, edit } = doc.config
  const logs = []
  for (const v of variants) {
    if (!fs.existsSync(path.join(here, '..', 'build/engines', v.name, `stellarlatex${engine}.js`))) break
    const r = await bench.run({
      engineUrl: `/engines/${v.name}/stellarlatex${engine}.js`,
      endpoint: `${args.server}/texlive/${v.flavor}/`,
      files: doc.files,
      mainFile: main,
      steps: [
        { kind: 'compile', label: 'cold' },
        { kind: 'compile', label: 'full', flushBuild: true },
        { kind: 'compile', label: 'edit', edit },
      ],
    })
    if (r.error) console.error(`${v.name}/${doc.name}: ${r.error}`)
    logs.push(Object.fromEntries(r.steps.map(s => [s.label, normalize(s.log)])))
  }
  if (logs.length < 2) continue
  for (const step of ['cold', 'full', 'edit']) {
    const [a, b] = [logs[0][step] ?? [], logs[1][step] ?? []]
    const changed = []
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) changed.push(i)
    }
    if (changed.length === 0) {
      console.log(`same     ${doc.name} ${step} (${a.length} lines)`)
      continue
    }
    differing++
    console.log(`DIFFERS  ${doc.name} ${step} (${a.length} vs ${b.length} lines)`)
    for (const i of changed.slice(0, 6)) console.log(`  ${i + 1}: ${a[i]}\n  ${i + 1}: ${b[i]}`)
  }
}
await bench.close()
process.exit(differing ? 1 : 0)
