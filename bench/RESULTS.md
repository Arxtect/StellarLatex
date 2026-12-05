# Results, 2026-12-05

Apple M4 Pro, macOS, headless Chromium 158, Emscripten 5.0.1. The TeX Live
mirror is local and offline unless stated. Reproduce with `bench/setup.sh`,
then the commands under each table. Raw rows: `bench/results/*.json` (not
committed; regenerate them).

Variants (see `setup.sh`):

| Variant        | Sources                           | Dependencies                           |
| -------------- | --------------------------------- | -------------------------------------- |
| `baseline`     | v1.0                              | as `CMakeLists.txt` built them (`-O0`) |
| `unxz-once`    | this branch (decompress once)     | as baseline                            |
| `deps-release` | v1.0                              | Release                                |
| `optimized`    | this branch                       | Release                                |
| `release-v1.0` | the published v1.0 binary         | (unknown)                              |

## What was slow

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
  (quadratic), but costs ~7 ms per cold compile.
