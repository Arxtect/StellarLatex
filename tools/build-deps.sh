#!/usr/bin/env bash
# Builds the third-party libraries the engines link against into a prefix
# (lib/ and include/), from the sources tools/fetch-deps.sh put in 3rdparty.
#
#   tools/build-deps.sh <upstream|release> <prefix> [all|pdftex|xetex-extra]
#
# pdftex builds what both engines need; xetex-extra adds what only XeTeX
# needs (graphite2, harfbuzz, pplib) to a prefix that already has those.
#
# upstream  configures each library exactly as the ExternalProject_Add calls
#           in CMakeLists.txt do: no CMAKE_BUILD_TYPE. That leaves liblzma,
#           tinyxml2 and the harfbuzz and pplib wrappers without any -O flag,
#           and libarchive in its own default, Debug.
# release   the same sources and options plus -DCMAKE_BUILD_TYPE=Release.
#
# libxpdf, harfbuzz and pplib have no install step upstream (their archives
# were copied by hand); here they are copied into <prefix>/lib. The prebuilt
# libcb.a and libdvi.a from 3rdparty/libbinary/libs are copied as they are.
set -euo pipefail

mode=${1:?mode: upstream or release}
prefix=$(mkdir -p "${2:?prefix}" && cd "$2" && pwd)
which=${3:-all}
root="$(cd "$(dirname "$0")/.." && pwd)"
tp="$root/3rdparty"

# shellcheck disable=SC1091
source "$tp/emsdk/emsdk_env.sh" >/dev/null 2>&1
toolchain="$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake"

case "$mode" in
  upstream) build_type=() ;;
  release) build_type=(-DCMAKE_BUILD_TYPE=Release) ;;
  *) echo "unknown mode $mode" >&2; exit 1 ;;
esac

work="$prefix/work"
mkdir -p "$prefix/lib" "$prefix/include" "$work"
common=(
  -DBUILD_SHARED_LIBS=OFF
  "-DCMAKE_TOOLCHAIN_FILE=$toolchain"
  "-DCMAKE_INSTALL_PREFIX=$prefix"
  "-DCMAKE_FIND_ROOT_PATH=$prefix"
  ${build_type[@]+"${build_type[@]}"}
)
jobs=$(sysctl -n hw.ncpu 2>/dev/null || nproc)

configure_build() { # name source-dir [extra cmake args...]
  local name=$1 src=$2
  shift 2
  cmake -S "$src" -B "$work/$name" "${common[@]}" "$@" >"$work/$name.configure.log"
  cmake --build "$work/$name" -j "$jobs" >"$work/$name.build.log"
}

# Engines include <cbiber.h> but the header was never published; nothing in
# the public sources calls into it.
cat >"$prefix/include/cbiber.h" <<'EOF'
#pragma once
EOF

if [ "$which" != xetex-extra ]; then
  configure_build liblzma "$tp/liblzma/repo"
  cmake --install "$work/liblzma" >/dev/null

  configure_build libarchive "$tp/libarchive/repo" -DENABLE_TEST=OFF
  cmake --install "$work/libarchive" >/dev/null

  configure_build libtinyxml2 "$tp/libtinyxml2/repo"
  cmake --install "$work/libtinyxml2" >/dev/null

  configure_build libxpdf "$tp/libxpdf"
  cp "$work/libxpdf/libxpdf.a" "$prefix/lib/"

  cp "$tp/libbinary/libs/"*.a "$prefix/lib/"
fi

if [ "$which" != pdftex ]; then
  # graphite2 still declares CMake 2.8.12, which CMake 4 refuses.
  configure_build libgraphite2 "$tp/libgraphite2/repo" -DCMAKE_POLICY_VERSION_MINIMUM=3.5
  cmake --install "$work/libgraphite2" >/dev/null

  # Upstream installs graphite2 into the Emscripten sysroot, where the
  # wrapper finds its headers; here they are in the prefix.
  configure_build libharfbuzz "$tp/libharfbuzz" \
    "-DCMAKE_CXX_STANDARD_INCLUDE_DIRECTORIES=$prefix/include"
  cp "$work/libharfbuzz/libharfbuzz.a" "$prefix/lib/"

  configure_build libpplib "$tp/libpplib"
  cp "$work/libpplib/"libpplib*.a "$prefix/lib/"
fi

echo "Built $mode dependencies into $prefix"
