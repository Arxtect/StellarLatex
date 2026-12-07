#!/usr/bin/env bash
# Tangles the MetaPost library (mplib) CWEB sources LuaTeX links into C.
#
#   tangle-mplib.sh <texlive-source> <out-dir> [host-cc]
#
# Builds a host ctangle from TeX Live's cwebdir with the larger tables
# TeX Live's own ctangle uses (ctang-w2c.ch), then tangles the files of
# libmplibcore, libmplibextramath and libmplibbackends
# (texk/web2c/mplibdir/am/libmplib.am) into <out-dir>.
set -euo pipefail

tl=$(cd "${1:?texlive source}" && pwd)
out=$(mkdir -p "${2:?out dir}" && cd "$2" && pwd)
cc=${3:-cc}
work="$out/ctangle-build"
mkdir -p "$work"

for f in ctangle.c common.c common.h; do
  sed -e 's/#define max_texts 4000/#define max_texts 10239/' \
      -e 's/#define max_toks 270000/#define max_toks 1000000/' \
      -e 's/#define max_bytes 100000/#define max_bytes 1000000/' \
      -e 's/#define max_names 5000/#define max_names 10239/' \
      -e 's/#define max_sections 2000/#define max_sections 10239/' \
      -e 's/#define max_file_name_length 60/#define max_file_name_length 1024/' \
      -e 's/#define buf_size 200$/#define buf_size 1000/' \
      "$tl/texk/web2c/cwebdir/$f" >"$work/$f"
done
"$cc" -O1 -w -o "$work/ctangle" "$work/ctangle.c" "$work/common.c"

cd "$out"
# With the svg/png backends and the binary/interval number systems, which
# TeX Live's LuaTeX leaves out (luatexdir/lua/mplibstuff.c stubs them).
for w in mp mpmath mpmathdecimal mpmathdouble mpstrings psout tfmin \
  svgout pngout mpmathbinary mpmathinterval; do
  cp "$tl/texk/web2c/mplibdir/$w.w" "$out/$w.w"
  "$work/ctangle" -bhp "$w.w" >/dev/null
  rm "$out/$w.w"
done

# lmplib.c has no math_mode name for the interval number system
# (mp_math_interval_mode, 4), which TeX Live's LuaTeX doesn't build.
sed 's/"binary", "decimal", NULL/"binary", "decimal", "interval", NULL/' \
  "$tl/texk/web2c/mplibdir/lmplib.c" >"$out/lmplib.c"
grep -q '"decimal", "interval", NULL' "$out/lmplib.c"
touch "$out/.tangled"
