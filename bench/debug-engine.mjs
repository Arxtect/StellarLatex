// Runs one engine session in the browser and prints everything the worker
// says: console output, messages, the log. For bringing up an engine build.
//
//   node bench/debug-engine.mjs --variant optimized --engine luatex \
//     [--doc lualatex-basic | --doc path/to/dir | --format] [--server http://127.0.0.1:8790]
//
// --doc names a corpus document or a directory holding the project files;
// its main file is bench.json's `main` if there is one, else main.tex.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { chromium } from 'playwright-core'

import { findChromium } from './lib/browser.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variant: { type: 'string', default: 'optimized' },
    engine: { type: 'string', default: 'luatex' },
    flavor: { type: 'string', default: 'v1' },
    doc: { type: 'string' },
    format: { type: 'boolean', default: false },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
    out: { type: 'string' },
    // Sample the worker for this many seconds, print where it spent its
    // time and stop (for a compile that hangs).
    sample: { type: 'string', default: '0' },
  },
})

const files = []
let main = 'main.tex'
if (args.doc) {
  const dir = args.doc.includes('/') ? path.resolve(args.doc) : path.join(here, 'corpus', args.doc)
  const config = path.join(dir, 'bench.json')
  if (fs.existsSync(config)) main = JSON.parse(fs.readFileSync(config, 'utf8')).main
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.name !== 'bench.json') files.push({ path: r, b64: fs.readFileSync(path.join(dir, r)).toString('base64') })
    }
  }
  walk('')
}

const browser = await chromium.launch({ executablePath: findChromium() })
const page = await browser.newPage()
page.on('console', m => console.log(`[console] ${m.text()}`))
page.on('pageerror', e => console.log(`[pageerror] ${e.message}`))
await page.goto(`${args.server}/bench.html`)
const sampleSeconds = Number(args.sample)
let sampler = null
if (sampleSeconds > 0) {
  await browser.startTracing(page, { categories: ['disabled-by-default-v8.cpu_profiler', 'v8', '__metadata'] })
  sampler = setTimeout(async () => {
    const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents
    const threads = new Map()
    for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name)
    const owner = new Map()
    for (const e of events) if (e.name === 'Profile') owner.set(`${e.pid}:${e.id}`, threads.get(`${e.pid}:${e.tid}`))
    const profiles = new Map()
    for (const e of events) {
      if (e.name !== 'ProfileChunk') continue
      const key = `${e.pid}:${e.id}`
      const p = profiles.get(key) ?? { thread: owner.get(key), nodes: new Map(), samples: [] }
      for (const n of e.args.data.cpuProfile?.nodes ?? []) p.nodes.set(n.id, n)
      p.samples.push(...(e.args.data.cpuProfile?.samples ?? []))
      profiles.set(key, p)
    }
    const worker = [...profiles.values()].filter(p => /Worker/.test(p.thread ?? '')).sort((a, b) => b.samples.length - a.samples.length)[0]
    const stacks = new Map()
    for (const id of worker?.samples ?? []) {
      const names = []
      for (let n = worker.nodes.get(id); n; n = n.parent ? worker.nodes.get(n.parent) : null) names.push(n.callFrame.functionName || '?')
      const key = names.slice(0, 14).join(' < ')
      stacks.set(key, (stacks.get(key) ?? 0) + 1)
    }
    console.log(`--- worker stacks (${worker?.samples.length ?? 0} samples) ---`)
    for (const [k, v] of [...stacks].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`${v}\t${k}`)
    process.exit(0)
  }, sampleSeconds * 1000)
}
const result = await page.evaluate(
  async ({ url, endpoint, files, main, format }) => {
    const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
    const w = new Worker(url)
    const log = []
    let waiter = null
    w.onmessage = e => {
      const d = e.data
      if (d.cmd === 'engine_compiling_log') return
      log.push(JSON.stringify(d, (k, v) => (v instanceof ArrayBuffer ? `<${v.byteLength} bytes>` : k === 'log' ? undefined : v)))
      if (waiter && waiter.match(d)) {
        const r = waiter.resolve
        waiter = null
        r(d)
      }
    }
    const errors = []
    w.onerror = e => {
      errors.push(e.message)
      if (waiter) waiter.resolve({ error: e.message })
    }
    const req = (msg, match) =>
      new Promise(resolve => {
        waiter = { match, resolve }
        if (msg) w.postMessage(msg)
      })
    await req(null, d => !d.cmd)
    w.postMessage({ cmd: 'settexliveurl', url: endpoint })
    const dirs = new Set()
    for (const f of files) {
      const parts = f.path.split('/').slice(0, -1)
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
    }
    for (const d of [...dirs].sort((a, b) => a.length - b.length)) await req({ cmd: 'mkdir', url: d }, d => d.cmd === 'mkdir')
    for (const f of files) await req({ cmd: 'writefile', url: f.path, src: b64(f.b64) }, d => d.cmd === 'writefile')
    w.postMessage({ cmd: 'setmainfile', url: main })
    const t0 = performance.now()
    const d = await req({ cmd: format ? 'compileformat' : 'compilelatex' }, d => d.cmd === 'compile')
    const ms = performance.now() - t0
    let pdf = null
    if (d.pdf) {
      const bytes = new Uint8Array(d.pdf)
      let s = ''
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
      pdf = btoa(s)
    }
    w.terminate()
    return { ms, status: d.status, result: d.result, log: d.log, error: d.error, errors, messages: log, pdf }
  },
  {
    url: `/engines/${args.variant}/stellarlatex${args.engine}.js`,
    endpoint: `${args.server}/texlive/${args.flavor}/`,
    files,
    main,
    format: args.format,
  },
)
clearTimeout(sampler)
await browser.close()
console.log('--- messages ---')
for (const m of result.messages) console.log(m.slice(0, 300))
console.log('--- log (tail) ---')
console.log((result.log ?? '').split('\n').slice(-60).join('\n'))
console.log(`--- result: ${result.result} status ${result.status} in ${(result.ms / 1000).toFixed(1)} s ${result.error ?? ''} ${result.errors.join(' ')}`)
if (args.out && result.pdf) {
  fs.writeFileSync(args.out, Buffer.from(result.pdf, 'base64'))
  console.log(`wrote ${args.out}`)
}
