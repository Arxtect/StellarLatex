# Contributing to StellarLatex

Thanks for helping. Bug reports, fixes, new engine features and
documentation are all welcome. By taking part you agree to the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting a bug

Open an [issue](https://github.com/Arxtect/StellarLatex/issues/new/choose)
with the engine, the smallest document that shows the problem, and the
compile log. If the same document compiles with TeX Live on your computer,
say so: that separates engine bugs from LaTeX errors. Security problems go
through [SECURITY.md](SECURITY.md) instead.

## Building

Follow [Building from source](README.md#building-from-source). After the
first build, rebuild one engine with

```bash
tools/build-engine.sh . build/deps build/out xetex
```

which reuses `build/out/work-xetex` and only recompiles what changed. Build
logs are in `build/out/<engine>.build.log`.

The top-level `CMakeLists.txt` (`cmake -B build && cmake --build build`) is
the original all-in-one build; the scripts in `tools/` pin every dependency
and are what CI uses.

## Testing a change

The engines have no unit tests; changes are checked by compiling real
documents in a browser and comparing the output with a build without the
change. [`bench/`](bench) does this (Node.js ≥ 18, Chromium or Chrome):

```bash
bench/setup.sh        # once: dependencies, reference builds, formats, TeX Live files

# a build without your change, and one with it
git worktree add build/src-main master
tools/build-engine.sh build/src-main build/deps-release build/engines/main xetex
tools/build-engine.sh . build/deps-release build/engines/mine xetex

node bench/server.mjs --offline &       # page, engines and the TeX Live mirror
node bench/run.mjs --variants main,mine -n 3
```

`run.mjs` compiles the corpus (`bench/corpus`) with both builds and reports
times and whether every result, PDF, error/warning line and SyncTeX answer
is the same. For engine changes, also run `bench/logdiff.mjs` (whole logs)
and `bench/scenarios.mjs` (multi-step sessions). [bench/README.md](bench/README.md)
explains the mirror, format files and the other tools.

A pull request that changes engine behaviour on purpose should say which
outputs change and why; one that should not change output should show the
checks matching.

## Code

- **Engine sources** (`pdftex.wasm/`, `xetex.wasm/`, TeX Live sources under
  `luatex.wasm/`) follow their upstream style. Keep changes to them small
  and explain in a comment why the browser build needs them.
- **`common/`** is C/C++ with tabs; match the surrounding code.
- **JavaScript** in `js/` and `bench/`: 2 spaces, no semicolons, ES modules.
  `pre.js` keeps its existing style.
- Comments say why, not what. Performance changes come with measurements.

## Commits and pull requests

- One topic per pull request; small ones are reviewed faster.
- Commit subjects use a type and optional scope, in the imperative:
  `perf(kpathsea): decompress each package once`,
  `fix(controller): …`, `feat(luatex): …`, `bench: …`, `build: …`,
  `docs: …`. The body says what changed and why, with numbers for
  performance work.
- Update the README or `docs/` when behaviour or the API changes, and add a
  line to [CHANGELOG.md](CHANGELOG.md) under *Unreleased*.

## License

Contributions are accepted under the project's license,
[AGPL-3.0](LICENSE).
