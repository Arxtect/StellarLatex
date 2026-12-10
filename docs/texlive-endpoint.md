# TeX Live server

The engines don't bundle TeX Live. During a compile, every class, package,
font or format a document needs is downloaded from a TeX Live server (the
"endpoint") and kept in the worker. By default the engines use arXtect's
public server; `setTexliveEndpoint(url)` (or the `settexliveurl` message)
selects another one, for example to work offline or with a different
TeX Live year.

[`bench/texlive-mirror.mjs`](../bench/texlive-mirror.mjs) and
[`bench/server.mjs`](../bench/server.mjs) are a working implementation: a
local server that answers like the endpoint and builds its answers from a
TeX Live distribution.

## Requests

All requests are synchronous `GET`s from the worker:

| Request                          | Answer                                                     |
| -------------------------------- | ---------------------------------------------------------- |
| `<url><engine>/<format>/<name>`  | `200` with the file and a `fileid` header naming it, or `301` if there is no such file |
| `<url><engine>/pk/<dpi>/<name>`  | `200` with a PK bitmap font and a `pkid` header, or `301`  |

- `<engine>` is `pdftex`, `xetex` or `luatex`, so one server can serve
  different files (formats, maps) to each engine.
- `<format>` is the kpathsea file format number of the lookup
  (`common/kpathsea/type.h`), e.g. 3 `.tfm`, 10 `.fmt`, 11 `.map`,
  26 `.tex`/`.sty`/`.cls`, 32 Type 1 fonts, 36 TrueType, 47 OpenType,
  51 Lua.
- `<name>` is a file name without directories. The engine may ask without
  the suffix (`article` for `article.cls`); answer with the file kpathsea
  would find, and name it in `fileid`.
- Answers are cached for the life of the worker, misses (`301`) too. Any
  other status is taken as "not found" for that lookup and not cached.

## Files the engines expect

| Path                                 | Content                                                  |
| ------------------------------------ | -------------------------------------------------------- |
| `<engine>/10/stellarlatex<engine>.fmt` | the LaTeX format, made by the same engine build (`compileformat`) |
| `<engine>/99/tlpkg.txt`              | xz-compressed list of TeX Live packages and their files: per package a line `<package> <count>`, then that many file names, then an empty line |
| `<engine>/99/<package>.tar.xz`       | the files `tlpkg.txt` lists for that package, flat, in that order |
| `<engine>/99/vfpkg.txt`              | xz-compressed list of virtual font (`.vf`) file names     |
| `<engine>/11/pdftex.map`             | the font map pdfTeX and xdvipdfmx read                   |
| `<engine>/26/xetexfontlist.txt`      | xz-compressed index of fonts by name, for XeTeX and LuaTeX (`\setmainfont{TeX Gyre Termes}`): per face its file, names, weight, width, slant, style bits and optical size range, in the format `XeTeXFontMgr_FC.cpp` reads; [`bench/lib/fontlist.mjs`](../bench/lib/fontlist.mjs) writes one |

A file that `tlpkg.txt` lists is taken from its package's archive, which is
downloaded once per worker; anything else is requested by name. Packages whose
list holds fonts (`.pfb`, `.pfa`, `.otf`, `.ttf`, `.ttc` or `.t42`) are the
exception: amsfonts' archive is 2 MB of Type 1 fonts, and a document uses a
few of them, so the engines ask for those files by name
(`pdftex/32/cmr10.pfb`). Answer them like any other file; if the server
answers 301, the engine falls back to the package's archive for that
package. (Most font packages list no fonts in `tlpkg.txt`, so their fonts
are requested by name anyway.)

## Hosting

- The worker reads the `fileid`/`pkid` headers, so a server on another
  origin must send `Access-Control-Allow-Origin` and
  `Access-Control-Expose-Headers: fileid, pkid`.
- A format only loads in the engine build that made it. After building new
  engines, build their formats with `compileformat` (or
  [`bench/make-format.mjs`](../bench/make-format.mjs), which first writes
  the `hyphen.cfg`, `language.dat` and `fonttext.cfg` TeX Live's fmtutil
  would use, and `language.dat.lua` for LuaTeX, into the project) and serve
  them.
- [`bench/server.mjs`](../bench/server.mjs) can be a site's endpoint. Under
  `/texlive/<flavor>/` it answers from `bench/.cache/overrides/<flavor>/`
  first, so put the formats `make-format.mjs --flavor <flavor>` writes there
  and name the flavor after the engine build; everything else comes from
  its store, then `--upstream`, then TeX Live 2025, and is kept in
  `bench/.cache/store`, so it keeps answering while the upstream is down.
  It listens on 127.0.0.1 only: run it as an unprivileged user that can
  write only `bench/.cache`, behind a reverse proxy that routes `/texlive/`
  to it on the site's own origin (no CORS needed). A flavor's answers never
  change, so the proxy or a CDN can cache them for a long time.
