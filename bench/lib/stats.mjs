export function median(xs) {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * median(a) / median(b), with a 95% percentile bootstrap interval
 * (resampling each series independently). Seeded, so a report is stable.
 */
export function bootstrapRatioCI(a, b, rounds = 4000) {
  let seed = 0x9e3779b9
  const rand = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 0x100000000
  }
  const resample = xs => xs.map(() => xs[Math.floor(rand() * xs.length)])
  const ratios = []
  for (let i = 0; i < rounds; i++) ratios.push(median(resample(a)) / median(resample(b)))
  ratios.sort((x, y) => x - y)
  return {
    ratio: median(a) / median(b),
    lo: ratios[Math.floor(rounds * 0.025)],
    hi: ratios[Math.floor(rounds * 0.975)],
  }
}
