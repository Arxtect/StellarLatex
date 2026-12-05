# Engine benchmark

Compares engine builds on the same documents, in the same browser, against
the same TeX Live files, and checks that they produce the same output.

## Quick start

```bash
bench/setup.sh                         # build the variants, fill the mirror
node bench/server.mjs --offline &      # page, engines, TeX Live mirror
node bench/run.mjs --variants baseline,optimized -n 7
```

`run.mjs` prints a Markdown table and writes `bench/results/<time>.{json,md}`.

## What a run does

For every iteration, variant and document, in a new random order each
iteration, a new worker runs the messages Hawking's `LatexEngine` sends:

| Step   | What it measures                                                                       |
| ------ | -------------------------------------------------------------------------------------- |
| `load` | Worker start until the engine reports ready                                            |
| `cold` | First compile: every TeX Live file comes from the mirror, as after opening the editor   |
| `full` | Output folder cleared, compile again: TeX Live files already in the worker            |
| `edit` | One source line changed, compile without clearing the output, as when typing           |
| `sync` | SyncTeX view and edit (checked, not timed)                                             |

The first iteration warms up and isn't counted. The table shows the median,
min and max of each step, and the speedup of each variant over the first one
(median / median) with a 95% bootstrap interval.

Each variant's outputs are compared with the first variant's, for every step:
whether it produced a PDF, the PDF itself (inflated, with creation dates,
`/ID`, the creator stamp and pdfTeX's build banner removed; nothing else), the
log's error and warning lines, and the SyncTeX answers. A change that alters
typesetting shows up as "Same PDF: no".

## The TeX Live mirror

The engines fetch TeX Live from an HTTP endpoint at compile time.
`texlive-mirror.mjs` stands in for it and keeps every answer in
`bench/.cache/store`, so all variants see the same bytes and, with
`--offline`, no run touches the network. A file it doesn't have yet comes
from the arXtect endpoint when that answers, otherwise it is rebuilt from
TeX Live 2025: package archives are flattened to the files the endpoint's
`tlpkg.txt` lists, like the endpoint's own archives.

`--latency-ms` and `--bandwidth-mbps` delay each answer, to model a remote
endpoint with fixed numbers.

## Format files

A format file only loads in the engine build that made it, and the v1.0
sources can't load the endpoint's (`made by different executable version`).
`make-format.mjs` builds `pdflatex`/`xelatex` formats with the baseline
engine, as TeX Live's fmtutil would (babel's `hyphen.cfg`, a `language.dat`
generated from the hyphenation packages), and the server serves them for
the `v1` flavor. All v1.0-based variants share them; the TeX part of the
engine is unchanged, so they load in each.

## Limits

- The variants are built from this repository's v1.0 sources. The engines
  Hawking ships (2026rc0, with LuaTeX) were built from later sources that
  aren't public, so they can't be rebuilt here.
- XeTeX finds fonts by file name only: the endpoint's `xetexfontlist.txt`
  can't be reproduced, so the corpus names font files.
- TeX Live 2025 stands in for the endpoint's 2025-11-20 snapshot where the
  endpoint didn't answer; every variant gets the same files.

## Other tools

- `report.mjs`: re-renders a saved run's report, for some variants or
  documents only.
- `memory.mjs`: the worker's wasm heap and in-memory files after a cold
  compile, per variant.
- `profile.mjs`: where a worker spends a step's time, from Chrome's sampling
  profiler. Build the variant with `EXTRA_LDFLAGS=--profiling-funcs` so wasm
  frames keep their names.
- `make-format.mjs`: builds and installs a format file for a flavor.

The numbers measured for this branch are in [RESULTS.md](RESULTS.md).
