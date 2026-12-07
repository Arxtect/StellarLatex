#!/usr/bin/env bash
# Generates the GMP sources TeX Live's libs/gmp generates (its native/
# subdirectory and the OPERATION_ wrappers of its Makefile.am), for the
# wasm32 limb TeX Live's configure picks there: 32 bits, no nails.
#
#   gen-gmp-tables.sh <gmp-src> <out-dir> [host-cc]
set -euo pipefail

src=$(cd "${1:?gmp-src}" && pwd)
out=$(mkdir -p "${2:?out dir}" && cd "$2" && pwd)
cc=${3:-cc}
limb=32
nail=0

for g in bases fac fib; do
  "$cc" -O1 -w -o "$out/gen-$g" "$src/gen-$g.c" -lm
done
"$out/gen-bases" header $limb $nail >"$out/mp_bases.h"
"$out/gen-bases" table $limb $nail >"$out/mp_bases.c"
"$out/gen-fac" $limb $nail >"$out/fac_table.h"
"$out/gen-fib" header $limb $nail >"$out/fib_table.h"
rm -f "$out"/gen-bases "$out"/gen-fac "$out"/gen-fib
printf '#define OPERATION_popcount 1\n#include <popham.c>\n' >"$out/popcount.c"
