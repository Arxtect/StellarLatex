#!/usr/bin/env bash
# Builds one engine from a source tree against a dependency prefix made by
# tools/build-deps.sh, and copies stellarlatex<engine>.{js,wasm} to <out>.
#
#   tools/build-engine.sh <source-root> <deps-prefix> <out-dir> <pdftex|xetex>
#
# EXTRA_LDFLAGS is appended to the link (e.g. --profiling-funcs for a build
# whose wasm keeps function names, for profiles).
#
# <source-root> is any checkout of this repository (e.g. a worktree of the
# v1.0 tag), so the same script builds the baseline and the changed engine.
# The engine's own CMakeLists.txt is used unchanged; the dependency prefix is
# added through CMake's standard include and library variables, which the
# engine's CMakeLists.txt doesn't override.
set -euo pipefail

src=$(cd "${1:?source root}" && pwd)
deps=$(cd "${2:?deps prefix}" && pwd)
out=$(mkdir -p "${3:?out dir}" && cd "$3" && pwd)
engine=${4:?engine}
root="$(cd "$(dirname "$0")/.." && pwd)"

# shellcheck disable=SC1091
source "$root/3rdparty/emsdk/emsdk_env.sh" >/dev/null 2>&1
toolchain="$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake"
jobs=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
work="$out/work-$engine"

cmake -S "$src/$engine.wasm" -B "$work" \
  "-DCMAKE_TOOLCHAIN_FILE=$toolchain" \
  "-DCOMMON_CODE_DIR=$src/common" \
  "-DTHIRD_PARTY_DIR=$root/3rdparty" \
  "-DCMAKE_C_STANDARD_INCLUDE_DIRECTORIES=$deps/include" \
  "-DCMAKE_CXX_STANDARD_INCLUDE_DIRECTORIES=$deps/include" \
  "-DCMAKE_CXX_STANDARD_LIBRARIES=-L$deps/lib ${EXTRA_LDFLAGS:-}" \
  >"$out/$engine.configure.log"
cmake --build "$work" -j "$jobs" >"$out/$engine.build.log" 2>&1 || {
  tail -40 "$out/$engine.build.log" >&2
  exit 1
}
cp "$work/stellarlatex$engine.js" "$work/stellarlatex$engine.wasm" "$out/"
ls -l "$out/stellarlatex$engine".*
