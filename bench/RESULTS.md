# Results

Apple M4 Pro, macOS, headless Chromium 158, Emscripten 5.0.1. The TeX Live
mirror is local and offline unless stated. Reproduce with `bench/setup.sh`,
then the commands under each table. Raw rows: `bench/results/*.json` (not
committed; regenerate them).

Variants (see `setup.sh`):

| Variant        | Sources                                  | Dependencies                           |
| -------------- | ---------------------------------------- | -------------------------------------- |
| `baseline`     | v1.0                                     | as `CMakeLists.txt` built them (`-O0`) |
| `unxz-once`    | round 1 (decompress once)                | as baseline                            |
| `deps-release` | v1.0                                     | Release                                |
| `round1`       | round 1 (`3238025`)                      | Release                                |
| `optimized`    | this branch (round 1 + round 2)          | Release                                |
| `release-v1.0` | the published v1.0 binary                | (unknown)                              |

# Fonts by name, 2026-12-08: what a first compile downloads

A first compile downloads every TeX Live file the document needs. The
endpoint's `tlpkg.txt` lists the fonts of two packages, amsfonts and
tlgs.windows, so a pdfLaTeX document's first Computer Modern font made the
engine download amsfonts' whole archive, 2 MB of Type 1 fonts, to use a
handful (`cmr10.pfb`, `cmbx12.pfb`, …). The engines now ask for the files of
those packages by name (falling back to the archive if the endpoint answers
301). Other font packages list no fonts in `tlpkg.txt`, so their fonts were
already fetched by name.

`sl-ff677d2-baseline` is the engine Hawking shipped (`fix/luatex-output-subfolders`),
`fonts-by-name` this branch; both load the `sl-ff677d2` formats. The mirror
delays each answer by a fixed latency plus its size over a fixed bandwidth.
`cold` medians of 3 runs (+1 warm-up); all outputs match the baseline's.

| Document          | Requests  | Downloaded        | 30 ms, 20 Mbps        | 40 ms, 6 Mbps           |
| ----------------- | --------- | ----------------- | --------------------- | ----------------------- |
| single-file       | 32 → 40   | 6.63 → 4.84 MB    | 4.39 → 3.91 s (−11%)  | 10.92 → 8.82 s (−19%)   |
| fonts-t1          | 32 → 42   | 7.34 → 5.51 MB    | 4.62 → 4.01 s (−13%)  | 11.79 → 9.60 s (−19%)   |
| fonts-lmodern     | 38        | 5.28 MB           | 3.80 → 3.81 s         | 9.09 → 9.08 s           |
| xetex-fontspec    | 52        | 8.39 MB           | 6.42 → 6.48 s         |                         |
| lualatex-fontspec | 72        | 11.92 MB          | 9.85 → 9.98 s         |                         |

```bash
node bench/server.mjs --latency-ms 30 --bandwidth-mbps 20 &   # or 40 / 6
node bench/run.mjs --variants sl-ff677d2-baseline:sl-ff677d2,fonts-by-name:sl-ff677d2 \
  --docs single-file,fonts-t1,fonts-lmodern,xetex-fontspec,lualatex-fontspec -n 3
```

What is left of a cold compile is mostly the format (3.5 MB for pdfTeX,
5.7 MB for XeTeX and LuaTeX) and requests made one after another: 40 for
single-file, each a round trip. Hawking downloads the format and the files
every document needs while the engine starts.

# Round 2, 2026-12-07: what each pass repeats

## What was slow

After round 1, a recompile spent most of its time in TeX, but a fixed part
of every pass was the same work redone (profiles of `round1`,
`bench/profile.mjs`):

| Cost per pass                                   | single-file edit (186 ms) | chinese-xetex edit (414 ms) |
| ----------------------------------------------- | ------------------------- | --------------------------- |
| pdfTeX parses pdftex.map (5.5 MB, 46k lines)    | 44 ms (24%)               |                             |
| xdvipdfmx parses pdftex.map (once per compile)  |                           | 75 ms (18%)                 |
| inflate + undump the format (14 / 27 MB)        | 28 ms (15%)               | 44 ms (11%)                 |
| kpathsea reloads tlpkg.txt / vfpkg.txt          | ~10 ms                    | ~17 ms                      |
| path lookups of missing files (JS exceptions)   | ~7 ms                     | ~5 ms                       |

Every pass started from the memory image saved when the worker started, so
TeX set up its tables, decompressed and undumped the format and parsed the
font map again for each of the 1–5 passes of every compile. Two more costs
grew with the project rather than per pass:

- Each compile hashes every project file to see what changed, a byte at a
  time through an `ifstream`: ~40 ns/byte, 0.5 s for 12 MB of images.
- Each kpathsea answer kept across passes rewrote all of `/tmp/cache.db`.

## What changed

1. **Format snapshot** (`common/web2c/texmfmp.c`). The first pass saves
   memory right after loading the format (and the font maps, below); later
   passes start from that copy. `main_body` sees TeX's own mark for a
   preloaded format (`ready_already = 314159`), checks that the format it
   would open now is the same file (same lookup, path, size and mtime), reads
   the terminal line again and goes on. Per-pass state that the old fresh
   start reset is reset explicitly: kpathsea's project index and caches
   (`kpse_wasm_new_pass`), the changed-file set. The banner is printed as
   before. A snapshot is not taken by a format build, after bibtex or
   makeindex ran in the same memory, or when the format changes; it is
   dropped when the endpoint changes.
2. **Font maps in the snapshot.** pdfTeX parses pdftex.map before the
   snapshot (`fm_preload_default_map`, `mapfile.c`) but keeps it invisible
   until pdfTeX would read it: at the first font, or the first
   `\pdfmapfile`/`\pdfmapline` with `+ = -`, the file is looked up and opened
   again and `{pdftex.map}` printed in the same place; parsing is skipped only
   if it is the same file. A `\pdfmapfile` without prefix before that drops
   the preloaded entries, as it drops the default map. For XeTeX, the calls
   from the prebuilt `libdvi.a` (xdvipdfmx, no sources here) into its font
   map table are wrapped at link time (`-Wl,--wrap`, `xetex.wasm/dpxpreload.c`):
   the table is loaded before the snapshot, and xdvipdfmx's own load of
   pdftex.map is skipped when it is the first thing it does and the same
   file; anything else first discards the preloaded table. Both give up on
   any warning or subfont entry, so nothing that would be printed is lost.
3. **Smaller restores.** Only memory TeX reads is kept: the free middle of
   `mem`, unused font memory, string pool and string starts are left out
   (TeX writes them before reading them; they held the previous pass's bytes
   before too). Images are stored per 4 KB page: zero pages and pages of one
   repeated 8-byte word (XeTeX's per-character tables span all of Unicode)
   are filled instead of copied. XeTeX's snapshot holds 35 MB for 188 MB of
   memory; the startup image shrinks the same way.
4. **kpathsea** keeps the TeX Live package and virtual font lists across
   passes (loaded once per worker instead of once per pass), and checks for
   files through a direct look at the in-memory file system (`wasmPathKind`,
   `pre.js`) instead of syscalls that throw and catch a JS exception per
   missing path: TeX probes `/output` before every file it reads and for each
   `\pdffilesize`-style test, and a cold compile tests a few thousand paths.
5. **Project hashing** reads 64 KB blocks; the hash values are unchanged.
   `/tmp/cache.db` is appended to; a tombstone line drops a key, so replaying
   the file gives what the rewrite gave.
6. **Fix: a file added after a compile that missed it was never read.** The
   changed-file set compared an iterator with the other map's `end()`, so new
   files were never in it, and a cached miss (`\InputIfFileExists{later}`
   before `later.tex` existed) stood until `/tmp` was emptied. New files now
   bypass cached answers, also when the lookup name lacks the suffix.

## Compile times

`node bench/run.mjs --variants baseline,round1,optimized -n 5`, on the 9
documents of round 1, the `biblatex`, `multi-main`, `image-swap` and
`broken` fixtures, and `large-images` (new: a page with 12 MB of PNGs, made
by `make-images.mjs`). Median ms of 5 counted runs, baseline → optimized
(median / median); (X) = XeTeX. Every row's 95% bootstrap interval is
above 1 except `broken` cold (0.94–1.04). The full table with min–max,
intervals and `round1` is `bench/results/round2-n5.md`.

| Document           | cold                 | full                 | edit                 |
| ------------------ | -------------------- | -------------------- | -------------------- |
| single-file        | 1235 → 611 (2.02×)   | 377 → 184 (2.05×)    | 168 → 90 (1.87×)     |
| multi-chapter      | 1051 → 467 (2.25×)   | 395 → 90 (4.39×)     | 110 → 30 (3.67×)     |
| multi-main         | 493 → 352 (1.40×)    | 210 → 30 (7.00×)     | 88 → 16 (5.50×)      |
| report-index       | 1825 → 799 (2.28×)   | 565 → 356 (1.59×)    | 533 → 361 (1.48×)    |
| paper-bibtex       | 3184 → 1342 (2.37×)  | 844 → 484 (1.74×)    | 253 → 162 (1.56×)    |
| biblatex           | 1524 → 1205 (1.26×)  | 1058 → 789 (1.34×)   | 1026 → 783 (1.31×)   |
| beamer             | 5965 → 1999 (2.98×)  | 1456 → 1190 (1.22×)  | 689 → 597 (1.15×)    |
| tikz-pgfplots      | 8223 → 3905 (2.11×)  | 3634 → 3374 (1.08×)  | 1771 → 1671 (1.06×)  |
| image-swap         | 526 → 408 (1.29×)    | 227 → 47 (4.83×)     | 98 → 23 (4.26×)      |
| large-images       | 978 → 399 (2.45×)    | 693 → 98 (7.07×)     | 528 → 46 (11.48×)    |
| broken             | 282 → 292 (0.97×)    | 125 → 41 (3.05×)     | 51 → 21 (2.43×)      |
| xetex-fontspec (X) | 1590 → 1337 (1.19×)  | 1083 → 832 (1.30×)   | 560 → 421 (1.33×)    |
| chinese-xetex (X)  | 1198 → 963 (1.24×)   | 741 → 509 (1.46×)    | 389 → 258 (1.51×)    |
| xetex-long-cjk (X) | 2534 → 1978 (1.28×)  | 1771 → 1333 (1.33×)  | 644 → 463 (1.39×)    |

Over the 14 documents:

| Variant     | Step | Geometric mean | Sum of medians                  |
| ----------- | ---- | -------------- | ------------------------------- |
| `round1`    | cold | 1.41×          | 30.61 s → 18.37 s (1.67×)       |
| `round1`    | full | 1.00×          | 13.18 s → 12.97 s (1.02×)       |
| `round1`    | edit | 1.01×          | 6.91 s → 6.83 s (1.01×)         |
| `optimized` | cold | **1.69×**      | 30.61 s → 16.06 s (**1.91×**)   |
| `optimized` | full | **2.24×**      | 13.18 s → 9.36 s (**1.41×**)    |
| `optimized` | edit | **2.16×**      | 6.91 s → 4.94 s (**1.40×**)     |

The gain is largest where a pass does little TeX work: short documents,
documents with several passes, and projects with large files (hashing).
Where TeX's own work dominates (`tikz-pgfplots`, `beamer` edit) it is the
few tens of ms per pass that were removed. `load` is unchanged (12–20 ms).

`broken` cold is the one step not faster (253 ms in `round1`, 292 ms now;
the interval against the baseline includes 1). The first compile in a
worker preloads the font map and saves the snapshot once (~40 ms on
pdfTeX); `broken`'s is a single short pass that fails, so nothing in it
uses them. Its next compiles do (`full` 3.05×).

## Output

- `run.mjs` (above): **112 of 112 checks match the baseline** (14
  documents × `round1`, `optimized` × cold, full, edit, SyncTeX), with the
  same checks as round 1.
- `node bench/logdiff.mjs --variants round1,optimized`: the whole log of
  all 42 compiles (14 documents × cold, full, edit) is the same, line by
  line, apart from the build date in the banner and xdvipdfmx's
  `N bytes written` (its random `/ID` is written as hex or as an escaped
  string).
- `node bench/scenarios.mjs --variants round1,optimized`: 29 of 30 compiles
  give the same result, PDF and whole log. The other is the fix above
  (`file-added-later`: `later.tex` is now read).

The PDF normalizer (`lib/pdf.mjs`) left a compressed stream unread when
its data ended in a `\r` byte (it was taken for the line end before
`endstream`), 1 stream in 256 at random, which made one PDF look
different from its own variant's previous run now and then. Fixed; no
check above depended on it.

## Memory

`node bench/memory.mjs --variants baseline,round1,optimized`, after a cold
compile, in MB: wasm heap + memory images kept for restoring + project and
output files + TeX Live packages kept in the worker.

| Document       | baseline                         | optimized                        | difference   |
| -------------- | -------------------------------- | -------------------------------- | ------------ |
| beamer         | 155.1 + 18.1 + 12.3 + 5.9 = 191.4 | 155.2 + 23.7 + 12.3 + 23.9 = 215.1 | +23.6 (12%) |
| paper-bibtex   | 155.1 + 18.1 + 11.4 + 7.2 = 191.8 | 155.2 + 23.7 + 11.4 + 18.8 = 209.1 | +17.4 (9%)  |
| tikz-pgfplots  | 155.1 + 18.1 + 13.3 + 5.1 = 191.6 | 155.2 + 23.7 + 13.3 + 17.3 = 209.6 | +18.0 (9%)  |
| report-index   | 155.1 + 18.1 + 10.8 + 4.0 = 188.0 | 155.2 + 23.7 + 10.8 + 9.5 = 199.2  | +11.2 (6%)  |
| single-file    | 155.1 + 18.1 + 10.4 + 4.0 = 187.6 | 155.2 + 23.7 + 10.4 + 9.5 = 198.7  | +11.2 (6%)  |
| multi-chapter  | 155.1 + 18.1 + 9.5 + 3.8 = 186.6  | 155.2 + 23.7 + 9.5 + 8.5 = 196.9   | +10.3 (6%)  |
| large-images   | 155.1 + 18.1 + 33.3 + 3.8 = 210.3 | 155.2 + 23.8 + 33.3 + 6.6 = 218.9  | +8.6 (4%)   |
| xetex-fontspec | 350.5 + 21.7 + 14.3 + 1.4 = 387.9 | 350.3 + 37.7 + 14.3 + 6.6 = 408.8  | +21.0 (5%)  |
| chinese-xetex  | 420.6 + 21.7 + 31.6 + 1.5 = 475.4 | 420.3 + 37.7 + 31.6 + 7.1 = 496.7  | +21.4 (4%)  |
| xetex-long-cjk | 420.6 + 21.7 + 33.0 + 3.6 = 478.9 | 420.3 + 37.7 + 33.0 + 10.5 = 501.6 | +22.7 (5%)  |

Round 2 adds only to the images column: the format snapshot next to the
startup image, both page-encoded, is +5.6 MB for pdfTeX and +16 MB for
XeTeX. The rest of the difference is round 1's plain `.tar`s (packages
column; `round1` − baseline is +2.8 to +17.9 MB). A plain copy of the
snapshot, the first version, cost +41 MB (pdfTeX) and +188 MB (XeTeX) at
the same speed.

## LuaTeX

`luatex.wasm/` builds LuaHBTeX 1.24.0 from the TeX Live sources of
2025-11-12 (`tools/fetch-luatex.sh`: a sparse clone, ~60 MB, pinned; the
TeX Live the arXtect endpoint snapshots), with what pdfTeX and XeTeX share
here: the controller (passes, BibTeX, makeindex), the kpathsea
emulation (`src/kpse_shim.c` maps LuaTeX's kpathsea calls onto it), and the
worker protocol (`pre.js`). Lua errors unwind with wasm exceptions
(`-fwasm-exceptions -sSUPPORT_LONGJMP=wasm`). `stellarlatexluatex.wasm` was
4.5 MB as first built and is 6.1 MB with `zip`, `fontloader` and the
snapshot (below; pdfTeX 2.7, XeTeX 4.9); the `lualatex` format 5.6 MB.
`make-format.mjs --engine luatex` builds the format, and the
`language.dat.lua` it reads, in 1.2 s.

As first built, `node bench/run.mjs --variants optimized --docs lualatex-basic,lualatex-fontspec,lualatex-luacode -n 5`:

| Document          | What it uses                                          | cold | full | edit | Memory (MB) |
| ----------------- | ----------------------------------------------------- | ---- | ---- | ---- | ----------- |
| lualatex-basic    | article, AMS math, table, hyperref, cross-references  | 1914 | 900  | 438  | 201.3       |
| lualatex-fontspec | fontspec + unicode-math, OpenType fonts by file name  | 2705 | 1838 | 900  | 273.8       |
| lualatex-luacode  | `luacode*` generating a table                         | 1303 | 620  | 299  | 197.2       |

Each document typesets without errors, SyncTeX answers, and every run of a
step gives the same PDF.

### Fonts by name, and the snapshot

Added after the first build:

- **Fonts by name** (`\setmainfont{TeX Gyre Termes}`). luaotfload builds
  its font name database by scanning font directories, which the worker
  doesn't have (files are fetched by name). `lua/fontnames.lua`, embedded
  in the engine and run before any TeX code, answers its name lookups from
  `xetexfontlist.txt`, the endpoint's font list XeTeX already reads
  (the mirror builds one, `lib/fontlist.mjs`), choosing style and optical
  size as luaotfload does; file lookups go straight to kpathsea instead of
  to an empty database that is rebuilt on every pass. That alone made the
  three documents above 1.03–1.05× faster, with the same output.
  `lualatex-fontnames` uses it.
- **`zip` and `fontloader`** are built (zziplib; TeX Live's FontForge
  loader).
- **The format snapshot.** `src/luatexwasm.c` has its own `main_body`:
  the first pass saves memory after the format is loaded, later passes
  resume there. LuaTeX reads the command line, main file included, before
  the format, so `pre.js` restores the snapshot only for the main file it
  was saved with; when the format file changed (a project format), a
  resumed pass loads it again, keeping the Lua state.

`luatex-prev` is this branch before the snapshot (`c512d69`, with fonts by
name, `zip` and `fontloader`), built from a worktree with
`tools/build-engine.sh`. `node bench/run.mjs --variants luatex-prev,optimized --docs lualatex-basic,lualatex-fontspec,lualatex-luacode,lualatex-fontnames -n 5`:

| Document           | Step | luatex-prev | optimized | Speedup |
| ------------------ | ---- | ----------- | --------- | ------- |
| lualatex-basic     | cold | 1831        | 1767      | 1.04×   |
|                    | full | 879         | 702       | 1.25×   |
|                    | edit | 425         | 344       | 1.24×   |
| lualatex-fontspec  | cold | 2687        | 2605      | 1.03×   |
|                    | full | 1814        | 1631      | 1.11×   |
|                    | edit | 899         | 808       | 1.11×   |
| lualatex-luacode   | cold | 1265        | 1203      | 1.05×   |
|                    | full | 608         | 430       | 1.42×   |
|                    | edit | 290         | 210       | 1.38×   |
| lualatex-fontnames | cold | 3152        | 3100      | 1.02×   |
|                    | full | 1185        | 1013      | 1.17×   |
|                    | edit | 580         | 497       | 1.17×   |

Geometric mean: full 1.23×, edit 1.22×. All 16 output checks match;
`logdiff.mjs` finds the same logs, and the 12 LuaTeX scenarios
(`scenarios.mjs`: switching the main file, a project format, BibTeX, a
file added later, an endpoint reset) match a fresh engine. The snapshot's
images take 25.8 MB more (`memory.mjs`, `lualatex-fontnames`: 1.8 →
27.6 MB); the wasm heap's high-water mark varies by tens of MB between
runs, more than the snapshot changes it.

The edit step is still slower than XeTeX's, because each pass still:

- reads pdftex.map (33 ms): pdfTeX parses it before its snapshot, but
  LuaTeX's `mapfile.c` would need patching to do the same;
- runs `require('luaotfload')` (84 ms), mostly executing Lua, which the
  format can't hold.

Limits of this port:

- The endpoint must serve a `lualatex` format made by this build,
  `language.dat.lua`, and, for fonts by name, `xetexfontlist.txt` under
  `luatex/` as under `xetex/`. The arXtect endpoint answered every request with 502
  during this work, so whether it has them is not known; the mirror here
  serves its own (`make-format.mjs`).
- Not built (`src/stubs.c`): Lua `ffi` (it generates machine code at run
  time; an empty table, as luatex-core.lua expects) and `socket` (only
  opened with unrestricted shell escape, never enabled in the worker).
- mplib has no PNG/SVG output and no binary/interval number systems, as
  in TeX Live's own LuaTeX (`luatexdir/lua/mplibstuff.c` stubs them). A
  build with them (GMP, MPFR, MPFI, cairo, pixman; +1.1 MB of wasm) is on
  the branch `feat/luatex-mplib-extras`.

## Tried and dropped, and not done

- A plain copy of memory as the snapshot (+41/+188 MB, above). Page
  encoding instead costs ~20 ms once per worker (`single-file` cold 574 →
  594 ms) and nothing measurable in later compiles.
- Not done: fetching the format xz-compressed would cut a cold compile's
  largest download (xelatex 5.7 → 2.6 MB, pdflatex 3.5 → 2.3 MB); the engine
  links liblzma already, but it is a change on the endpoint too.

# Round 1, 2026-12-05: decompression and build flags

`optimized` in this section is the code now called `round1`.


Profile of a cold compile of `tikz-pgfplots` (`bench/profile.mjs`):

| Build      | Total  | xz decompression (`extractor::tar_xz` / `unxz_file`) | TeX itself |
| ---------- | ------ | ---------------------------------------------------- | ---------- |
| baseline   | 8.85 s | 4.71 s (53%), most of it in `archive_read_data_skip` | ~3.6 s     |
| optimized  | 4.23 s | 0.20 s (5%)                                          | ~3.6 s     |

1. Every file taken from a TeX Live package decompressed the package's
   single-block `.tar.xz` from the start, to skip the entries before it. A
   TikZ document reads ~100 files from `pgf.tar.xz`.
2. liblzma, tinyxml2 and the harfbuzz/pplib wrappers were built with no
   `-O` flag, libarchive as Debug: `CMakeLists.txt` passed no build type.

A recompile with the TeX Live files already in the worker spends ~94% in
TeX's macro interpreter (`getnext`, `expand`, `macrocall`), the same work
native pdfTeX does; JS/wasm boundary crossings are under 1%.

## Compile times

`node bench/run.mjs --variants baseline,unxz-once,deps-release,optimized -n 5`
(final code; 5 counted iterations after a warm-up, variants interleaved in
random order). Median ms [min–max]; speedup = median(baseline) /
median(optimized) with a 95% bootstrap interval; ▲ = whole interval above 1.

| Document       | Step | baseline           | optimized          | speedup                |
| -------------- | ---- | ------------------ | ------------------ | ---------------------- |
| beamer         | cold | 5843 [5819–5943]   | 2240 [2200–2269]   | 2.61× (2.58–2.66) ▲    |
| beamer         | full | 1398 [1393–1486]   | 1429 [1391–1454]   | 0.98× (0.96–1.04)      |
| beamer         | edit | 667 [662–712]      | 666 [662–681]      | 1.00× (0.98–1.07)      |
| paper-bibtex   | cold | 3078 [3074–3212]   | 1582 [1555–1602]   | 1.95× (1.92–2.03) ▲    |
| paper-bibtex   | full | 824 [816–859]      | 821 [816–837]      | 1.00× (0.98–1.05)      |
| paper-bibtex   | edit | 248 [245–260]      | 248 [246–254]      | 1.00× (0.98–1.05)      |
| tikz-pgfplots  | cold | 8047 [8012–8111]   | 3977 [3962–4078]   | 2.02× (1.97–2.05) ▲    |
| tikz-pgfplots  | full | 3521 [3493–3582]   | 3539 [3491–3563]   | 0.99× (0.98–1.02)      |
| tikz-pgfplots  | edit | 1748 [1719–1767]   | 1723 [1717–1747]   | 1.01× (1.00–1.03)      |
| report-index   | cold | 1764 [1758–1782]   | 950 [916–964]      | 1.86× (1.83–1.94) ▲    |
| report-index   | full | 560 [556–566]      | 578 [557–590]      | 0.97× (0.95–1.01)      |
| report-index   | edit | 512 [506–535]      | 519 [505–523]      | 0.99× (0.97–1.03)      |
| single-file    | cold | 1225 [1223–1242]   | 732 [712–749]      | 1.67× (1.64–1.74) ▲    |
| single-file    | full | 376 [375–386]      | 377 [377–395]      | 1.00× (0.95–1.02)      |
| single-file    | edit | 165 [165–169]      | 166 [165–176]      | 1.00× (0.94–1.02)      |
| multi-chapter  | cold | 1034 [1022–1039]   | 669 [664–684]      | 1.55× (1.51–1.56) ▲    |
| multi-chapter  | full | 384 [384–385]      | 384 [383–401]      | 1.00× (0.96–1.00)      |
| multi-chapter  | edit | 106 [106–106]      | 106 [106–110]      | 1.00× (0.96–1.00)      |
| xetex-fontspec | cold | 1534 [1500–1546]   | 1384 [1362–1414]   | 1.11× (1.08–1.13) ▲    |
| xetex-fontspec | full | 1047 [1043–1058]   | 1027 [1027–1048]   | 1.02× (1.00–1.03)      |
| xetex-fontspec | edit | 545 [541–555]      | 531 [529–547]      | 1.03× (1.00–1.05)      |
| chinese-xetex  | cold | 1156 [1147–1197]   | 1023 [1010–1078]   | 1.13× (1.07–1.17) ▲    |
| chinese-xetex  | full | 713 [706–766]      | 716 [708–723]      | 1.00× (0.98–1.07)      |
| chinese-xetex  | edit | 372 [368–403]      | 375 [372–384]      | 0.99× (0.97–1.08)      |
| xetex-long-cjk | cold | 2467 [2412–2479]   | 2023 [2016–2067]   | 1.22× (1.18–1.23) ▲    |
| xetex-long-cjk | full | 1742 [1724–1774]   | 1566 [1551–1635]   | 1.11× (1.07–1.14) ▲    |
| xetex-long-cjk | edit | 624 [615–644]      | 576 [568–586]      | 1.08× (1.06–1.12) ▲    |

Over the nine documents:

| Variant        | Step | Geometric mean | Sum of medians              |
| -------------- | ---- | -------------- | --------------------------- |
| `unxz-once`    | cold | 1.38×          | 26.15 s → 16.84 s (1.55×)   |
| `deps-release` | cold | 1.31×          | 26.15 s → 19.19 s (1.36×)   |
| `optimized`    | cold | **1.62×**      | 26.15 s → 14.58 s (**1.79×**) |
| `optimized`    | full | 1.01×          | 10.56 s → 10.44 s (1.01×)   |
| `optimized`    | edit | 1.01×          | 4.99 s → 4.91 s (1.02×)     |

No step of any document is slower beyond noise. `load` (worker start) is
13–21 ms in every variant.

### With network delay

`node bench/server.mjs --offline --latency-ms 30 --bandwidth-mbps 50`, then
`run.mjs --variants baseline,optimized -n 3`. The same files are fetched
the same number of times, so the time saved is the same; it is a smaller
share of a cold compile:

| Document       | baseline cold | optimized cold | speedup |
| -------------- | ------------- | -------------- | ------- |
| beamer         | 9217          | 5605           | 1.64×   |
| paper-bibtex   | 6851          | 5382           | 1.27×   |
| tikz-pgfplots  | 9948          | 5869           | 1.70×   |
| report-index   | 3914          | 3092           | 1.27×   |
| single-file    | 3367          | 2772           | 1.21×   |
| multi-chapter  | 2650          | 2279           | 1.16×   |
| xetex-fontspec | 4616          | 4369           | 1.06×   |
| chinese-xetex  | 6450          | 6287           | 1.03×   |
| xetex-long-cjk | 8372          | 7949           | 1.05×   |

Geometric mean 1.25×; sum 55.38 s → 43.60 s.

### The published v1.0 binary

In the same kind of run (`-n 7`), the release binary is 0.91–0.98× the
speed of `baseline` (cold 0.96×, full 0.91× geometric mean), so the
baseline built here is not slower than upstream's own build; the speedups
above are, if anything, conservative. The release binary also ends every
compile with `Aborted()` after writing the PDF (status −254), which the
builds here don't.

## Output

`node bench/run.mjs --variants baseline,unxz-once,deps-release,optimized --docs all -n 3`
on the 9 documents above plus Hawking's `broken` (missing files, undefined
references, an error), `biblatex`, `multi-main` and `image-swap` fixtures:

**156 of 156 checks match the baseline** (13 documents × 3 changed variants
× cold, full, edit, SyncTeX). `broken` produces no PDF in every variant, as
in the baseline, with the same errors.

Each check compares, for one document, variant and step, every counted run
with every baseline run: result and status code, the PDF (inflated; dates,
`/ID`, the creator stamp, the build banner and the cross-reference stream's
offsets removed), the log's error and warning lines, and SyncTeX view/edit
answers. Changing one glyph position by one unit makes the PDF check fail.
xdvipdfmx writes its random `/ID` as hex or as an escaped literal string;
until the normalizer handled both, ~1 XeTeX PDF in 60 looked different
from the baseline's own previous run.

## Memory

`node bench/memory.mjs`: wasm heap plus the worker's in-memory files after
a cold compile.

| Document       | baseline (MB) | optimized (MB) | difference      |
| -------------- | ------------- | -------------- | --------------- |
| beamer         | 173.3         | 191.3          | +17.9 (10%)     |
| paper-bibtex   | 173.7         | 185.3          | +11.7 (7%)      |
| tikz-pgfplots  | 173.5         | 185.8          | +12.3 (7%)      |
| report-index   | 170.0         | 175.4          | +5.5 (3%)       |
| single-file    | 169.5         | 175.0          | +5.5 (3%)       |
| multi-chapter  | 168.5         | 173.1          | +4.6 (3%)       |
| xetex-fontspec | 366.2         | 371.0          | +4.8 (1%)       |
| chinese-xetex  | 453.7         | 458.9          | +5.2 (1%)       |
| xetex-long-cjk | 457.2         | 463.7          | +6.5 (1%)       |

The difference is the plain `.tar` of each package that provided more than
one file. Decompressing every package instead (the first version of the
change) cost up to +25 MB (14%) and was ~10% faster on beamer's cold
compile.

## Tried and dropped

- `-flto` for the engine: no measurable change (0.99–1.02×) and the
  `tikz-pgfplots` compile produced no PDF.
- Native wasm exceptions instead of `invoke_*` trampolines: the profile
  puts all JS/wasm crossings under 1%, so not attempted.
- `SearchCache::saveCache` rewrites its whole file on every new entry
  (quadratic), but costs ~7 ms per cold compile. (Round 2 appends
  instead.)
