/* kpse_shim.c: the parts of the kpathsea API LuaTeX uses, on top of the
 * engines' file lookup (common/kpathsea/kpfind.cpp).
 *
 * There is no texmf tree and no texmf.cnf in the worker: a file is found in
 * the project, in the output folder, or fetched by name from the TeX Live
 * endpoint (kpse_find_file). Variables are a fixed table; search paths are
 * the folders the worker has. The Lua `kpse' library (lkpselib.c) and its
 * instances (kpse.new) all use the one default instance. */
#include <kpathsea/config.h>
#include <kpathsea/absolute.h>
#include <kpathsea/c-ctype.h>
#include <kpathsea/expand.h>
#include <kpathsea/magstep.h>
#include <kpathsea/pathsearch.h>
#include <kpathsea/progname.h>
#include <kpathsea/proginit.h>
#include <kpathsea/readable.h>
#include <kpathsea/str-list.h>
#include <kpathsea/tex-file.h>
#include <kpathsea/tex-glyph.h>
#include <kpathsea/tex-make.h>
#include <kpathsea/variable.h>
#include <kpathsea/version.h>
#include <sys/stat.h>

kpathsea_instance kpse_def_inst;
kpathsea kpse_def = &kpse_def_inst;

/* common/kpathsea/kpfind.cpp; kpathsea's own kpse_find_pk is a macro for
 * kpse_find_glyph. */
#undef kpse_find_pk
extern char *kpse_find_pk(const char *fontname, unsigned int dpi);

/* Where luaotfload and LuaTeX keep caches; MEMFS, so they last as long as
 * the worker. */
#define STELLAR_TEXMFVAR "/tex/texmf-var"

static const struct {
    const char *name;
    const char *value;
} variables[] = {
    {"TEXMFVAR", STELLAR_TEXMFVAR},
    {"TEXMFSYSVAR", STELLAR_TEXMFVAR},
    {"TEXMFCACHE", STELLAR_TEXMFVAR},
    {"TEXMFHOME", "/tex/texmf-home"},
    {"TEXMFLOCAL", "/tex"},
    {"TEXMFDIST", "/tex"},
    {"TEXMFMAIN", "/tex"},
    {"TEXMF", "/tex"},
    {"TEXMFDOTDIR", "."},
    {"SELFAUTOLOC", "/"},
    {"SELFAUTODIR", "/"},
    {"SELFAUTOPARENT", "/"},
    {"engine", "luatex"},
    {"progname", "lualatex"},
    {"openout_any", "p"},
    {"openin_any", "a"},
    {"shell_escape", "f"},
    {"max_print_line", "79"},
    {"error_line", "79"},
    {"half_error_line", "50"},
};

string kpathsea_var_value(kpathsea kpse, const_string var)
{
    size_t i;
    const char *env;
    (void) kpse;
    if (var == NULL)
        return NULL;
    if (*var == '$')
        var++;
    env = getenv(var);
    if (env != NULL)
        return xstrdup(env);
    for (i = 0; i < sizeof(variables) / sizeof(variables[0]); i++) {
        if (strcmp(var, variables[i].name) == 0)
            return xstrdup(variables[i].value);
    }
    return NULL;
}

string kpse_var_value(const_string var)
{
    return kpathsea_var_value(kpse_def, var);
}

/* $VAR and ${VAR}; an unknown variable expands to nothing, as in kpathsea. */
string kpathsea_var_expand(kpathsea kpse, const_string src)
{
    size_t cap = strlen(src) + 64, len = 0;
    string out = (string) xmalloc(cap);
    const_string s = src;
    while (*s) {
        const_string piece = s;
        size_t piece_len = 1;
        string value = NULL;
        if (*s == '$') {
            const_string start = s + 1, end;
            if (*start == '{') {
                start++;
                end = strchr(start, '}');
                if (end == NULL)
                    end = start + strlen(start);
                s = *end ? end + 1 : end;
            } else {
                end = start;
                while (ISALNUM(*end) || *end == '_')
                    end++;
                s = end;
            }
            {
                string name = (string) xmalloc((size_t) (end - start) + 1);
                memcpy(name, start, (size_t) (end - start));
                name[end - start] = 0;
                value = kpathsea_var_value(kpse, name);
                free(name);
            }
            piece = value ? value : "";
            piece_len = strlen(piece);
        } else {
            s++;
        }
        if (len + piece_len + 1 > cap) {
            cap = (len + piece_len + 1) * 2;
            out = (string) xrealloc(out, cap);
        }
        memcpy(out + len, piece, piece_len);
        len += piece_len;
        free(value);
    }
    out[len] = 0;
    return out;
}

string kpse_var_expand(const_string src)
{
    return kpathsea_var_expand(kpse_def, src);
}

/* {a,b} alternatives are not expanded: no TeX Live path uses them here. */
string kpathsea_brace_expand(kpathsea kpse, const_string path)
{
    return kpathsea_var_expand(kpse, path);
}

string kpse_brace_expand(const_string path)
{
    return kpathsea_brace_expand(kpse_def, path);
}

/* The folders of `path' that exist, `:'-separated; `!!' and a trailing
 * `//' are dropped. */
string kpathsea_path_expand(kpathsea kpse, const_string path)
{
    string expanded = kpathsea_var_expand(kpse, path);
    size_t cap = strlen(expanded) + 2, len = 0;
    string out = (string) xmalloc(cap);
    char *save = NULL, *elt;
    out[0] = 0;
    for (elt = strtok_r(expanded, ":;", &save); elt; elt = strtok_r(NULL, ":;", &save)) {
        struct stat st;
        size_t el;
        while (elt[0] == '!' && elt[1] == '!')
            elt += 2;
        el = strlen(elt);
        while (el > 1 && elt[el - 1] == '/')
            elt[--el] = 0;
        if (el == 0 || stat(elt, &st) != 0 || !S_ISDIR(st.st_mode))
            continue;
        if (len)
            out[len++] = ':';
        memcpy(out + len, elt, el);
        len += el;
        out[len] = 0;
    }
    free(expanded);
    return out;
}

string kpse_path_expand(const_string path)
{
    return kpathsea_path_expand(kpse_def, path);
}

string kpathsea_readable_file(kpathsea kpse, string name)
{
    struct stat st;
    (void) kpse;
    if (name != NULL && stat(name, &st) == 0 && S_ISREG(st.st_mode))
        return name;
    return NULL;
}

string kpse_readable_file(string name)
{
    return kpathsea_readable_file(kpse_def, name);
}

string kpathsea_selfdir(kpathsea kpse, const_string argv0)
{
    (void) kpse;
    (void) argv0;
    return xstrdup("/");
}

string kpse_selfdir(const_string argv0)
{
    return kpathsea_selfdir(kpse_def, argv0);
}

string kpse_program_basename(const_string argv0)
{
    const_string base = xbasename(argv0);
    const_string dot = strrchr(base, '.');
    size_t len = dot ? (size_t) (dot - base) : strlen(base);
    string ret = (string) xmalloc(len + 1);
    memcpy(ret, base, len);
    ret[len] = 0;
    return ret;
}

void kpathsea_set_program_name(kpathsea kpse, const_string argv0, const_string progname)
{
    kpse->invocation_name = xstrdup(argv0);
    kpse->invocation_short_name = kpse_program_basename(argv0);
    kpse->program_name = xstrdup(progname ? progname : kpse->invocation_short_name);
    xputenv("progname", kpse->program_name);
}

void kpse_set_program_name(const_string argv0, const_string progname)
{
    kpathsea_set_program_name(kpse_def, argv0, progname);
}

void kpathsea_reset_program_name(kpathsea kpse, const_string progname)
{
    kpse->program_name = xstrdup(progname);
    xputenv("progname", kpse->program_name);
}

void kpse_reset_program_name(const_string progname)
{
    kpathsea_reset_program_name(kpse_def, progname);
}

void kpathsea_init_prog(kpathsea kpse, const_string prefix, unsigned dpi, const_string mode, const_string fallback)
{
    (void) kpse, (void) prefix, (void) dpi, (void) mode, (void) fallback;
}

void kpse_init_prog(const_string prefix, unsigned dpi, const_string mode, const_string fallback)
{
    kpathsea_init_prog(kpse_def, prefix, dpi, mode, fallback);
}

void kpathsea_set_program_enabled(kpathsea kpse, kpse_file_format_type fmt, boolean value, kpse_src_type level)
{
    (void) kpse, (void) fmt, (void) value, (void) level;
}

void kpse_set_program_enabled(kpse_file_format_type fmt, boolean value, kpse_src_type level)
{
    (void) fmt, (void) value, (void) level;
}

void kpathsea_maketex_option(kpathsea kpse, const_string fmtname, boolean value)
{
    (void) kpse, (void) fmtname, (void) value;
}

void kpse_maketex_option(const_string fmtname, boolean value)
{
    (void) fmtname, (void) value;
}

/* Names the Lua kpse library shows; the path is what kpse_find_file
 * searches: the project, then the endpoint. */
const_string kpathsea_init_format(kpathsea kpse, kpse_file_format_type format)
{
    kpse_format_info_type *info = &kpse->format_info[format];
    if (info->path == NULL) {
        info->type = "";
        info->path = ".:" STELLAR_TEXMFVAR;
    }
    return info->path;
}

const_string kpse_init_format(kpse_file_format_type format)
{
    return kpathsea_init_format(kpse_def, format);
}

/* LuaTeX's kpse_find_file (renamed by CMakeLists.txt). An absolute name is
 * looked up on disk each time, as kpathsea does: LuaTeX looks for every
 * input file in the output folder first (find_in_output_directory), and
 * the shared lookup would remember that main.aux was missing at
 * \begin{document} when LaTeX reads it back at \end{document}. */
#undef kpse_find_file
extern char *kpse_find_file(const char *name, kpse_file_format_type format, boolean must_exist);

string luatexwasm_find_file(const_string name, kpse_file_format_type format, boolean must_exist)
{
    struct stat st;
    if (name == NULL)
        return NULL;
    if (name[0] == '/') {
        if (stat(name, &st) == 0 && S_ISREG(st.st_mode))
            return xstrdup(name);
        if (format == kpse_tex_format && find_suffix(xbasename(name)) == NULL) {
            string with_suffix = concat(name, ".tex");
            if (stat(with_suffix, &st) == 0 && S_ISREG(st.st_mode))
                return with_suffix;
            free(with_suffix);
        }
        return NULL;
    }
    return kpse_find_file(name, format, must_exist);
}

string kpathsea_find_file(kpathsea kpse, const_string name, kpse_file_format_type format, boolean must_exist)
{
    (void) kpse;
    return luatexwasm_find_file(name, format, must_exist);
}

string *kpathsea_find_file_generic(kpathsea kpse, const_string name, kpse_file_format_type format, boolean must_exist, boolean all)
{
    string *ret = XTALLOC(2, string);
    (void) kpse, (void) all;
    ret[0] = luatexwasm_find_file(name, format, must_exist);
    ret[1] = NULL;
    return ret;
}

string kpathsea_path_search(kpathsea kpse, const_string path, const_string name, boolean must_exist)
{
    (void) kpse, (void) path, (void) must_exist;
    return kpathsea_readable_file(kpse, (string) name) ? xstrdup(name) : NULL;
}

string *kpathsea_all_path_search(kpathsea kpse, const_string path, const_string name)
{
    string *ret = XTALLOC(2, string);
    ret[0] = kpathsea_path_search(kpse, path, name, false);
    ret[1] = NULL;
    return ret;
}

string kpathsea_find_glyph(kpathsea kpse, const_string font_name, unsigned dpi, kpse_file_format_type format, kpse_glyph_file_type *glyph_file)
{
    string ret;
    (void) kpse;
    if (format == kpse_gf_format)
        return NULL;
    ret = kpse_find_pk(font_name, dpi);
    if (ret != NULL && glyph_file != NULL) {
        glyph_file->name = font_name;
        glyph_file->dpi = dpi;
        glyph_file->format = kpse_pk_format;
        glyph_file->source = kpse_glyph_source_normal;
    }
    return ret;
}

string kpse_find_glyph(const_string font_name, unsigned dpi, kpse_file_format_type format, kpse_glyph_file_type *glyph_file)
{
    return kpathsea_find_glyph(kpse_def, font_name, dpi, format, glyph_file);
}

boolean kpathsea_bitmap_tolerance(kpathsea kpse, double dpi1, double dpi2)
{
    unsigned tolerance = (unsigned) (dpi2 / 500.0) + 1;
    (void) kpse;
    return dpi1 >= dpi2 - tolerance && dpi1 <= dpi2 + tolerance;
}

boolean kpse_bitmap_tolerance(double dpi1, double dpi2)
{
    return kpathsea_bitmap_tolerance(kpse_def, dpi1, dpi2);
}

/* The worker is the sandbox: every name may be read and written. */
boolean kpathsea_in_name_ok(kpathsea kpse, const_string fname) { (void) kpse, (void) fname; return true; }
boolean kpathsea_out_name_ok(kpathsea kpse, const_string fname) { (void) kpse, (void) fname; return true; }
boolean kpathsea_in_name_ok_silent_extended(kpathsea kpse, const_string fname) { (void) kpse, (void) fname; return true; }
boolean kpathsea_out_name_ok_silent_extended(kpathsea kpse, const_string fname) { (void) kpse, (void) fname; return true; }
boolean kpse_in_name_ok(const_string fname) { (void) fname; return true; }
boolean kpse_out_name_ok(const_string fname) { (void) fname; return true; }
boolean kpse_in_name_ok_silent_extended(const_string fname) { (void) fname; return true; }
boolean kpse_out_name_ok_silent_extended(const_string fname) { (void) fname; return true; }

/* texmf.cnf lines given with --cnf-line: kept as environment variables. */
void kpathsea_cnf_line_env_progname(kpathsea kpse, string l)
{
    char *eq = strchr(l, '=');
    (void) kpse;
    if (eq != NULL) {
        string name = (string) xmalloc((size_t) (eq - l) + 1);
        memcpy(name, l, (size_t) (eq - l));
        name[eq - l] = 0;
        xputenv(name, eq + 1);
        free(name);
    }
}

/* Creates the folders of `path`. A file TeX writes into a folder of the
 * output directory, such as chapters/intro.aux for \include{chapters/intro},
 * needs that folder in /output: pdfTeX and XeTeX create it
 * (common/web2c/lib/openclose.c), TeX Live's LuaTeX doesn't. */
static void make_parent_folders(const char *path)
{
    char *copy = xstrdup(path);
    struct stat st;
    for (char *slash = strchr(copy + 1, '/'); slash; slash = strchr(slash + 1, '/')) {
        *slash = '\0';
        if (stat(copy, &st) != 0)
            mkdir(copy, 0755);
        *slash = '/';
    }
    free(copy);
}

/* kpathsea logs these with KPSE_DEBUG_FOPEN; there is no debug output.
 * kpathsea/debug.h maps fopen and fclose to them, so every file LuaTeX
 * opens comes here; one opened for writing gets its folders first. */
#undef fopen
#undef fclose
FILE *kpse_fopen_trace(const_string filename, const_string mode)
{
    if (filename && (mode[0] == 'w' || mode[0] == 'a'))
        make_parent_folders(filename);
    return fopen(filename, mode);
}

int kpse_fclose_trace(FILE *f)
{
    return fclose(f);
}

kpathsea kpathsea_new(void)
{
    return kpse_def;
}

void kpathsea_finish(kpathsea kpse)
{
    (void) kpse;
}

string kpathsea_make_tex(kpathsea kpse, kpse_file_format_type format, const_string base)
{
    (void) kpse, (void) format, (void) base;
    return NULL;
}

string kpse_make_tex(kpse_file_format_type format, const_string base)
{
    (void) format, (void) base;
    return NULL;
}
