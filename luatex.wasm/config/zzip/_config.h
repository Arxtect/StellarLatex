/* zzip/_config.h: what zziplib's configure (libs/zziplib in TeX Live)
   writes for Emscripten, with its ZZIP_ prefix. Not defined: _USE_MMAP,
   which TeX Live adds when <sys/mman.h> exists; on MEMFS mmap() only
   copies the file, so zziplib reads it instead. */
#ifndef _ZZIP__CONFIG_H
#define _ZZIP__CONFIG_H 1

#define ZZIP_HAVE_BYTESWAP_H 1
#define ZZIP_HAVE_DIRENT_H 1
#define ZZIP_HAVE_FNMATCH_H 1
#define ZZIP_HAVE_FSEEKO 1
#define ZZIP_HAVE_INTTYPES_H 1
#define ZZIP_HAVE_STDINT_H 1
#define ZZIP_HAVE_STDIO_H 1
#define ZZIP_HAVE_STDLIB_H 1
#define ZZIP_HAVE_STRCASECMP 1
#define ZZIP_HAVE_STRINGS_H 1
#define ZZIP_HAVE_STRING_H 1
#define ZZIP_HAVE_STRNDUP 1
#define ZZIP_HAVE_STRNLEN 1
#define ZZIP_HAVE_SYS_MMAN_H 1
#define ZZIP_HAVE_SYS_PARAM_H 1
#define ZZIP_HAVE_SYS_STAT_H 1
#define ZZIP_HAVE_SYS_TYPES_H 1
#define ZZIP_HAVE_UNISTD_H 1
#define ZZIP_HAVE_ZLIB_H 1

#define ZZIP_SIZEOF_SHORT 2
#define ZZIP_SIZEOF_INT 4
#define ZZIP_SIZEOF_LONG 4

/* off_t is 64 bits in Emscripten */
#ifndef _zzip_off64_t
#define _zzip_off64_t _zzip_off_t
#endif

#endif
