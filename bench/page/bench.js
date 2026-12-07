// Runs engine sessions in the browser for bench/run.mjs. Talks to the worker
// with the same messages Hawking's LatexEngine sends (lib/compile/engine).
'use strict'

class EngineWorker {
  constructor(url) {
    this.url = url
    this.waiter = null
    this.progress = 0
  }

  start() {
    const t0 = performance.now()
    this.worker = new Worker(this.url)
    return new Promise((resolve, reject) => {
      this.waiter = {
        match: d => !d.cmd,
        resolve: d =>
          d.result === 'ok'
            ? resolve(performance.now() - t0)
            : reject(new Error('engine failed to start')),
      }
      this.worker.onmessage = e => this.onMessage(e.data)
      this.worker.onerror = e => {
        e.preventDefault()
        const w = this.waiter
        this.waiter = null
        w?.reject?.(new Error(e.message || 'worker error'))
        reject(new Error(e.message || 'worker error'))
      }
    })
  }

  onMessage(data) {
    if (data.cmd === 'engine_compiling_log') {
      this.progress++
      return
    }
    const w = this.waiter
    if (w && w.match(data)) {
      this.waiter = null
      w.resolve(data)
    }
  }

  post(message) {
    this.worker.postMessage(message)
  }

  request(message, match, timeoutMs = 600000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null
        reject(new Error(`timeout on ${message.cmd}`))
      }, timeoutMs)
      this.waiter = {
        match,
        resolve: d => {
          clearTimeout(timer)
          resolve(d)
        },
        reject,
      }
      this.post(message)
    })
  }

  terminate() {
    this.worker?.terminate()
  }
}

function b64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToB64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

function foldersOf(paths) {
  const set = new Set()
  for (const p of paths) {
    const parts = p.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'))
  }
  return [...set].sort((a, b) => a.split('/').length - b.split('/').length)
}

async function stats() {
  return (await fetch('/stats')).json()
}

async function writeProject(engine, files) {
  for (const folder of foldersOf(files.map(f => f.path))) {
    await engine.request({ cmd: 'mkdir', url: folder }, d => d.cmd === 'mkdir')
  }
  for (const f of files) {
    await engine.request(
      { cmd: 'writefile', url: f.path, src: f.data },
      d => d.cmd === 'writefile',
    )
  }
}

/**
 * One worker, several steps. Each compile step mirrors Hawking's compile:
 * flush the work folder, optionally the output folder, write every file,
 * set the main file, compile.
 */
async function runSession(spec) {
  const files = spec.files.map(f => ({
    path: f.path,
    data: f.text !== undefined ? new TextEncoder().encode(f.text) : b64ToBytes(f.b64),
  }))
  const engine = new EngineWorker(spec.engineUrl)
  const out = { steps: [] }
  try {
    await stats()
    out.loadMs = await engine.start()
    out.loadStats = await stats()
    engine.post({ cmd: 'settexliveurl', url: spec.endpoint })
    for (const step of spec.steps) {
      if (step.kind === 'compile') {
        if (step.edit) {
          const f = files.find(f => f.path === step.edit.path)
          const text = new TextDecoder().decode(f.data)
          if (!text.includes(step.edit.from)) throw new Error('edit target missing')
          f.data = new TextEncoder().encode(text.replace(step.edit.from, step.edit.to))
        }
        // Scenario steps may add or replace files and switch the main file.
        for (const f of step.files ?? []) {
          const data = f.text !== undefined ? new TextEncoder().encode(f.text) : b64ToBytes(f.b64)
          const at = files.findIndex(g => g.path === f.path)
          if (at >= 0) files[at] = { path: f.path, data }
          else files.push({ path: f.path, data })
        }
        await stats()
        engine.post({ cmd: 'flushwork' })
        if (step.flushBuild) engine.post({ cmd: 'flushbuild' })
        await writeProject(engine, files)
        engine.post({ cmd: 'setmainfile', url: step.mainFile ?? spec.mainFile })
        engine.progress = 0
        const t0 = performance.now()
        let unchanged = false
        const data = await engine.request({ cmd: 'compilelatex' }, d => {
          if (d.cmd !== 'compile') return false
          if (d.log === 'not compiled') {
            unchanged = true
            return false
          }
          return true
        })
        const ms = performance.now() - t0
        const net = await stats()
        const pdf = data.pdf ? new Uint8Array(data.pdf) : null
        out.steps.push({
          label: step.label,
          kind: 'compile',
          ms,
          result: data.result,
          status: data.status,
          unchanged,
          log: data.log,
          pdf: pdf && spec.keepPdf ? bytesToB64(pdf) : null,
          pdfSize: pdf?.length ?? 0,
          synctexSize: data.synctex ? data.synctex.byteLength : 0,
          progressMessages: engine.progress,
          net: { ...net, files: spec.keepNetFiles ? net.files : undefined },
        })
      } else if (step.kind === 'endpoint') {
        engine.post({ cmd: 'settexliveurl', url: spec.endpoint })
        out.steps.push({ label: step.label, kind: 'endpoint' })
      } else if (step.kind === 'mark') {
        await window.benchHook?.(step.label)
      } else if (step.kind === 'format') {
        engine.post({ cmd: 'flushwork' })
        await writeProject(engine, files)
        await stats()
        const t0 = performance.now()
        const data = await engine.request({ cmd: 'compileformat' }, d => d.cmd === 'compile')
        const net = await stats()
        out.steps.push({
          label: step.label,
          kind: 'format',
          ms: performance.now() - t0,
          result: data.result,
          status: data.status,
          log: data.log,
          fmt: data.pdf ? bytesToB64(new Uint8Array(data.pdf)) : null,
          net: { ...net, files: spec.keepNetFiles ? net.files : undefined },
        })
      } else if (step.kind === 'synctex') {
        const t0 = performance.now()
        const view = await engine.request(
          { cmd: 'synctex_view', pdfPath: step.pdfPath, texPath: step.texPath, line: step.line, column: 0 },
          d => d.cmd === 'synctex_view',
        )
        const edit = await engine.request(
          { cmd: 'synctex_edit', pdfPath: step.pdfPath, page: view.page ?? 1, x: view.x ?? 100, y: view.y ?? 100 },
          d => d.cmd === 'synctex_edit',
        )
        out.steps.push({
          label: step.label,
          kind: 'synctex',
          ms: performance.now() - t0,
          view: view.result === 'ok' ? [view.page, view.x, view.y, view.W, view.H] : null,
          edit: edit.result === 'ok' ? [edit.file, edit.line] : null,
        })
      }
    }
  } catch (error) {
    out.error = String(error && error.stack ? error.stack : error)
  } finally {
    engine.terminate()
  }
  return out
}

window.runSession = runSession
