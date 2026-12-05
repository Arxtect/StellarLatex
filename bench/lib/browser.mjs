// Opens the bench page in headless Chromium and runs sessions on it.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

import { chromium } from 'playwright-core'

/** A Chromium Playwright already downloaded, unless CHROMIUM is set. */
export function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright')
  const alt = path.join(os.homedir(), '.cache/ms-playwright')
  for (const dir of [cache, alt]) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir).sort().reverse()) {
      for (const rel of [
        'chrome-headless-shell-mac-arm64/chrome-headless-shell',
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-linux/chrome',
      ]) {
        const file = path.join(dir, entry, rel)
        if (fs.existsSync(file)) return file
      }
    }
  }
  return undefined
}

export async function openBench(baseUrl, { verbose = false } = {}) {
  const browser = await chromium.launch({ executablePath: findChromium() })
  const context = await browser.newContext()
  const page = await context.newPage()
  if (verbose) page.on('console', m => console.log(`[page] ${m.text()}`))
  await page.goto(`${baseUrl}/bench.html`)
  return {
    browser: browser.version(),
    run: spec => page.evaluate(s => window.runSession(s), spec),
    close: () => browser.close(),
  }
}
