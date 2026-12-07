# How a compile runs

A map of the code for contributors. Paths are relative to the repository
root.

## Pieces

```
 page ──messages──▶ Web Worker: stellarlatex<engine>.js + .wasm
                     │
                     ├─ pre.js            message handling, memory images, downloads
                     ├─ controller        passes, BibTeX, makeindex      common/web2c/controller
                     ├─ TeX engine        pdfTeX / XeTeX / LuaTeX        <engine>.wasm/
                     ├─ file lookup       kpathsea emulation             common/kpathsea, common/ctan
                     └─ PDF output        pdfTeX/LuaTeX directly; XeTeX through xdvipdfmx
                                          (prebuilt, 3rdparty/libbinary/libs/libdvi.a)
                     │
                     └──sync XHR──▶ TeX Live server (docs/texlive-endpoint.md)
```

`pdftex.wasm/` and `xetex.wasm/` hold the engine's C sources (`tex/`: the
web2c output; `pdftexdir/`, `xetexdir/`: the engine's own library);
`luatex.wasm/` builds LuaTeX from TeX Live's sources. Each also has
`pre.js` (prepended to the Emscripten
output: the [worker protocol](worker-protocol.md)), `library.js` (C → JS
calls) and `CMakeLists.txt`. Code shared by all engines is in `common/`:
the controller, the file lookup, BibTeX, makeindex, the SyncTeX parser.

## A compile

1. **Start.** When the worker starts, `pre.js` saves an image of the wasm
   memory (`initmem`); every TeX pass starts from a saved image rather than
   from whatever the previous pass left behind.
2. **What changed.** `compilelatex` runs the controller
   (`control_routine.cpp`). It hashes the project files and compares with
   the previous compile (`/tmp/hash.db`, `db.cpp`); if nothing changed it
   answers with the previous output.
3. **Passes.** The controller decides how many TeX passes to run (up to 5)
   from what changed and what the last run left (`.aux`, `.bbl`, …), and
   runs BibTeX or makeindex between passes when the document asks for them.
   Its state between passes and compiles lives in `/tmp`.
4. **One pass.** Memory is restored, then TeX runs (`main_body` in
   `tex/<engine>ini.c`). The first pass of a worker saves a second image right
   after the format is loaded and the font map parsed
   (`common/web2c/texmfmp.c`, `fm_preload_default_map` in pdfTeX's
   `mapfile.c`, `xetex.wasm/dpxpreload.c`); later passes resume from it, as
   long as the same format file would be loaded. Images are stored per 4 KB
   page, with zero and repeated-word pages filled instead of copied.
5. **Files.** Every file TeX opens goes through `kpse_find_file`
   (`common/kpathsea/kpfind.cpp`): the project, then answers cached in
   `/tmp/cache.db`, then TeX Live. A TeX Live file listed in `tlpkg.txt`
   comes out of its package's archive (`.tar.xz`, downloaded once,
   decompressed once if the package provides more than one file); any other
   is downloaded by name. Downloads are synchronous XHRs in `pre.js`.
6. **Output.** The PDF and `.synctex.gz` are read from `/output` and sent to
   the page. SyncTeX queries use the engine's SyncTeX parser
   (`common/synctexdir`).

LuaTeX (`luatex.wasm/`) is built from TeX Live's sources with the same
controller and file lookup; `src/kpse_shim.c` maps LuaTeX's kpathsea calls
onto `kpfind.cpp`. `src/luatexwasm.c` has its own copy of `main_body` for
step 4's snapshot, saved after the format is loaded. LuaTeX reads the
command line, main file included, before the format, so the snapshot is
kept for the main file it was saved with. If the format file changed (a
project format, say), a resumed pass loads it again on top of the
snapshot's Lua state. Before any TeX code runs, `lua/fontnames.lua`
(embedded in the engine) answers luaotfload's font name lookups from the
server's `xetexfontlist.txt`, as XeTeX finds fonts by name.

## Measuring

`bench/` runs engine builds side by side in headless Chromium against a
local TeX Live mirror and checks that their output is identical; see
[bench/README.md](../bench/README.md) and the measured numbers in
[bench/RESULTS.md](../bench/RESULTS.md).
