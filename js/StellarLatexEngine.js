// StellarLatexEngine: a promise-based wrapper around an engine worker
// (stellarlatexpdftex.js, stellarlatexxetex.js or stellarlatexluatex.js).
//
//   import { StellarLatexEngine } from './StellarLatexEngine.js'
//   const engine = new StellarLatexEngine('xetex.wasm/stellarlatexxetex.js')
//   await engine.loadEngine()
//   await engine.writeMemFSFile('main.tex', '\\documentclass{article} ...')
//   engine.setEngineMainFile('main.tex')
//   const { status, pdf, log } = await engine.compileLaTeX()
//
// The worker handles one request at a time; calls made while one is running
// wait their turn.

export class StellarLatexEngine {
  /**
   * @param {string | URL} workerUrl URL of the engine's .js file; its .wasm
   *   must sit next to it.
   */
  constructor(workerUrl) {
    this.workerUrl = workerUrl
    this.worker = null
    this.ready = false
    this.queue = Promise.resolve()
    this.pending = null
    /** Called with each progress line the engine reports (files it loads). */
    this.onProgress = null
  }

  /** Starts the worker. Call once, before anything else. */
  loadEngine() {
    if (this.worker) throw new Error('engine already loaded')
    this.worker = new Worker(this.workerUrl)
    this.worker.onmessage = e => this.#onMessage(e.data)
    this.worker.onerror = e => {
      e.preventDefault()
      const p = this.pending
      this.pending = null
      p?.reject(new Error(e.message || 'engine worker error'))
    }
    return this.#request(null, d => d.cmd === undefined).then(d => {
      if (d.result !== 'ok') throw new Error('engine failed to start')
      this.ready = true
    })
  }

  /** True once loadEngine() has finished and until closeWorker(). */
  isReady() {
    return this.ready
  }

  /** Creates a folder in the project (relative to the project root). */
  async makeMemFSFolder(path) {
    const d = await this.#request({ cmd: 'mkdir', url: path }, d => d.cmd === 'mkdir')
    if (d.result !== 'ok') throw new Error(`cannot create folder ${path}`)
  }

  /**
   * Writes a project file (relative to the project root); its folder must
   * exist. Text is written as UTF-8.
   * @param {string} path
   * @param {string | Uint8Array} data
   */
  async writeMemFSFile(path, data) {
    const d = await this.#request({ cmd: 'writefile', url: path, src: data }, d => d.cmd === 'writefile')
    if (d.result !== 'ok') throw new Error(`cannot write ${path}`)
  }

  /** The file to compile, relative to the project root. */
  setEngineMainFile(path) {
    this.#post({ cmd: 'setmainfile', url: path })
  }

  /**
   * Where TeX Live files come from. Engines ask for
   * `<url><engine>/<kpathsea format>/<name>`; see docs/texlive-endpoint.md.
   */
  setTexliveEndpoint(url) {
    this.#post({ cmd: 'settexliveurl', url })
  }

  /**
   * Compiles the main file, running TeX, BibTeX/Biber and makeindex as often
   * as the document needs.
   * @returns {Promise<{status: number, log: string, pdf: Uint8Array | null, synctex: Uint8Array | null}>}
   *   status 0 on success; on failure the PDF is whatever TeX wrote, if any.
   */
  async compileLaTeX() {
    // When nothing changed the worker first answers 'not compiled' and then
    // sends the previous output; wait for the output.
    const d = await this.#request({ cmd: 'compilelatex' }, d => d.cmd === 'compile' && d.log !== 'not compiled')
    return {
      status: d.status,
      log: d.log ?? '',
      pdf: d.pdf ? new Uint8Array(d.pdf) : null,
      synctex: d.synctex ? new Uint8Array(d.synctex) : null,
    }
  }

  /**
   * Builds the engine's LaTeX format from the endpoint's TeX Live files (for
   * hosting your own endpoint).
   * @returns {Promise<{status: number, log: string, format: Uint8Array | null}>}
   */
  async compileFormat() {
    const d = await this.#request({ cmd: 'compileformat' }, d => d.cmd === 'compile')
    return { status: d.status, log: d.log ?? '', format: d.pdf ? new Uint8Array(d.pdf) : null }
  }

  /**
   * Source → PDF position (SyncTeX) in the last compile's output.
   * @returns {Promise<{page: number, x: number, y: number, h: number, v: number, W: number, H: number} | null>}
   */
  async synctexView({ texPath, line, column = 0, pdfPath = this.#outputPdf() }) {
    const d = await this.#request(
      { cmd: 'synctex_view', pdfPath, texPath, line, column },
      d => d.cmd === 'synctex_view',
    )
    if (d.result !== 'ok') return null
    const { page, x, y, h, v, W, H } = d
    return { page, x, y, h, v, W, H }
  }

  /**
   * PDF position → source (SyncTeX), in PDF points from the page's top left.
   * @returns {Promise<{file: string, line: number, column: number} | null>}
   */
  async synctexEdit({ page, x, y, pdfPath = this.#outputPdf() }) {
    const d = await this.#request({ cmd: 'synctex_edit', pdfPath, page, x, y }, d => d.cmd === 'synctex_edit')
    if (d.result !== 'ok') return null
    return { file: d.file, line: d.line, column: d.column }
  }

  /** Removes every project file. */
  flushCache() {
    this.#post({ cmd: 'flushwork' })
  }

  /** Removes the previous output, so the next compile starts from scratch. */
  flushOutput() {
    this.#post({ cmd: 'flushbuild' })
  }

  /** Stops the worker; the engine can't be used afterwards. */
  closeWorker() {
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    const p = this.pending
    this.pending = null
    p?.reject(new Error('engine closed'))
  }

  #mainFile = 'main.tex'

  #outputPdf() {
    const base = this.#mainFile.split('/').pop().replace(/\.[^.]*$/, '')
    return `/output/${base}.pdf`
  }

  #post(msg) {
    if (!this.worker) throw new Error('engine not loaded')
    if (msg.cmd === 'setmainfile') this.#mainFile = msg.url
    // Keep order with requests still waiting in the queue.
    this.queue = this.queue.then(() => this.worker?.postMessage(msg))
  }

  #request(msg, match) {
    if (!this.worker) return Promise.reject(new Error('engine not loaded'))
    const run = () =>
      new Promise((resolve, reject) => {
        this.pending = { match, resolve, reject }
        if (msg) this.worker.postMessage(msg)
      })
    const result = this.queue.then(run)
    this.queue = result.catch(() => {})
    return result
  }

  #onMessage(d) {
    if (d.cmd === 'engine_compiling_log') {
      this.onProgress?.(d.message)
      return
    }
    const p = this.pending
    if (p && p.match(d)) {
      this.pending = null
      p.resolve(d)
    }
  }
}
