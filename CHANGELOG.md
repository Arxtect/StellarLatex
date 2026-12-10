# Changelog

Notable changes. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- LuaTeX engine (LuaHBTeX 1.24.0, built from TeX Live sources),
  experimental: `stellarlatexluatex.{js,wasm}`. Fonts are found by family
  name from the TeX Live server's font list; Lua's `zip` and `fontloader`
  libraries are included; recompiles resume from a format snapshot, as
  with pdfTeX and XeTeX.
- `js/StellarLatexEngine.js`: a promise-based JavaScript API for the
  engine workers, with TypeScript types.
- Documentation: architecture, worker protocol, TeX Live server protocol.
- `bench/`: browser benchmarks and output checks comparing engine builds.
- Build scripts that pin every dependency (`tools/`) and a CI build.

### Changed

- Recompiles are about 2× faster: each TeX pass resumes from a memory
  snapshot taken after the format and font map are loaded, instead of
  starting over ([bench/RESULTS.md](bench/RESULTS.md)).
- Cold compiles are about 1.7× faster: each TeX Live package is
  decompressed once, and the third-party libraries are built as Release.
- File lookups, project hashing and the lookup cache do less work per pass.
- Files of the packages whose `tlpkg.txt` entry lists fonts (amsfonts,
  tlgs.windows) are asked for by name rather than as the package's
  archive: a first pdfLaTeX compile no longer downloads amsfonts (2 MB of
  Type 1 fonts) for the few Computer Modern fonts it uses. An endpoint that
  answers 301 gets the archive asked for instead.

### Fixed

- A file added to the project after a compile that looked for it and
  didn't find it was never read until the cache was cleared.
- LuaTeX stopped with "I can't write on file `chapters/intro.aux'" on
  `\include{chapters/intro}`: it now creates the folders of a file it
  writes in the output folder, as pdfTeX and XeTeX do.

## [1.0] - 2026-02-14

First release: pdfTeX and XeTeX engines.

[Unreleased]: https://github.com/Arxtect/StellarLatex/compare/v1.0...HEAD
[1.0]: https://github.com/Arxtect/StellarLatex/releases/tag/v1.0
