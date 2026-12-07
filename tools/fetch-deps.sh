#!/usr/bin/env bash
# Fetches the third-party sources the engines link against, over HTTPS and at
# the commits named in the top-level CMakeLists.txt comments, into
# 3rdparty/<lib>/repo (the layout the CMake wrappers expect).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/3rdparty"

fetch_git() { # dir url commit
  local dir="$1" url="$2" commit="$3"
  if [ -d "$dir/repo/.git" ]; then return; fi
  mkdir -p "$dir/repo"
  git -C "$dir/repo" init -q
  git -C "$dir/repo" fetch -q --depth 1 "$url" "$commit"
  git -C "$dir/repo" checkout -q FETCH_HEAD
}

fetch_git libgraphite2 https://github.com/silnrsi/graphite.git 6768ea92b89ed2505a3624208c42ce05e417496c
fetch_git libharfbuzz https://github.com/harfbuzz/harfbuzz.git e41dc20c1cec30a168028947fdbd90071f6c2967
fetch_git libpplib https://github.com/contextgarden/pplib.git 47faa509c47216a93ffb9cfb62562e88470d4451
fetch_git liblzma https://github.com/tukaani-project/xz.git a69fbd3aaebc15dc5912e64724e5abfcef09bcdf
fetch_git libarchive https://github.com/libarchive/libarchive.git 8f49a18f64b42651fac9e7b210a779c076184c53
fetch_git libtinyxml2 https://github.com/leethomason/tinyxml2.git 9148bdf719e997d1f474be6bcc7943881046dba1

if [ ! -d libxpdf/repo/xpdf ]; then
  mkdir -p libxpdf/repo
  curl -fsSL https://dl.xpdfreader.com/old/xpdf-4.05.tar.gz | tar -xz -C libxpdf/repo --strip-components 1
fi
if [ ! -f luatex/repo/texk/web2c/luatexdir/luatex.c ] || [ ! -d luatex/repo/texk/kpathsea ] ||
   [ ! -f luatex/repo/libs/zziplib/zziplib-src/zzip/zip.c ]; then
  "$root/tools/fetch-luatex.sh"
fi
echo "Sources ready in $root/3rdparty"
