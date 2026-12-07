<div align="center">

# StellarLatex

**在浏览器里编译 LaTeX：pdfTeX、XeTeX 与 LuaTeX 的 WebAssembly 版本。**

[![Build](https://github.com/Arxtect/StellarLatex/actions/workflows/build.yml/badge.svg)](https://github.com/Arxtect/StellarLatex/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/Arxtect/StellarLatex)](https://github.com/Arxtect/StellarLatex/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

[在线演示](https://arxtect.github.io/StellarLatexLanding/) ·
[快速上手](#快速上手) ·
[API](#api) ·
[从源码编译](#从源码编译) ·
[性能测试](bench/RESULTS.md) ·
[English](README.md)

</div>

StellarLatex 在 Web Worker 中运行 TeX 引擎。你的项目文件始终留在浏览器里；
引擎只按文件名从 TeX Live 服务器下载文档用到的文件（文档类、宏包、字体、格式文件），
并在 Worker 存续期间缓存。无需安装 TeX，也没有任何服务器能看到你的文档内容。

## 特性

- **三种引擎**：pdfTeX 1.40.28；XeTeX 0.999997，支持 Unicode、OpenType 字体与中日韩文字；
  LuaHBTeX 1.24.0，支持 Lua（实验性）。
- **完整的 LaTeX 编译流程**：自动多次运行 TeX 直到交叉引用稳定；按需运行 BibTeX（也用于 biblatex）
  和 makeindex；SyncTeX 支持源码与 PDF 双向定位。
- **重新编译快**：每一遍运行都从载入格式之后的内存快照继续。修改一行后，单页 pdfLaTeX 文档约
  90 ms、中文 XeLaTeX 文档约 260 ms 完成重新编译（Apple M4 Pro、Chromium；见[性能测试](bench/RESULTS.md)）。
- **体积小**：pdfTeX 2.7 MB、XeTeX 4.9 MB、LuaTeX 4.5 MB 的 WebAssembly，加上文档实际用到的 TeX Live 文件。
- **可自建服务**：引擎可以指向你自己的 TeX Live 服务器（[协议说明](docs/texlive-endpoint.md)）。

## 快速上手

1. 从 [Releases](https://github.com/Arxtect/StellarLatex/releases) 下载 `stellarlatex-<版本>.zip`，
   连同本仓库的 [`js/StellarLatexEngine.js`](js/StellarLatexEngine.js) 一起部署到你的网站。
   每个引擎的 `.js` 与 `.wasm` 需放在同一目录；页面须通过 HTTP(S) 访问（Worker 无法从 `file://` 加载）。
2. 编译：

```html
<script type="module">
  import { StellarLatexEngine } from './StellarLatexEngine.js'

  const engine = new StellarLatexEngine('xetex.wasm/stellarlatexxetex.js')
  await engine.loadEngine()

  await engine.writeMemFSFile('main.tex', String.raw`
\documentclass{ctexart}
\begin{document}
你好，\LaTeX！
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

修改文件后再次调用 `compileLaTeX()` 即可，只会重做有变化的部分。

## API

`StellarLatexEngine`（[源码](js/StellarLatexEngine.js)、[类型声明](js/StellarLatexEngine.d.ts)）
封装了引擎 Worker。调用会自动排队，无需等上一个调用完成再发起下一个。

| 方法 | 说明 |
| --- | --- |
| `new StellarLatexEngine(workerUrl)` | 创建引擎：`pdftex.wasm/stellarlatexpdftex.js`、`xetex.wasm/stellarlatexxetex.js` 或 `luatex.wasm/stellarlatexluatex.js`。 |
| `loadEngine(): Promise<void>` | 启动 Worker，须最先调用且只调用一次。 |
| `isReady(): boolean` | 引擎是否已加载。 |
| `writeMemFSFile(path, data): Promise<void>` | 写入项目文件；`data` 为字符串（UTF-8）或 `Uint8Array`，所在目录须已存在。 |
| `makeMemFSFolder(path): Promise<void>` | 在项目中创建目录（一次一级）。 |
| `setEngineMainFile(path)` | 设置要编译的主文件。 |
| `compileLaTeX(): Promise<{status, log, pdf, synctex}>` | 编译；成功时 `status` 为 0，`pdf`/`synctex` 为 `Uint8Array`。 |
| `synctexView({texPath, line, column?})` | 源码 → PDF：返回 `{page, x, y, h, v, W, H}` 或 `null`。 |
| `synctexEdit({page, x, y})` | PDF → 源码：返回 `{file, line, column}` 或 `null`。 |
| `setTexliveEndpoint(url)` | 改用其他 [TeX Live 服务器](docs/texlive-endpoint.md)。 |
| `compileFormat(): Promise<{status, log, format}>` | 用服务器上的文件生成引擎的 LaTeX 格式文件（自建服务器时使用）。 |
| `flushCache()` | 删除所有项目文件。 |
| `flushOutput()` | 丢弃上次的输出，下次编译从头开始。 |
| `closeWorker()` | 关闭引擎。 |
| `onProgress = message => {}` | 引擎每下载一个文件时回调。 |

如需直接与 Worker 通信，请参阅 [Worker 消息协议](docs/worker-protocol.md)。

## 如何选择引擎

| 引擎 | 适用场景 | 说明 |
| --- | --- | --- |
| **XeTeX** | Unicode 输入、OpenType 字体、中日韩文字（`ctex`、`xeCJK`） | 推荐默认使用。 |
| **pdfTeX** | 使用 Type 1 字体的传统 LaTeX 文档 | 体积最小、速度最快。 |
| **LuaTeX** | `luacode`、`luaotfload`/`fontspec`、依赖 Lua 的宏包 | 实验性，见[当前状态](#当前状态)。 |

## 从源码编译

需要 Linux 或 macOS，并安装 CMake ≥ 3.20、Git、curl、Python 3 以及本机 C 编译器
（LuaTeX 需在本机编译 `ctangle` 来生成 MetaPost 源码）。

```bash
git clone https://github.com/Arxtect/StellarLatex.git && cd StellarLatex

# Emscripten 5.0.1，放在编译脚本查找的位置
git clone https://github.com/emscripten-core/emsdk.git 3rdparty/emsdk
3rdparty/emsdk/emsdk install 5.0.1 && 3rdparty/emsdk/emsdk activate 5.0.1
3rdparty/emsdk/upstream/emscripten/embuilder build zlib libpng icu freetype

tools/fetch-deps.sh                        # 第三方库与 TeX Live 源码（固定版本）
tools/build-deps.sh release build/deps     # 编译引擎依赖的库
for engine in pdftex xetex luatex; do
  tools/build-engine.sh . build/deps build/out $engine
done
```

产物位于 `build/out/stellarlatex<engine>.{js,wasm}`。修改代码后重新运行对应引擎的
`build-engine.sh` 即可增量编译。如何测试改动见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| [`pdftex.wasm/`](pdftex.wasm)、[`xetex.wasm/`](xetex.wasm)、[`luatex.wasm/`](luatex.wasm) | 各引擎的源码、Worker 胶水代码（`pre.js`、`library.js`）与 CMake |
| [`common/`](common) | 各引擎共用：编译控制器、kpathsea 模拟与 TeX Live 客户端、BibTeX、makeindex、SyncTeX |
| [`js/`](js) | JavaScript API |
| [`tools/`](tools) | 下载与编译脚本 |
| [`3rdparty/`](3rdparty) | 第三方库的 CMake 封装；预编译的 xdvipdfmx（`libbinary/`） |
| [`bench/`](bench) | 在无头 Chromium 中运行的性能测试与输出一致性检查 |
| [`docs/`](docs) | [架构](docs/architecture.md)、[Worker 协议](docs/worker-protocol.md)、[TeX Live 服务器](docs/texlive-endpoint.md) |

## 当前状态

pdfTeX 与 XeTeX 已经成熟。LuaTeX 刚刚加入，目前有以下已知限制：

- 字体只能按文件名指定（如 `\setmainfont{lmroman10-regular.otf}`），不能按字体族名查找：
  Worker 中没有 luaotfload 的字体名数据库。
- TeX Live 服务器需提供由同一引擎构建生成的 `lualatex` 格式文件。
- Lua 的 `ffi`（运行时生成机器码）和 `socket`（Worker 中没有套接字）不可用；`zip` 库与
  FontForge `fontloader` 也暂不可用。
- MetaPost（`mplib`）暂不支持 PNG/SVG 输出，也不支持 `binary`/`interval` 数值系统。
- 重新编译尚未使用格式快照，因此比 XeTeX 慢。

## 参与贡献

欢迎提交 Issue 和 Pull Request，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与
[行为准则](CODE_OF_CONDUCT.md)。安全问题请按 [SECURITY.md](SECURITY.md) 报告。
更新记录见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

StellarLatex 以 [GNU Affero General Public License v3.0](LICENSE) 授权。
其中的 TeX 引擎与第三方库沿用各自的许可证。
