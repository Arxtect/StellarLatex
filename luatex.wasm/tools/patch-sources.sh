#!/usr/bin/env bash
# Copies the files a patch changes from <src-dir> into <out-dir> and applies
# the patch to the copies, so the TeX Live tree stays as fetched.
#
#   patch-sources.sh <src-dir> <out-dir> <patch>
set -euo pipefail

src=$(cd "${1:?src dir}" && pwd)
out=$(mkdir -p "${2:?out dir}" && cd "$2" && pwd)
patch=$(cd "$(dirname "${3:?patch}")" && pwd)/$(basename "$3")

for f in $(sed -n 's|^+++ b/||p' "$patch"); do
  cp "$src/$f" "$out/$f"
done
patch -s -p1 -d "$out" <"$patch"
