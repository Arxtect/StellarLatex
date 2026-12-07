#!/usr/bin/env bash
# Fetches the part of the TeX Live sources LuaTeX is built from into
# 3rdparty/luatex/repo: a blobless, sparse clone of texlive-source over HTTPS
# at a pinned commit (2025-11-12, LuaTeX 1.24.0, the TeX Live the arXtect
# endpoint snapshots). About 100 MB.
#
#   tools/fetch-luatex.sh [dest]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest=${1:-$root/3rdparty/luatex/repo}
url=https://github.com/TeX-Live/texlive-source.git
commit=8c9a2c80f893f38df50faae1ec6b7f64196989cf

if [ ! -d "$dest/.git" ]; then
  mkdir -p "$(dirname "$dest")"
  git clone -q --filter=blob:none --no-checkout --sparse "$url" "$dest"
fi
# luatexdir and the libraries it builds in; the kpathsea headers (only its
# helpers are compiled, src/kpse_shim.c does the rest); cwebdir for the
# host ctangle that tangles mplib; the configure templates the files in
# luatex.wasm/config were generated from; zziplib for the zip library;
# GMP, MPFR and MPFI for mplib's binary and interval number systems, cairo
# and pixman for its PNG output.
git -C "$dest" sparse-checkout set --no-cone \
  '/texk/web2c/luatexdir/' '/texk/web2c/mplibdir/' '/texk/web2c/synctexdir/' \
  '/texk/web2c/cwebdir/' '/texk/web2c/libmd5/' '/texk/web2c/lib/' '/texk/web2c/w2c/' \
  '/texk/web2c/*.h' '/texk/web2c/c-auto.in' '/texk/kpathsea/' \
  '/libs/lua53/' '/libs/pplib/' '/libs/zziplib/' \
  '/libs/gmp/' '/libs/mpfr/' '/libs/mpfi/' '/libs/cairo/' '/libs/pixman/'
git -C "$dest" checkout -q "$commit"
echo "TeX Live sources for LuaTeX in $dest ($commit)"
