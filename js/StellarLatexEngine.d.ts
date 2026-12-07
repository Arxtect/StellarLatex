// Types for StellarLatexEngine.js.

export interface CompileResult {
  /** 0 on success; TeX's exit status, -253 (no PDF) or -254 (engine crashed) otherwise. */
  status: number
  /** Terminal output of the last TeX pass. */
  log: string
  pdf: Uint8Array | null
  synctex: Uint8Array | null
}

export interface FormatResult {
  status: number
  log: string
  /** The format file (pdflatex.fmt, xelatex.fmt or lualatex.fmt). */
  format: Uint8Array | null
}

export interface SynctexViewResult {
  page: number
  x: number
  y: number
  h: number
  v: number
  W: number
  H: number
}

export interface SynctexEditResult {
  file: string
  line: number
  column: number
}

export declare class StellarLatexEngine {
  /** @param workerUrl URL of stellarlatex<engine>.js; its .wasm must sit next to it. */
  constructor(workerUrl: string | URL)
  /** Called with each progress line the engine reports (files it downloads). */
  onProgress: ((message: string) => void) | null
  loadEngine(): Promise<void>
  isReady(): boolean
  makeMemFSFolder(path: string): Promise<void>
  writeMemFSFile(path: string, data: string | Uint8Array): Promise<void>
  setEngineMainFile(path: string): void
  setTexliveEndpoint(url: string): void
  compileLaTeX(): Promise<CompileResult>
  compileFormat(): Promise<FormatResult>
  synctexView(query: { texPath: string; line: number; column?: number; pdfPath?: string }): Promise<SynctexViewResult | null>
  synctexEdit(query: { page: number; x: number; y: number; pdfPath?: string }): Promise<SynctexEditResult | null>
  flushCache(): void
  flushOutput(): void
  closeWorker(): void
}
