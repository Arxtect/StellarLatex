cmake_minimum_required(VERSION 3.13)
project(stellarlatexluatex C CXX)

# LuaHBTeX from the TeX Live sources (tools/fetch-deps.sh puts them in
# 3rdparty/luatex/repo), linked with the controller, file lookup, BibTeX and
# makeindex every engine here shares (COMMON_CODE_DIR).
set(LUATEX_SOURCE_DIR "${THIRD_PARTY_DIR}/luatex/repo" CACHE PATH "TeX Live source tree with texk/web2c/luatexdir")
set(TL ${LUATEX_SOURCE_DIR})
set(LT ${TL}/texk/web2c/luatexdir)
set(KPSE ${TL}/texk/kpathsea)
set(ZZIP ${TL}/libs/zziplib/zziplib-src)
set(MPLIB_OUT ${CMAKE_CURRENT_BINARY_DIR}/mplib)

find_package(ZLIB REQUIRED)

#  COMPILE FLAGS
# Lua reports errors with longjmp and LuaTeX runs Lua inside TeX inside Lua;
# wasm exceptions keep those jumps inside wasm instead of going through JS.
set(EH_FLAGS -fwasm-exceptions -sSUPPORT_LONGJMP=wasm)
set(COMMON_FLAGS
    -O3
    -Wno-parentheses-equality
    -Wno-pointer-sign
    -Wno-incompatible-pointer-types-discards-qualifiers
    -Wno-int-conversion
    # A call through an implicit declaration traps in wasm when the
    # signatures differ.
    -Werror=implicit-function-declaration
    -Wno-deprecated-non-prototype
    -sUSE_ZLIB=1
    -sUSE_LIBPNG=1
    -fno-rtti
    ${EH_FLAGS}
)
string(REPLACE ";" " " COMMON_FLAGS_STR "${COMMON_FLAGS}")
set(CMAKE_C_FLAGS "${COMMON_FLAGS_STR}")
set(CMAKE_CXX_FLAGS "${COMMON_FLAGS_STR}")

#  LINK FLAGS
set(LIBRARY_JS ${CMAKE_CURRENT_SOURCE_DIR}/library.js)
set(PRE_JS ${CMAKE_CURRENT_SOURCE_DIR}/pre.js)
set(LINKER_FLAGS
    --js-library=${LIBRARY_JS}
    --pre-js=${PRE_JS}
    -sENVIRONMENT=web
    -sEXPORTED_FUNCTIONS='["_compileLaTeX","_main","_malloc","_synctex_view","_synctex_edit"]'
    -sNO_EXIT_RUNTIME=1
    -sEXPORTED_RUNTIME_METHODS=["cwrap"]
    -sALLOW_MEMORY_GROWTH=1
    -sSTACK_SIZE=4MB
    -sUSE_ZLIB=1
    -sUSE_LIBPNG=1
    ${EH_FLAGS}
)
string(REPLACE ";" " " LINKER_FLAGS_STR "${LINKER_FLAGS}")
set(CMAKE_EXE_LINKER_FLAGS "${LINKER_FLAGS_STR}")

#  MPLIB (CWEB, tangled on the host)
# All of TeX Live's libmplib, as mpost has it: the svg and png backends and
# the binary and interval number systems too, which TeX Live's LuaTeX stubs.
set(MPLIB_C
    ${MPLIB_OUT}/mp.c ${MPLIB_OUT}/mpmath.c ${MPLIB_OUT}/mpmathdecimal.c
    ${MPLIB_OUT}/mpmathdouble.c ${MPLIB_OUT}/mpstrings.c ${MPLIB_OUT}/psout.c
    ${MPLIB_OUT}/tfmin.c ${MPLIB_OUT}/mpmathbinary.c ${MPLIB_OUT}/mpmathinterval.c
    ${MPLIB_OUT}/svgout.c ${MPLIB_OUT}/pngout.c ${MPLIB_OUT}/lmplib.c)
set(HOST_CC cc CACHE STRING "C compiler for the host ctangle and GMP's table generators")
add_custom_command(
    OUTPUT ${MPLIB_C}
    COMMAND ${CMAKE_CURRENT_SOURCE_DIR}/tools/tangle-mplib.sh ${TL} ${MPLIB_OUT} ${HOST_CC}
    DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tools/tangle-mplib.sh
    COMMENT "Tangling mplib"
)
include(${CMAKE_CURRENT_SOURCE_DIR}/mplib-libs.cmake)

#  LUATEX (TeX Live sources, real kpathsea headers)
# kpathsea helpers that don't search; the rest is src/kpse_shim.c.
set(KPSE_SOURCES
    ${KPSE}/absolute.c ${KPSE}/concat.c ${KPSE}/concat3.c ${KPSE}/concatn.c
    ${KPSE}/extend-fname.c ${KPSE}/file-p.c ${KPSE}/find-suffix.c
    ${KPSE}/line.c ${KPSE}/magstep.c ${KPSE}/make-suffix.c ${KPSE}/rm-suffix.c
    ${KPSE}/str-list.c ${KPSE}/str-llist.c ${KPSE}/uppercasify.c ${KPSE}/version.c
    ${KPSE}/xbasename.c ${KPSE}/xdirname.c ${KPSE}/xfopen.c ${KPSE}/xfseek.c
    ${KPSE}/xfseeko.c ${KPSE}/xftell.c ${KPSE}/xftello.c ${KPSE}/xopendir.c
    ${KPSE}/xputenv.c ${KPSE}/xstat.c ${KPSE}/atou.c
)
set_source_files_properties(${KPSE_SOURCES} PROPERTIES COMPILE_DEFINITIONS MAKE_KPSE_DLL)
# The worker's main() is common/web2c/main.cpp; LuaTeX starts in _compile().
set_source_files_properties(${LT}/luatex.c PROPERTIES COMPILE_DEFINITIONS main=luatex_main)
file(GLOB LUATEX_TEX ${LT}/tex/*.c)
file(GLOB LUATEX_PDF ${LT}/pdf/*.c)
file(GLOB LUATEX_FONT ${LT}/font/*.c)
# included by tounicode.c; subfont.c is not built in TeX Live either
list(FILTER LUATEX_FONT EXCLUDE REGEX "(pdfglyphtounicode-[a-z]+|subfont)\\.c$")
file(GLOB LUATEX_IMAGE ${LT}/image/*.c)
file(GLOB LUATEX_LANG ${LT}/lang/*.c)
file(GLOB LUATEX_UTILS ${LT}/utils/*.c)
file(GLOB LUATEX_LUA ${LT}/lua/*.c)
# mplibstuff.c stubs what the full mplib above provides.
list(FILTER LUATEX_LUA EXCLUDE REGEX "(texluajitc|mplibstuff)\\.c$")
file(GLOB LUAHARFBUZZ ${LT}/luaharfbuzz/src/luaharfbuzz/*.c)
file(GLOB PPLIB ${TL}/libs/pplib/pplib-src/src/*.c ${TL}/libs/pplib/pplib-src/src/util/*.c)
list(FILTER PPLIB EXCLUDE REGEX "pptest[0-9]\\.c$")
file(GLOB LUA53 ${TL}/libs/lua53/lua53-src/src/*.c)
list(FILTER LUA53 EXCLUDE REGEX "/luac?\\.c$")
set(LUATEX_SOURCES
    ${LUATEX_TEX} ${LUATEX_PDF} ${LUATEX_FONT} ${LUATEX_IMAGE} ${LUATEX_LANG}
    ${LUATEX_UTILS} ${LUATEX_LUA}
    ${LT}/dvi/dvigen.c
    ${LT}/luatex.c
    # libluamisc
    ${LT}/luafilesystem/src/lfs.c
    ${LT}/luamd5/md5.c
    ${LT}/luamd5/md5lib.c
    ${LT}/luapeg/lpeg.c
    ${LT}/luazip/src/luazip.c
    ${LT}/luazlib/lgzip.c
    ${LT}/luazlib/lzlib.c
    ${LT}/slnunicode/slnunico.c
    # mime is always open; socket only with shell escape (src/stubs.c)
    ${LT}/luasocket/src/mime.c
    ${LT}/luasocket/src/compat.c
    ${LT}/luasocket/src/lua_preload.c
    ${LUAHARFBUZZ}
    # fontloader; FontForge itself is the ff library below
    ${LT}/luafontloader/src/luafflib.c
    ${LT}/luafontloader/src/ffdummies.c
    # mplib
    ${MPLIB_C}
    ${TL}/texk/web2c/mplibdir/avl.c
    ${TL}/texk/web2c/mplibdir/decNumber.c
    ${TL}/texk/web2c/mplibdir/decContext.c
    ${PPLIB}
    ${LUA53}
    # SyncTeX, engine side (the parser is common)
    ${TL}/texk/web2c/synctexdir/synctex.c
    ${KPSE_SOURCES}
    ${TL}/texk/web2c/lib/zround.c
    # wasm glue
    ${CMAKE_CURRENT_SOURCE_DIR}/src/luatexwasm.c
    ${CMAKE_CURRENT_SOURCE_DIR}/src/kpse_shim.c
    ${CMAKE_CURRENT_SOURCE_DIR}/src/stubs.c
)
# Lua code run at startup (src/luatexwasm.c), compiled into the engine.
set(FONTNAMES_LUA_H ${CMAKE_CURRENT_BINARY_DIR}/fontnames_lua.h)
add_custom_command(
    OUTPUT ${FONTNAMES_LUA_H}
    COMMAND ${CMAKE_COMMAND} -DIN=${CMAKE_CURRENT_SOURCE_DIR}/lua/fontnames.lua
            -DOUT=${FONTNAMES_LUA_H} -DNAME=fontnames_lua -P ${CMAKE_CURRENT_SOURCE_DIR}/tools/embed.cmake
    DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/lua/fontnames.lua ${CMAKE_CURRENT_SOURCE_DIR}/tools/embed.cmake
    COMMENT "Embedding lua/fontnames.lua"
)
set_source_files_properties(${CMAKE_CURRENT_SOURCE_DIR}/src/luatexwasm.c PROPERTIES OBJECT_DEPENDS ${FONTNAMES_LUA_H})

add_library(luatexcore STATIC ${LUATEX_SOURCES})
target_compile_options(luatexcore PRIVATE -include ${CMAKE_CURRENT_SOURCE_DIR}/config/luatexwasm-prefix.h)
target_compile_definitions(luatexcore PRIVATE
    HAVE_CONFIG_H
    # common/makeindexk has a main_body of its own
    main_body=luatex_main_body
    # absolute names are checked on disk first (src/kpse_shim.c)
    kpse_find_file=luatexwasm_find_file
    pdfTeX
    LUATEXWASM
    LUATEX_HARFBUZZ_ENABLED
    "SYNCTEX_ENGINE_H=<synctex-luatex.h>"
    "extra_version_info=\"\""
    LUA_COMPAT_MODULE LUA_COMPAT_5_2 LUAI_HASHLIMIT=6 LUA_USE_POSIX
    LUA_FF_LIB=1
)
target_link_libraries(luatexcore PRIVATE tlmpfi tlmpfr tlgmp tlcairo tlpixman)
target_include_directories(luatexcore PRIVATE
    ${CMAKE_CURRENT_BINARY_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/config
    ${MPLIB_OUT}
    ${MPLIB_LIBS_INCLUDE}
    ${TL}/texk
    ${TL}/texk/web2c
    ${LT}
    ${LT}/unilib
    ${LT}/luafontloader/fontforge/inc
    ${LT}/luafontloader/fontforge/fontforge
    ${ZZIP}
    ${LT}/luasocket/src
    ${TL}/texk/web2c/libmd5
    ${TL}/texk/web2c/synctexdir
    ${TL}/texk/web2c/mplibdir
    ${TL}/libs/lua53/lua53-src/src
    ${TL}/libs/pplib/pplib-src/src
    ${TL}/libs/pplib/pplib-src/src/util
    ${THIRD_PARTY_DIR}/libharfbuzz/repo/src
)

#  FONTFORGE (the fontloader library), with the Unicode tables it uses:
# libff and libunilib in TeX Live (am/luafontforge.am, am/libunilib.am).
# config/ff-config.h is luafontloader/ff-config.in through tools/gen_cauto.py.
file(GLOB LIBFF ${LT}/luafontloader/fontforge/fontforge/*.c)
file(GLOB UNILIB ${LT}/unilib/*.c)
add_library(ff STATIC ${LIBFF} ${LT}/luafontloader/fontforge/gutils/fsys.c ${UNILIB})
# FontForge exit()s on some broken fonts: that ends the pass, not the worker.
target_compile_options(ff PRIVATE -include ${CMAKE_CURRENT_SOURCE_DIR}/config/luatexwasm-prefix.h)
target_compile_definitions(ff PRIVATE
    HAVE_CONFIG_H LUA_FF_LIB=1 _NO_PYTHON=1 X_DISPLAY_MISSING=1 USE_OUR_MEMORY=1)
target_include_directories(ff PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/config
    ${TL}/texk
    ${TL}/texk/web2c
    # <config.h> is web2c's
    ${TL}/texk/web2c/w2c
    ${LT}
    ${LT}/unilib
    ${LT}/luafontloader/fontforge/inc
    ${LT}/luafontloader/fontforge/fontforge
)

#  ZZIPLIB (the zip library); its configured header is config/zzip/_config.h.
add_library(zzip STATIC
    ${ZZIP}/zzip/dir.c ${ZZIP}/zzip/err.c ${ZZIP}/zzip/fetch.c ${ZZIP}/zzip/file.c
    ${ZZIP}/zzip/info.c ${ZZIP}/zzip/plugin.c ${ZZIP}/zzip/stat.c ${ZZIP}/zzip/write.c
    ${ZZIP}/zzip/zip.c)
target_include_directories(zzip PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/config ${ZZIP})

#  COMMON (as for pdfTeX and XeTeX, without their TeX-specific parts)
file(GLOB COMMONSOURCES
    ${COMMON_CODE_DIR}/web2c/main.cpp
    ${COMMON_CODE_DIR}/web2c/controller/*.cpp
    ${COMMON_CODE_DIR}/ctan/*.cpp
    ${COMMON_CODE_DIR}/md5/md5.c
    ${COMMON_CODE_DIR}/bibtex/bibtex.c
    ${COMMON_CODE_DIR}/kpathsea/*.cpp
    ${COMMON_CODE_DIR}/memory/xmemory.c
    ${COMMON_CODE_DIR}/makeindexk/*.c
    ${COMMON_CODE_DIR}/tree/*.c
    ${COMMON_CODE_DIR}/synctexdir/synctex_parser.c
    ${COMMON_CODE_DIR}/synctexdir/synctex_parser_utils.c
)
add_executable(${PROJECT_NAME} ${COMMONSOURCES} ${CMAKE_CURRENT_SOURCE_DIR}/src/common_compat.c)
target_compile_definitions(${PROJECT_NAME} PRIVATE HAVE_CONFIG_H LUATEXWASM)
target_include_directories(${PROJECT_NAME} PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${COMMON_CODE_DIR}
    ${COMMON_CODE_DIR}/web2c
    ${COMMON_CODE_DIR}/web2c/lib
    ${COMMON_CODE_DIR}/synctexdir
    ${COMMON_CODE_DIR}/memory
    ${COMMON_CODE_DIR}/md5
    ${COMMON_CODE_DIR}/makeindexk
)
target_link_directories(${PROJECT_NAME} PRIVATE ${THIRD_PARTY_DIR}/emsdk/upstream/emscripten/cache/sysroot/lib)
target_link_libraries(${PROJECT_NAME} PRIVATE
    luatexcore
    ff
    zzip
    libarchive.a
    liblzma.a
    libtinyxml2.a
    libharfbuzz.a
    libgraphite2.a
)
