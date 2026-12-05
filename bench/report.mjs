// Re-renders the report of a saved run, optionally for some variants only.
//
//   node bench/report.mjs bench/results/main.json [--variants baseline,optimized] [--docs a,b]
import fs from 'node:fs'
import { parseArgs } from 'node:util'

import { renderReport } from './lib/report.mjs'

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { variants: { type: 'string' }, docs: { type: 'string' }, label: { type: 'string' } },
})
const run = JSON.parse(fs.readFileSync(positionals[0], 'utf8'))
const pick = args.variants?.split(',')
const variants = pick ? pick.map(name => run.variants.find(v => v.name === name)) : run.variants
const docs = args.docs?.split(',') ?? run.docs ?? [...new Set(run.results.map(r => r.doc))]
const { summary } = renderReport({
  startedAt: run.startedAt,
  label: args.label ?? run.args?.label ?? '',
  iterations: run.iterations ?? Number(run.args?.n),
  browser: run.browser,
  variants,
  docs,
  results: run.results,
})
console.log(summary)
