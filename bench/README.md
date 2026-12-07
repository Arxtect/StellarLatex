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

- The pdfTeX and XeTeX variants are built from this repository's v1.0
  sources. The engines Hawking ships (2026rc0) were built from later sources
  that aren't public, so they can't be rebuilt here. LuaTeX is this
  branch's own port (`luatex.wasm/`), which `setup.sh` builds only as
  `optimized`; the `lualatex-*` documents are timed and checked against
  themselves, or against a build of an earlier commit (`luatex-prev` in
  RESULTS.md, built with `tools/build-engine.sh` from a worktree).
- Fonts by name: the endpoint's `xetexfontlist.txt` indexes all of TeX
  Live's fonts; the mirror builds one from a few font packages
  (`FONTLIST_PACKAGES` in `texlive-mirror.mjs`: Latin Modern, TeX Gyre,
  Fandol, Libertinus, STIX Two, Source Code Pro). Documents that name
  other families find them by file name only.
- TeX Live 2025 stands in for the endpoint's 2025-11-20 snapshot where the
  endpoint didn't answer; every variant gets the same files.

## Other tools

- `report.mjs`: re-renders a saved run's report, for some variants or
  documents only.
- `memory.mjs`: the worker's wasm heap, the memory images it restores
  between passes, and its in-memory files after a cold compile, per variant.
- `logdiff.mjs`: runs the same session on two variants and compares their
  whole compile logs line by line (`run.mjs` compares error and warning
  lines only).
- `scenarios.mjs`: compile sequences the corpus doesn't cover, on two
  variants: map commands before and after pdftex.map's first use, a project
  that brings its own pdftex.map or dvipdfmx.cfg, a document without fonts,
  switching main files, a format build or an endpoint change mid-session, a
  file added after a compile that missed it. Each compile's result, PDF and
  whole log must match, except where a scenario names a fix.
- `profile.mjs`: where a worker spends a step's time, from Chrome's sampling
  profiler. Build the variant with `EXTRA_LDFLAGS=--profiling-funcs` so wasm
  frames keep their names.
- `make-format.mjs`: builds and installs a format file for a flavor
  (for LuaTeX also the `language.dat.lua` its formats read).
- `debug-engine.mjs`: one session with everything the worker prints
  (console, messages, log), and an optional sampling profile of a compile
  that hangs; for bringing up an engine build.

The numbers measured for this branch are in [RESULTS.md](RESULTS.md).
