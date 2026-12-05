// Turns benchmark rows into the Markdown report run.mjs prints and
// report.mjs re-renders from a saved JSON file.
import { bootstrapRatioCI, median } from './stats.mjs'

const STEPS = ['cold', 'full', 'edit']
const METRICS = ['loadMs', ...STEPS]

const valueOf = (row, metric) => (metric === 'loadMs' ? row.loadMs : row[metric]?.ms)

export function renderReport({ startedAt, label = '', iterations, browser, variants, docs, results }) {
  const counted = results.filter(r => !r.warmup)
  const ref = variants[0].name
  const lines = []
  lines.push(`# Engine benchmark ${label}`.trim(), '')
  lines.push(
    `${startedAt}, ${iterations} iterations (+1 warm-up)${browser ? `, browser ${browser}` : ''}, variants ${variants.map(v => `${v.name} (${v.flavor})`).join(', ')}`,
    '',
  )
  lines.push(
    'Times are medians in ms, [min–max]. Speedup is median(reference) / median(variant), with a 95% bootstrap interval.',
    '',
  )
  const header = ['Document', 'Step', ...variants.map(v => v.name), ...variants.slice(1).map(v => `speedup ${v.name}`)]
  lines.push(`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`)

  const ratios = new Map() // `${variant}/${metric}` -> [{ doc, ratio, a, b }]
  for (const doc of docs) {
    for (const m of METRICS) {
      const series = variants.map(v =>
        counted.filter(r => r.doc === doc && r.variant === v.name).map(r => valueOf(r, m)).filter(x => x !== undefined),
      )
      if (series.every(s => s.length === 0)) continue
      const cells = series.map(s => (s.length ? `${median(s).toFixed(0)} [${Math.min(...s).toFixed(0)}–${Math.max(...s).toFixed(0)}]` : '-'))
      const speedups = series.slice(1).map((s, i) => {
        if (!s.length || !series[0].length) return '-'
        const ci = bootstrapRatioCI(series[0], s)
        const key = `${variants[i + 1].name}/${m}`
        if (!ratios.has(key)) ratios.set(key, [])
        ratios.get(key).push({ doc, ratio: ci.ratio, a: median(series[0]), b: median(s) })
        const mark = ci.lo > 1 ? ' ▲' : ci.hi < 1 ? ' ▼' : ''
        return `${ci.ratio.toFixed(2)}× (${ci.lo.toFixed(2)}–${ci.hi.toFixed(2)})${mark}`
      })
      lines.push(`| ${doc} | ${m === 'loadMs' ? 'load' : m} | ${cells.join(' | ')} | ${speedups.join(' | ')} |`)
    }
  }
  lines.push('', '▲ faster / ▼ slower: the whole 95% interval is above / below 1.')

  if (variants.length > 1) {
    lines.push('', '## Over all documents', '')
    lines.push(
      'Geometric mean of the per-document speedups, and the sum of the per-document medians (the time to compile each document once).',
      '',
    )
    lines.push('| Variant | Step | Geometric mean speedup | Sum of medians (ref → variant) |', '| --- | --- | --- | --- |')
    for (const v of variants.slice(1)) {
      for (const m of METRICS) {
        const rs = ratios.get(`${v.name}/${m}`)
        if (!rs?.length) continue
        const geo = Math.exp(rs.reduce((s, r) => s + Math.log(r.ratio), 0) / rs.length)
        const sa = rs.reduce((s, r) => s + r.a, 0)
        const sb = rs.reduce((s, r) => s + r.b, 0)
        lines.push(`| ${v.name} | ${m === 'loadMs' ? 'load' : m} | ${geo.toFixed(2)}× | ${(sa / 1000).toFixed(2)} s → ${(sb / 1000).toFixed(2)} s (${(sa / sb).toFixed(2)}×) |`)
      }
    }
  }

  // Output checks against the reference variant.
  const checks = []
  for (const doc of docs) {
    const a = counted.filter(r => r.doc === doc && r.variant === ref)
    for (const v of variants.slice(1)) {
      const b = counted.filter(r => r.doc === doc && r.variant === v.name)
      if (!a.length || !b.length) continue
      for (const step of STEPS) {
        const da = new Set(a.map(r => r[step]?.pdf))
        const db = new Set(b.map(r => r[step]?.pdf))
        const la = new Set(a.map(r => r[step]?.log))
        const lb = new Set(b.map(r => r[step]?.log))
        checks.push({
          doc,
          variant: v.name,
          step,
          sameResult: b.every(r => r[step]?.ok === a[0][step]?.ok && r[step]?.status === a[0][step]?.status),
          refStable: da.size === 1,
          samePdf: da.size === 1 && db.size === 1 && [...da][0] === [...db][0],
          sameLog: la.size === 1 && lb.size === 1 && [...la][0] === [...lb][0],
          pagesA: a[0][step]?.pages,
          pagesB: b[0][step]?.pages,
        })
      }
      checks.push({
        doc,
        variant: v.name,
        step: 'sync',
        sameResult: true,
        refStable: new Set(a.map(r => JSON.stringify(r.sync))).size === 1,
        samePdf: b.every(r => JSON.stringify(r.sync) === JSON.stringify(a[0].sync)),
        sameLog: true,
      })
    }
  }
  if (checks.length) {
    const bad = checks.filter(c => !(c.sameResult && c.samePdf && c.sameLog))
    lines.push('', '## Output checks', '')
    lines.push(
      `${checks.length - bad.length} of ${checks.length} checks match the reference (${ref}): same result and status, same PDF, same error and warning lines, same SyncTeX answers.`,
      '',
    )
    lines.push('| Document | Variant | Step | Same result | Same PDF | Same log lines | Pages |', '| --- | --- | --- | --- | --- | --- | --- |')
    for (const c of checks) {
      const pdf = c.samePdf ? 'yes' : c.refStable ? '**no**' : '**no** (reference varies)'
      lines.push(
        `| ${c.doc} | ${c.variant} | ${c.step} | ${c.sameResult ? 'yes' : '**no**'} | ${pdf} | ${c.sameLog ? 'yes' : '**no**'} | ${c.pagesA ?? ''}${c.pagesB !== undefined ? ` / ${c.pagesB}` : ''} |`,
      )
    }
  }
  const failed = counted.filter(r => r.error || STEPS.some(s => r[s] && !r[s].ok))
  if (failed.length) {
    lines.push('', `Runs without a PDF or with an error: ${failed.map(r => `${r.variant}/${r.doc}#${r.iteration}`).join(', ')}`)
  }
  return { summary: lines.join('\n'), checks }
}
