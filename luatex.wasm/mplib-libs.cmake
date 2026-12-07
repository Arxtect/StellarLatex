# The libraries mplib's extra number systems and PNG output need, built from
# TeX Live's libs/ as TeX Live builds them for MetaPost: GMP, MPFR and MPFI
# (the binary and interval number systems), pixman and cairo (PNG output).
#
# TeX Live builds each with a proxy Makefile.am around the unmodified
# upstream tree; the source lists are read from those files, and the config
# headers are their autoheader templates filled in with what TeX Live's
# configure finds for wasm32-unknown-emscripten (emconfigure, its test
# programs run under node), so they come out as configure writes them.
# Expects TL, HOST_CC; defines MPLIB_LIBS_INCLUDE (the public headers) and
# the static libraries tlgmp, tlmpfr, tlmpfi, tlpixman and tlcairo.

set(TLLIBS ${CMAKE_CURRENT_BINARY_DIR}/tllibs)
set(MPLIB_LIBS_INCLUDE ${TLLIBS}/include)

# Source list <var> of libs/<lib>/<am>: continuation lines joined, $(var)
# references followed, @<LIB>_TREE@ is libs/<lib>/<lib>-src and any other
# name a file generated into <gen>.
function(tl_am_sources lib am var gen out)
  file(READ ${TL}/libs/${lib}/${am} text)
  string(REPLACE "\\\n" " " text "\n${text}")
  if(NOT text MATCHES "\n${var} =([^\n]*)")
    message(FATAL_ERROR "no ${var} in libs/${lib}/${am}")
  endif()
  separate_arguments(items UNIX_COMMAND "${CMAKE_MATCH_1}")
  set(files)
  foreach(item ${items})
    if(item MATCHES "^\\$\\((.+)\\)$")
      tl_am_sources(${lib} ${am} ${CMAKE_MATCH_1} "${gen}" sub)
      list(APPEND files ${sub})
    elseif(item MATCHES "^@[A-Z0-9]+_TREE@/(.+)$")
      list(APPEND files ${TL}/libs/${lib}/${lib}-src/${CMAKE_MATCH_1})
    else()
      list(APPEND files ${gen}/${item})
    endif()
  endforeach()
  set(${out} ${files} PARENT_SCOPE)
endfunction()

# <out> from the autoheader template libs/<lib>/<template> with the given
# NAME or NAME=VALUE defined, and the package names where it has them, as
# configure writes it.
function(tl_config_header lib template out)
  file(READ ${TL}/libs/${lib}/version.ac version)
  string(REGEX MATCH "\\[([0-9.]+)\\]" version "${version}")
  set(version ${CMAKE_MATCH_1})
  file(READ ${TL}/libs/${lib}/${template} text)
  foreach(def
      "PACKAGE \"${lib}--tex-live-\"" "PACKAGE_BUGREPORT \"tex-k@tug.org\""
      "PACKAGE_NAME \"${lib} (TeX Live)\"" "PACKAGE_STRING \"${lib} (TeX Live) ${version}\""
      "PACKAGE_TARNAME \"${lib}--tex-live-\"" "PACKAGE_URL \"\""
      "PACKAGE_VERSION \"${version}\"" "VERSION \"${version}\"")
    string(REGEX MATCH "^[A-Z_]+" name "${def}")
    string(REPLACE "#undef ${name}\n" "#define ${def}\n" text "${text}")
  endforeach()
  foreach(def ${ARGN})
    if(def MATCHES "^([A-Za-z0-9_]+)=(.*)$")
      set(name ${CMAKE_MATCH_1})
      set(value "${CMAKE_MATCH_2}")
    else()
      set(name ${def})
      set(value 1)
    endif()
    if(NOT text MATCHES "#( *)undef ${name}\n")
      message(FATAL_ERROR "no ${name} in libs/${lib}/${template}")
    endif()
    string(REGEX REPLACE "#( *)undef ${name}\n" "#\\1define ${name} ${value}\n" text "${text}")
  endforeach()
  # The rest is commented out: an #undef left in would undo a header's own
  # fallback define when config.h is included again (it has no guard).
  string(REGEX REPLACE "(#( *)undef [A-Za-z0-9_]+)" "/* \\1 */" text "${text}")
  file(WRITE ${out}.tmp "${text}")
  configure_file(${out}.tmp ${out} COPYONLY)
endfunction()

# gmp.h from gmp-h.in, with what TeX Live's configure substitutes.
function(tl_gmp_h in out)
  set(HAVE_HOST_CPU_FAMILY_power 0)
  set(HAVE_HOST_CPU_FAMILY_powerpc 0)
  set(GMP_LIMB_BITS 32)
  set(GMP_NAIL_BITS 0)
  set(DEFN_LONG_LONG_LIMB "/* #undef _LONG_LONG_LIMB */")
  set(LIBGMP_DLL 0)
  set(CC emcc)
  set(CFLAGS "${CMAKE_C_FLAGS}")
  configure_file(${in} ${out} @ONLY)
endfunction()

# What every library's configure finds in Emscripten's libc, and the
# extensions AC_USE_SYSTEM_EXTENSIONS turns on there.
set(TL_CONFIG_COMMON
    HAVE_INTTYPES_H HAVE_STDINT_H HAVE_STDIO_H HAVE_STDLIB_H HAVE_STRINGS_H
    HAVE_STRING_H HAVE_SYS_STAT_H HAVE_SYS_TYPES_H HAVE_UNISTD_H HAVE_WCHAR_H
    STDC_HEADERS
    _ALL_SOURCE _DARWIN_C_SOURCE __EXTENSIONS__ _GNU_SOURCE
    _HPUX_ALT_XOPEN_SOCKET_API _NETBSD_SOURCE _OPENBSD_SOURCE
    _POSIX_PTHREAD_SEMANTICS __STDC_WANT_IEC_60559_ATTRIBS_EXT__
    __STDC_WANT_IEC_60559_BFP_EXT__ __STDC_WANT_IEC_60559_DFP_EXT__
    __STDC_WANT_IEC_60559_EXT__ __STDC_WANT_IEC_60559_FUNCS_EXT__
    __STDC_WANT_IEC_60559_TYPES_EXT__ __STDC_WANT_LIB_EXT2__
    __STDC_WANT_MATH_SPEC_FUNCS__ _TANDEM_SOURCE)

#  GMP (32-bit limbs, as configure picks for wasm32; generic C, no assembly)
set(GMP_SRC ${TL}/libs/gmp/gmp-src)
set(GMP_GEN ${TLLIBS}/gmp)
tl_config_header(gmp config.h.in ${GMP_GEN}/config.h ${TL_CONFIG_COMMON}
    HAVE_ALLOCA HAVE_ALLOCA_H HAVE_ATTRIBUTE_CONST HAVE_ATTRIBUTE_MALLOC
    HAVE_ATTRIBUTE_MODE HAVE_ATTRIBUTE_NORETURN HAVE_DOUBLE_IEEE_LITTLE_ENDIAN
    HAVE_MEMSET HAVE_RAISE HAVE_STRCHR WANT_TMP_ALLOCA
    SIZEOF_MP_LIMB_T=4 SIZEOF_UNSIGNED=4 SIZEOF_UNSIGNED_LONG=4
    SIZEOF_UNSIGNED_LONG_LONG=8 SIZEOF_UNSIGNED_SHORT=2 SIZEOF_VOID_P=4)
tl_gmp_h(${GMP_SRC}/gmp-h.in ${MPLIB_LIBS_INCLUDE}/gmp.h)
set(GMP_TABLES ${GMP_GEN}/mp_bases.c ${GMP_GEN}/mp_bases.h ${GMP_GEN}/fac_table.h
    ${GMP_GEN}/fib_table.h ${GMP_GEN}/popcount.c)
add_custom_command(
    OUTPUT ${GMP_TABLES}
    COMMAND ${CMAKE_CURRENT_SOURCE_DIR}/tools/gen-gmp-tables.sh ${GMP_SRC} ${GMP_GEN} ${HOST_CC}
    DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tools/gen-gmp-tables.sh
    COMMENT "Generating GMP tables"
)
tl_am_sources(gmp Makefile.am nodist_libgmp_a_SOURCES ${GMP_GEN} GMP_SOURCES)
add_library(tlgmp STATIC ${GMP_SOURCES} ${GMP_TABLES})
target_compile_definitions(tlgmp PRIVATE HAVE_CONFIG_H NO_ASM)
target_include_directories(tlgmp PRIVATE
    ${GMP_GEN} ${MPLIB_LIBS_INCLUDE} ${GMP_SRC} ${GMP_SRC}/mpn/generic)

#  MPFR
set(MPFR_SRC ${TL}/libs/mpfr/mpfr-src/src)
set(MPFR_GEN ${TLLIBS}/mpfr)
tl_config_header(mpfr config.h.in ${MPFR_GEN}/config.h ${TL_CONFIG_COMMON}
    HAVE_ALLOCA HAVE_ALLOCA_H HAVE_DENORMS HAVE_INTMAX_T
    HAVE_LDOUBLE_IEEE_QUAD_LITTLE HAVE_LONG_LONG HAVE_STDARG HAVE_SYS_TIME_H
    HAVE_VA_COPY MPFR_HAVE_FESETROUND TIME_WITH_SYS_TIME
    # gmp_printf is not in TeX Live's GMP
    NPRINTF_HH NPRINTF_J NPRINTF_L NPRINTF_LL NPRINTF_T)
configure_file(${MPFR_SRC}/mparam_h.in ${MPFR_GEN}/mparam.h COPYONLY)
configure_file(${MPFR_SRC}/mpfr.h ${MPLIB_LIBS_INCLUDE}/mpfr.h COPYONLY)
tl_am_sources(mpfr Makefile.am nodist_libmpfr_a_SOURCES ${MPFR_GEN} MPFR_SOURCES)
add_library(tlmpfr STATIC ${MPFR_SOURCES})
target_compile_definitions(tlmpfr PRIVATE HAVE_CONFIG_H)
target_include_directories(tlmpfr PRIVATE ${MPFR_GEN} ${MPFR_SRC} ${MPLIB_LIBS_INCLUDE})

#  MPFI
set(MPFI_SRC ${TL}/libs/mpfi/mpfi-src/src)
set(MPFI_GEN ${TLLIBS}/mpfi)
tl_config_header(mpfi mpfi_config.h.in ${MPFI_GEN}/mpfi_config.h ${TL_CONFIG_COMMON}
    HAVE_DUP2 HAVE_GETTIMEOFDAY HAVE_MPFR_Z_SUB)
configure_file(${MPFI_SRC}/mpfi.h ${MPLIB_LIBS_INCLUDE}/mpfi.h COPYONLY)
configure_file(${MPFI_SRC}/mpfi_io.h ${MPLIB_LIBS_INCLUDE}/mpfi_io.h COPYONLY)
tl_am_sources(mpfi Makefile.am nodist_libmpfi_a_SOURCES ${MPFI_GEN} MPFI_SOURCES)
add_library(tlmpfi STATIC ${MPFI_SOURCES})
target_compile_definitions(tlmpfi PRIVATE HAVE_CONFIG_H)
target_include_directories(tlmpfi PRIVATE ${MPFI_GEN} ${MPFI_SRC} ${MPLIB_LIBS_INCLUDE})

#  pixman (generic C, no SIMD)
set(PIXMAN_SRC ${TL}/libs/pixman/pixman-src/pixman)
set(PIXMAN_GEN ${TLLIBS}/pixman)
tl_config_header(pixman config.h.in ${PIXMAN_GEN}/config.h ${TL_CONFIG_COMMON}
    PIXMAN_NO_TLS SIZEOF_LONG=4)
file(READ ${TL}/libs/pixman/version.ac PIXMAN_VERSION)
string(REGEX MATCH "\\[([0-9]+)\\.([0-9]+)\\.([0-9]+)\\]" PIXMAN_VERSION "${PIXMAN_VERSION}")
set(PIXMAN_VERSION_MAJOR ${CMAKE_MATCH_1})
set(PIXMAN_VERSION_MINOR ${CMAKE_MATCH_2})
set(PIXMAN_VERSION_MICRO ${CMAKE_MATCH_3})
configure_file(${PIXMAN_SRC}/pixman-version.h.in ${MPLIB_LIBS_INCLUDE}/pixman-version.h @ONLY)
configure_file(${PIXMAN_SRC}/pixman.h ${MPLIB_LIBS_INCLUDE}/pixman.h COPYONLY)
tl_am_sources(pixman sources.am libpixman_sources ${PIXMAN_GEN} PIXMAN_SOURCES)
add_library(tlpixman STATIC ${PIXMAN_SOURCES})
target_compile_definitions(tlpixman PRIVATE HAVE_CONFIG_H)
# as pixman's configure adds
target_compile_options(tlpixman PRIVATE -fno-strict-aliasing)
target_include_directories(tlpixman PRIVATE ${PIXMAN_GEN} ${MPLIB_LIBS_INCLUDE} ${PIXMAN_SRC})

#  cairo (image surface; mplib writes the PNG itself with libpng)
set(CAIRO_SRC ${TL}/libs/cairo/cairo-src)
set(CAIRO_GEN ${TLLIBS}/cairo)
set(CAIRO_FEATURES
    CAIRO_HAS_IMAGE_SURFACE CAIRO_HAS_MIME_SURFACE CAIRO_HAS_OBSERVER_SURFACE
    CAIRO_HAS_PDF_SURFACE CAIRO_HAS_RECORDING_SURFACE CAIRO_HAS_USER_FONT)
tl_config_header(cairo config.h.in ${CAIRO_GEN}/config.h ${TL_CONFIG_COMMON}
    ${CAIRO_FEATURES} HAVE_UINT64_T HAVE___UINT128_T
    SIZEOF_INT=4 SIZEOF_LONG=4 SIZEOF_LONG_LONG=8 SIZEOF_SIZE_T=4 SIZEOF_VOID_P=4)
tl_config_header(cairo cairo-features.h.in ${MPLIB_LIBS_INCLUDE}/cairo-features.h ${CAIRO_FEATURES})
foreach(h src/cairo.h src/cairo-deprecated.h cairo-version.h)
    get_filename_component(name ${h} NAME)
    configure_file(${CAIRO_SRC}/${h} ${MPLIB_LIBS_INCLUDE}/${name} COPYONLY)
endforeach()
tl_am_sources(cairo Makefile.am libcairo_a_SOURCES ${CAIRO_GEN} CAIRO_SOURCES)
# Its path code calls callbacks through pointers of another type, which traps
# in wasm; the files patches/cairo-wasm-fnptr.patch fixes are built patched.
set(CAIRO_PATCH ${CMAKE_CURRENT_SOURCE_DIR}/patches/cairo-wasm-fnptr.patch)
file(STRINGS ${CAIRO_PATCH} CAIRO_PATCHED REGEX "^\\+\\+\\+ b/")
list(TRANSFORM CAIRO_PATCHED REPLACE "^\\+\\+\\+ b/" "")
foreach(f ${CAIRO_PATCHED})
    list(FIND CAIRO_SOURCES ${CAIRO_SRC}/src/${f} i)
    if(i LESS 0)
        message(FATAL_ERROR "${f} is not a source of libs/cairo")
    endif()
    list(REMOVE_AT CAIRO_SOURCES ${i})
    list(APPEND CAIRO_SOURCES ${CAIRO_GEN}/${f})
endforeach()
list(TRANSFORM CAIRO_PATCHED PREPEND ${CAIRO_GEN}/)
add_custom_command(
    OUTPUT ${CAIRO_PATCHED}
    COMMAND ${CMAKE_CURRENT_SOURCE_DIR}/tools/patch-sources.sh ${CAIRO_SRC}/src ${CAIRO_GEN} ${CAIRO_PATCH}
    DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tools/patch-sources.sh ${CAIRO_PATCH}
    COMMENT "Patching cairo"
)
add_library(tlcairo STATIC ${CAIRO_SOURCES})
target_compile_definitions(tlcairo PRIVATE HAVE_CONFIG_H CAIRO_NO_MUTEX)
# cairo passes its int_status and status enums for each other throughout
target_compile_options(tlcairo PRIVATE -Wno-implicit-enum-enum-cast)
target_include_directories(tlcairo PRIVATE ${CAIRO_GEN} ${CAIRO_SRC}/src ${MPLIB_LIBS_INCLUDE})
