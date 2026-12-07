#!/usr/bin/env bash
# Builds every engine variant the benchmark compares and prepares the mirror.
#
#   bench/setup.sh
#
#   baseline      v1.0 sources, dependencies built as CMakeLists.txt builds them
#   deps-release  v1.0 sources, dependencies built as Release
#   unxz-once     round 1 sources (decompress once), dependencies as baseline
#   round1        round 1 sources, dependencies as Release
#   optimized     these sources, dependencies as Release
#
# Needs network once: the dependency sources, and the TeX Live files the
# corpus uses (the arXtect endpoint where it answers, TeX Live 2025
# otherwise). After that, `node bench/server.mjs --offline` needs none.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if [ ! -x 3rdparty/emsdk/emsdk ]; then
  git clone -q https://github.com/emscripten-core/emsdk.git 3rdparty/emsdk
fi
# 5.0.1 was current when v1.0 was built.
3rdparty/emsdk/emsdk install 5.0.1 >/dev/null
3rdparty/emsdk/emsdk activate 5.0.1 >/dev/null
# shellcheck disable=SC1091
source 3rdparty/emsdk/emsdk_env.sh >/dev/null 2>&1
embuilder build zlib libpng icu freetype >/dev/null

tools/fetch-deps.sh
[ -d build/deps-upstream ] || tools/build-deps.sh upstream build/deps-upstream all
[ -d build/deps-release ] || tools/build-deps.sh release build/deps-release all
[ -d build/src-v1.0 ] || git worktree add -q build/src-v1.0 v1.0
# Round 1 (RESULTS.md): decompress each package once, Release dependencies.
[ -d build/src-round1 ] || git worktree add -q build/src-round1 3238025

for engine in pdftex xetex; do
  tools/build-engine.sh build/src-v1.0 build/deps-upstream build/engines/baseline $engine
  tools/build-engine.sh build/src-v1.0 build/deps-release build/engines/deps-release $engine
  tools/build-engine.sh build/src-round1 build/deps-upstream build/engines/unxz-once $engine
  tools/build-engine.sh build/src-round1 build/deps-release build/engines/round1 $engine
  tools/build-engine.sh . build/deps-release build/engines/optimized $engine
done
# LuaTeX exists only in these sources.
tools/build-engine.sh . build/deps-release build/engines/optimized luatex

(cd bench && npm install --silent)
node bench/make-images.mjs

node bench/server.mjs --port 8790 &
server=$!
trap 'kill $server' EXIT
sleep 1
for engine in pdftex xetex; do
  node bench/make-format.mjs --variant baseline --engine $engine --flavor v1
done
node bench/make-format.mjs --variant optimized --engine luatex --flavor v1
# One pass over the corpus fills the mirror's store.
node bench/run.mjs --variants baseline -n 0 --out bench/results/warm-up.json >/dev/null
echo "Ready: node bench/server.mjs --offline, then node bench/run.mjs"
