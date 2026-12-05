// Profiles one compile step of one engine build with Chrome's sampling
// profiler, and prints where the worker spent its time.
//
//   node bench/profile.mjs --variant baseline-prof --doc tikz-pgfplots [--step full]
//
// Build the variant with EXTRA_LDFLAGS=--profiling-funcs so wasm frames keep
// their names. The trace is kept in bench/results/<variant>-<doc>-<step>.trace.json.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { chromium } from 'playwright-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variant: { type: 'string', default: 'baseline-prof' },
    flavor: { type: 'string', default: 'v1' },
    doc: { type: 'string', default: 'tikz-pgfplots' },
    step: { type: 'string', default: 'full' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
    top: { type: 'string', default: '40' },
    grep: { type: 'string' },
    trace: { type: 'string' },
  },
})

const { findChromium } = await import('./lib/browser.mjs')
const browser = await chromium.launch({ executablePath: findChromium() })
const page = await browser.newPage()
await page.goto(`${args.server}/bench.html`)
let tracing = false
await page.exposeFunction('benchHook', async label => {
  if (label === 'start') {
    await browser.startTracing(page, { categories: ['disabled-by-default-v8.cpu_profiler', 'v8', '__metadata'] })
    tracing = true
  }
})

const docDir = path.join(here, 'corpus', args.doc)
const config = JSON.parse(fs.readFileSync(path.join(docDir, 'bench.json'), 'utf8'))
const files = []
;(function walk(rel) {
  for (const e of fs.readdirSync(path.join(docDir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) walk(r)
    else if (e.name !== 'bench.json') files.push({ path: r, b64: fs.readFileSync(path.join(docDir, r)).toString('base64') })
  }
})('')

const all = [
  { kind: 'compile', label: 'cold' },
  { kind: 'compile', label: 'full', flushBuild: true },
  { kind: 'compile', label: 'edit', edit: config.edit },
]
const at = all.findIndex(s => s.label === args.step)
const steps = [...all.slice(0, at), { kind: 'mark', label: 'start' }, all[at]]
const r = await page.evaluate(s => window.runSession(s), {
  engineUrl: `/engines/${args.variant}/stellarlatex${config.engine}.js`,
  endpoint: `${args.server}/texlive/${args.flavor}/`,
  files,
  mainFile: config.main,
  steps,
})
const buffer = tracing ? await browser.stopTracing() : null
await browser.close()
if (r.error) throw new Error(r.error)
const step = r.steps.at(-1)
console.log(`${args.variant} ${args.doc} ${args.step}: ${step.ms.toFixed(0)} ms, ${step.result}`)

const out = path.join(here, 'results', `${args.variant}-${args.doc}-${args.step}.trace.json`)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, buffer)
const events = JSON.parse(buffer.toString()).traceEvents

// Worker threads, by name.
const threadNames = new Map()
for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threadNames.set(`${e.pid}:${e.tid}`, e.args.name)
// A 'Profile' event on the profiled thread names the profile id; its
// chunks are emitted from V8's profiler thread.
const profileThread = new Map()
for (const e of events) if (e.name === 'Profile') profileThread.set(`${e.pid}:${e.id}`, threadNames.get(`${e.pid}:${e.tid}`))
const profiles = new Map()
for (const e of events) {
  if (e.name !== 'ProfileChunk') continue
  const key = `${e.pid}:${e.id}`
  const p = profiles.get(key) ?? { thread: profileThread.get(key), nodes: new Map(), samples: [], deltas: [] }
  const cp = e.args.data.cpuProfile ?? {}
  for (const n of cp.nodes ?? []) p.nodes.set(n.id, n)
  p.samples.push(...(cp.samples ?? []))
  p.deltas.push(...(e.args.data.timeDeltas ?? []))
  profiles.set(key, p)
}
const worker = [...profiles.values()].filter(p => /Worker/.test(p.thread ?? '')).sort((a, b) => b.samples.length - a.samples.length)[0]
if (!worker) throw new Error('no worker profile in the trace')
const self = new Map()
const total = new Map()
let sum = 0
for (let i = 0; i < worker.samples.length; i++) {
  const dt = (worker.deltas[i + 1] ?? 0) / 1000
  sum += dt
  let node = worker.nodes.get(worker.samples[i])
  if (!node) {
    self.set('(unknown node)', (self.get('(unknown node)') ?? 0) + dt)
    continue
  }
  const name = n => n.callFrame.functionName || `(${n.callFrame.url.split('/').pop() || 'anonymous'})`
  self.set(name(node), (self.get(name(node)) ?? 0) + dt)
  const seen = new Set()
  while (node) {
    const n = name(node)
    if (!seen.has(n)) {
      total.set(n, (total.get(n) ?? 0) + dt)
      seen.add(n)
    }
    node = node.parent ? worker.nodes.get(node.parent) : null
  }
}
const top = Number(args.top)
const show = (title, map) => {
  console.log(`\n${title} (of ${sum.toFixed(0)} ms sampled)`)
  for (const [n, ms] of [...map].sort((a, b) => b[1] - a[1]).slice(0, top)) {
    console.log(`${ms.toFixed(1).padStart(9)} ms ${((ms / sum) * 100).toFixed(1).padStart(5)}%  ${n}`)
  }
}
show('Self time', self)
show('Inclusive time', total)
console.log(`\nTrace: ${path.relative(process.cwd(), out)}`)
