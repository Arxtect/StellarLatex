<div align="center">

# StellarLatex

**LaTeX in the browser: pdfTeX, XeTeX and LuaTeX compiled to WebAssembly.**

[![Build](https://github.com/Arxtect/StellarLatex/actions/workflows/build.yml/badge.svg)](https://github.com/Arxtect/StellarLatex/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/Arxtect/StellarLatex)](https://github.com/Arxtect/StellarLatex/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

[Demo](https://arxtect.github.io/StellarLatexLanding/) ·
[Quick start](#quick-start) ·
[API](#api) ·
[Build](#building-from-source) ·
[Benchmarks](bench/RESULTS.md) ·
[中文](README.zh-CN.md)

</div>

StellarLatex runs TeX engines in a Web Worker. Your project files stay in
the browser; the engine downloads the TeX Live files a document needs
(classes, packages, fonts, the format) by name from a TeX Live server and
keeps them for as long as the worker runs. No TeX installation, no server
that sees your documents.

## Features

- **Three engines.** pdfTeX 1.40.28; XeTeX 0.999997 for Unicode text,
  OpenType fonts and CJK; LuaHBTeX 1.24.0 for Lua (experimental).
- **Complete LaTeX runs.** TeX is rerun until cross-references settle;
  BibTeX (also for biblatex) and makeindex run when the document needs
  them; SyncTeX maps between source and PDF in both directions.
- **Fast recompiles.** Every pass resumes from a memory snapshot taken after
  the format is loaded. Changing a line recompiles a one-page pdfLaTeX
  document in about 90 ms and a Chinese XeLaTeX one in about 260 ms
  (Apple M4 Pro, Chromium; [benchmarks](bench/RESULTS.md)).
- **Small.** 2.7 MB (pdfTeX), 4.9 MB (XeTeX) or 4.5 MB (LuaTeX) of
  WebAssembly, plus the TeX Live files a document actually uses.
- **Self-hostable.** Point the engines at your own TeX Live server
  ([protocol](docs/texlive-endpoint.md)).

## Quick start

1. Download `stellarlatex-<version>.zip` from
   [Releases](https://github.com/Arxtect/StellarLatex/releases) and serve its
   files, with [`js/StellarLatexEngine.js`](js/StellarLatexEngine.js) from
   this repository, from your site. Keep each engine's `.js` and `.wasm`
   side by side, and serve over HTTP(S): workers don't load from `file://`.
2. Compile:

```html
<script type="module">
  import { StellarLatexEngine } from './StellarLatexEngine.js'

  const engine = new StellarLatexEngine('xetex.wasm/stellarlatexxetex.js')
  await engine.loadEngine()

  await engine.writeMemFSFile('main.tex', String.raw`
\documentclass{article}
\begin{document}
Hello, \LaTeX!
\end{document}`)
  engine.setEngineMainFile('main.tex')

  const { status, pdf, log } = await engine.compileLaTeX()
  if (status === 0) {
    window.open(URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' })))
  } else {
    console.error(log)
  }
</script>
```

Edit files and call `compileLaTeX()` again: only what changed is redone.

## API

`StellarLatexEngine` ([source](js/StellarLatexEngine.js),
[types](js/StellarLatexEngine.d.ts)) wraps the engine worker. Calls are
queued, so you don't need to wait for one before making the next.

| Method | Description |
| --- | --- |
| `new StellarLatexEngine(workerUrl)` | An engine: `pdftex.wasm/stellarlatexpdftex.js`, `xetex.wasm/stellarlatexxetex.js` or `luatex.wasm/stellarlatexluatex.js`. |
| `loadEngine(): Promise<void>` | Starts the worker. Call once, first. |
| `isReady(): boolean` | Whether the engine is loaded. |
| `writeMemFSFile(path, data): Promise<void>` | Writes a project file; `data` is a string (UTF-8) or `Uint8Array`. Its folder must exist. |
| `makeMemFSFolder(path): Promise<void>` | Creates a folder in the project (one level). |
| `setEngineMainFile(path)` | The file to compile. |
| `compileLaTeX(): Promise<{status, log, pdf, synctex}>` | Compiles; `status` is 0 on success, `pdf`/`synctex` are `Uint8Array`s. |
| `synctexView({texPath, line, column?})` | Source → PDF: `{page, x, y, h, v, W, H}` or `null`. |
| `synctexEdit({page, x, y})` | PDF → source: `{file, line, column}` or `null`. |
| `setTexliveEndpoint(url)` | Uses another [TeX Live server](docs/texlive-endpoint.md). |
| `compileFormat(): Promise<{status, log, format}>` | Builds the engine's LaTeX format from the server's files (for hosting your own server). |
| `flushCache()` | Removes all project files. |
| `flushOutput()` | Drops the previous output; the next compile starts from scratch. |
| `closeWorker()` | Stops the engine. |
| `onProgress = message => {}` | Called with each file the engine downloads. |

To talk to the worker directly, see the [worker protocol](docs/worker-protocol.md).

## Choosing an engine

| Engine | Use it for | Notes |
| --- | --- | --- |
| **XeTeX** | Unicode input, OpenType fonts, Chinese/Japanese/Korean (`ctex`, `xeCJK`) | Recommended default. |
| **pdfTeX** | Classic LaTeX documents with Type 1 fonts | Smallest and fastest. |
| **LuaTeX** | `luacode`, `luaotfload`/`fontspec`, Lua-driven packages | Experimental, see [Status](#status). |

## Building from source

Needs Linux or macOS with CMake ≥ 3.20, Git, curl, Python 3 and a C
compiler for the host (LuaTeX tangles its MetaPost sources with a host
`ctangle`).

```bash
git clone https://github.com/Arxtect/StellarLatex.git && cd StellarLatex

# Emscripten 5.0.1, where the build scripts look for it
git clone https://github.com/emscripten-core/emsdk.git 3rdparty/emsdk
3rdparty/emsdk/emsdk install 5.0.1 && 3rdparty/emsdk/emsdk activate 5.0.1
3rdparty/emsdk/upstream/emscripten/embuilder build zlib libpng icu freetype

tools/fetch-deps.sh                        # third-party and TeX Live sources, pinned
tools/build-deps.sh release build/deps     # the libraries the engines link
for engine in pdftex xetex luatex; do
  tools/build-engine.sh . build/deps build/out $engine
done
```

The engines are in `build/out/stellarlatex<engine>.{js,wasm}`. To rebuild
one engine after a change, run its `build-engine.sh` line again; it builds
incrementally. [CONTRIBUTING.md](CONTRIBUTING.md) covers testing changes.

## Project layout

| Path | Contents |
| --- | --- |
| [`pdftex.wasm/`](pdftex.wasm), [`xetex.wasm/`](xetex.wasm), [`luatex.wasm/`](luatex.wasm) | One engine each: sources, worker glue (`pre.js`, `library.js`), CMake |
| [`common/`](common) | Shared by all engines: compile controller, kpathsea emulation and TeX Live client, BibTeX, makeindex, SyncTeX |
| [`js/`](js) | JavaScript API |
| [`tools/`](tools) | Fetch and build scripts |
| [`3rdparty/`](3rdparty) | CMake wrappers for third-party libraries; prebuilt xdvipdfmx (`libbinary/`) |
| [`bench/`](bench) | Benchmarks and output checks in headless Chromium |
| [`docs/`](docs) | [Architecture](docs/architecture.md), [worker protocol](docs/worker-protocol.md), [TeX Live server](docs/texlive-endpoint.md) |

## Status

pdfTeX and XeTeX are mature. LuaTeX is new and has known gaps:

- Fonts are found by file name (`\setmainfont{lmroman10-regular.otf}`), not
  by family name: luaotfload has no font name database in the worker.
- The TeX Live server must serve a `lualatex` format made by the same
  engine build.
- Lua's `ffi` (it generates machine code at run time) and `socket` (no
  sockets in a worker) are not available; neither is `zip`, nor the
  FontForge `fontloader`.
- MetaPost (`mplib`) has no PNG or SVG output and no `binary`/`interval`
  number systems.
- Recompiles don't use the format snapshot yet, so they are slower than
  with XeTeX.

## Contributing

Issues and pull requests are welcome; please read
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as described
in [SECURITY.md](SECURITY.md). Changes are listed in
[CHANGELOG.md](CHANGELOG.md).

## License

StellarLatex is licensed under the [GNU Affero General Public License
v3.0](LICENSE). The TeX engines and the third-party libraries it builds on
keep their own licenses.
