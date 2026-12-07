// What a worker holds after a cold compile of each document: its wasm heap,
// the bytes in its in-memory file system (TeX Live files, packages, output),
// and the memory images it restores between passes (the startup image and,
// in builds that have it, the format snapshot), for the reference build and
// a changed one.
//
//   node bench/memory.mjs [--variants baseline,optimized]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { chromium } from 'playwright-core'

import { findChromium } from './lib/browser.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: args } = parseArgs({
  options: {
    variants: { type: 'string', default: 'baseline,optimized' },
    docs: { type: 'string', default: 'all' },
    server: { type: 'string', default: 'http://127.0.0.1:8790' },
  },
})
const variants = args.variants.split(',')
const corpus = path.join(here, 'corpus')
const allDocs = fs.readdirSync(corpus).filter(d => fs.existsSync(path.join(corpus, d, 'bench.json')))
const docs = args.docs === 'all' ? allDocs : args.docs.split(',')

const browser = await chromium.launch({ executablePath: findChromium() })
const page = await browser.newPage()
await page.goto(`${args.server}/bench.html`)
let sample = null
await page.exposeFunction('benchHook', async () => {
  // The engine's globals: a classic worker's top-level vars.
  sample = await page.workers().at(-1).evaluate(() => {
    const sizes = { tex: 0, pkg: 0, other: 0 }
    const walk = dir => {
      for (const name of FS.readdir(dir)) {
        if (name === '.' || name === '..') continue
        const p = `${dir}/${name}`
        const st = FS.stat(p)
        if (FS.isDir(st.mode)) walk(p)
        else if (p.startsWith('/tex/pkg/')) sizes.pkg += st.size
        else if (p.startsWith('/tex/')) sizes.tex += st.size
        else sizes.other += st.size
      }
    }
    for (const d of ['/tex', '/work', '/output', '/tmp']) walk(d)
    const image = m => (m ? (m.bytes ?? m.byteLength ?? 0) : 0)
    const images = image(self.initmem) + image(self.fmtsnap)
    return { wasm: wasmMemory.buffer.byteLength, images, ...sizes }
  })
})

const mb = n => (n / 1e6).toFixed(1)
const rows = []
for (const doc of docs) {
  const config = JSON.parse(fs.readFileSync(path.join(corpus, doc, 'bench.json'), 'utf8'))
  const files = fs
    .readdirSync(path.join(corpus, doc), { recursive: true })
    .filter(f => f !== 'bench.json' && fs.statSync(path.join(corpus, doc, f)).isFile())
    .map(f => ({ path: f, b64: fs.readFileSync(path.join(corpus, doc, f)).toString('base64') }))
  const byVariant = {}
  for (const variant of variants) {
    sample = null
    const r = await page.evaluate(s => window.runSession(s), {
      engineUrl: `/engines/${variant}/stellarlatex${config.engine}.js`,
      endpoint: `${args.server}/texlive/v1/`,
      files,
      mainFile: config.main,
      steps: [
        { kind: 'compile', label: 'cold' },
        { kind: 'mark', label: 'measure' },
      ],
    })
    if (r.error || !sample) throw new Error(`${variant}/${doc}: ${r.error}`)
    byVariant[variant] = sample
  }
  rows.push({ doc, byVariant })
}
await browser.close()

const [ref, ...rest] = variants
const total = s => s.wasm + s.images + s.tex + s.pkg + s.other
console.log(`| Document | ${variants.map(v => `${v}: wasm + images + files + packages (MB)`).join(' | ')} | ${rest.map(v => `${v} − ${ref}`).join(' | ')} |`)
console.log(`| --- | ${variants.map(() => '---').join(' | ')} | ${rest.map(() => '---').join(' | ')} |`)
for (const { doc, byVariant } of rows) {
  const cells = variants.map(v => {
    const s = byVariant[v]
    return `${mb(s.wasm)} + ${mb(s.images)} + ${mb(s.tex + s.other)} + ${mb(s.pkg)} = ${mb(total(s))}`
  })
  const deltas = rest.map(v => {
    const d = total(byVariant[v]) - total(byVariant[ref])
    return `${d >= 0 ? '+' : ''}${mb(d)} (${((d / total(byVariant[ref])) * 100).toFixed(0)}%)`
  })
  console.log(`| ${doc} | ${cells.join(' | ')} | ${deltas.join(' | ')} |`)
}
