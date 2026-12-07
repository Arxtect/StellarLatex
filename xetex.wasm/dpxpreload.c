/* Preloads xdvipdfmx's font map into the format snapshot.

   xdvipdfmx (the prebuilt libdvi.a) turns the XDV into a PDF once per
   compile, and starts by parsing the 46,000 lines of pdftex.map, the first
   map its configuration names: ~75 ms, a fifth of a small XeTeX recompile.
   The first pass now parses it before the format snapshot (see texmfmp.c),
   so every later compile finds the map table already in memory.

   The calls into libdvi's map table are wrapped at link time (wasm-ld
   --wrap, see CMakeLists.txt). xdvipdfmx starts with pdf_init_fontmaps(),
   then loads the maps its configuration lists. While the preloaded table
   is unconfirmed, the init keeps it, and loading pdftex.map, if it is the
   same file, is skipped. Anything else first (another map, a lookup, a
   special) discards the preloaded table and does what it would have done
   on an empty one. The preload gives up on any warning or subfont entry,
   so nothing that would have been printed is lost.
*/
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include <kpathsea/kpathsea.h>

typedef struct fontmap_rec fontmap_rec;

void __real_pdf_init_fontmaps(void);
void __real_pdf_close_fontmaps(void);
int __real_pdf_load_fontmap_file(const char *filename, int mode);
fontmap_rec *__real_pdf_lookup_fontmap_record(const char *kp);
fontmap_rec *__real_pdf_insert_native_fontmap_record(const char *filename, uint32_t index,
                                                     int layout_dir, int extend, int slant,
                                                     int embolden);
fontmap_rec *__real_pdf_insert_fontmap_record(const char *kp, const fontmap_rec *mrec);
int __real_pdf_append_fontmap_record(const char *kp, const fontmap_rec *mrec);
int __real_pdf_remove_fontmap_record(const char *kp);
char **__real_sfd_get_subfont_ids(const char *sfd_name, int *num_subfonts);
void __real_WARN(const char *fmt, ...);

#define FONTMAP_RMODE_REPLACE 0
#define PRELOADED_MAP "pdftex.map"

static enum {
  DPX_MAP_NONE,      /* libdvi's table is its own business */
  DPX_MAP_PRELOADED, /* table holds pdftex.map, xdvipdfmx not started */
  DPX_MAP_UNCONFIRMED /* xdvipdfmx started, hasn't loaded pdftex.map yet */
} state = DPX_MAP_NONE;
static char *preload_path;
static struct stat preload_stat;
static int preloading, preload_failed;

static char *map_path(void) {
  return kpse_find_file(PRELOADED_MAP, kpse_fontmap_format, 0);
}

/* Before the format snapshot. */
void dpx_preload_fontmap(void) {
  char *path;
  struct stat st;
  if (state != DPX_MAP_NONE)
    return;
  path = map_path();
  if (path == NULL || stat(path, &st) != 0) {
    free(path);
    return;
  }
  __real_pdf_init_fontmaps();
  preloading = 1;
  preload_failed = 0;
  if (__real_pdf_load_fontmap_file(PRELOADED_MAP, FONTMAP_RMODE_REPLACE) != 0)
    preload_failed = 1;
  preloading = 0;
  if (preload_failed) {
    __real_pdf_close_fontmaps();
    free(path);
    return;
  }
  free(preload_path);
  preload_path = path;
  preload_stat = st;
  state = DPX_MAP_PRELOADED;
}

/* Forget the preloaded table: from here on libdvi sees an empty one. */
static void discard(void) {
  if (state == DPX_MAP_UNCONFIRMED) {
    __real_pdf_close_fontmaps();
    __real_pdf_init_fontmaps();
  }
  state = DPX_MAP_NONE;
}

void __wrap_pdf_init_fontmaps(void) {
  if (state == DPX_MAP_PRELOADED) {
    state = DPX_MAP_UNCONFIRMED; /* keep the table */
    return;
  }
  if (state == DPX_MAP_UNCONFIRMED)
    __real_pdf_close_fontmaps();
  state = DPX_MAP_NONE;
  __real_pdf_init_fontmaps();
}

/* xdvipdfmx calls this once, when it is done. Memory is restored before the
   next compile, so the ~46,000 records aren't freed one by one; a later
   pdf_init_fontmaps() starts a new table either way. */
void __wrap_pdf_close_fontmaps(void) {
  state = DPX_MAP_NONE;
}

int __wrap_pdf_load_fontmap_file(const char *filename, int mode) {
  if (state == DPX_MAP_UNCONFIRMED) {
    if (strcmp(filename, PRELOADED_MAP) == 0) {
      /* the same lookup the real load makes, so its side effects stay */
      char *path = map_path();
      struct stat st;
      int same = path != NULL && strcmp(path, preload_path) == 0 &&
                 stat(path, &st) == 0 && st.st_size == preload_stat.st_size &&
                 st.st_mtim.tv_sec == preload_stat.st_mtim.tv_sec &&
                 st.st_mtim.tv_nsec == preload_stat.st_mtim.tv_nsec;
      free(path);
      if (same) {
        state = DPX_MAP_NONE; /* loaded before the snapshot */
        return 0;
      }
    }
    discard();
  }
  return __real_pdf_load_fontmap_file(filename, mode);
}

fontmap_rec *__wrap_pdf_lookup_fontmap_record(const char *kp) {
  if (state == DPX_MAP_UNCONFIRMED)
    discard();
  return __real_pdf_lookup_fontmap_record(kp);
}

fontmap_rec *__wrap_pdf_insert_native_fontmap_record(const char *filename, uint32_t index,
                                                     int layout_dir, int extend, int slant,
                                                     int embolden) {
  if (state == DPX_MAP_UNCONFIRMED)
    discard();
  return __real_pdf_insert_native_fontmap_record(filename, index, layout_dir, extend,
                                                 slant, embolden);
}

fontmap_rec *__wrap_pdf_insert_fontmap_record(const char *kp, const fontmap_rec *mrec) {
  if (state == DPX_MAP_UNCONFIRMED)
    discard();
  return __real_pdf_insert_fontmap_record(kp, mrec);
}

int __wrap_pdf_append_fontmap_record(const char *kp, const fontmap_rec *mrec) {
  if (state == DPX_MAP_UNCONFIRMED)
    discard();
  return __real_pdf_append_fontmap_record(kp, mrec);
}

int __wrap_pdf_remove_fontmap_record(const char *kp) {
  if (state == DPX_MAP_UNCONFIRMED)
    discard();
  return __real_pdf_remove_fontmap_record(kp);
}

char **__wrap_sfd_get_subfont_ids(const char *sfd_name, int *num_subfonts) {
  if (preloading)
    preload_failed = 1; /* reads an .sfd file: leave the map to xdvipdfmx */
  return __real_sfd_get_subfont_ids(sfd_name, num_subfonts);
}

/* WARN is variadic: format here, print through the real one (same prefix
   and line breaks). */
void __wrap_WARN(const char *fmt, ...) {
  va_list ap;
  char *buf;
  int n;
  if (preloading) {
    preload_failed = 1;
    return;
  }
  va_start(ap, fmt);
  n = vsnprintf(NULL, 0, fmt, ap);
  va_end(ap);
  if (n < 0)
    return;
  buf = malloc((size_t)n + 1);
  if (buf == NULL)
    return;
  va_start(ap, fmt);
  vsnprintf(buf, (size_t)n + 1, fmt, ap);
  va_end(ap);
  __real_WARN("%s", buf);
  free(buf);
}
