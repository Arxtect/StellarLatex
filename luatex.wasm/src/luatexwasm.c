/* luatexwasm.c: runs LuaTeX as one compile pass of the controller
 * (common/web2c/controller), the counterpart of _compile() in
 * common/web2c/texmfmp.c for pdfTeX and XeTeX.
 *
 * The first pass of a worker starts from the heap the worker had after
 * startup (pre.js restores it) and initialises as a fresh process would:
 * parse a command line, start Lua, load the format. Right after the format
 * is loaded it saves memory (the format snapshot, as texmfmp.c does for
 * pdfTeX and XeTeX); later passes start from that copy and go on from
 * there. exit() and uexit() jump back here instead of ending the worker. */
#include "ptexlib.h"
#include "lua/luatex-api.h"
#include <setjmp.h>
#include <stdint.h>
#include <sys/stat.h>
#include <unistd.h>

#include "fontnames_lua.h" /* lua/fontnames.lua, embedded by CMakeLists.txt */

/* Format snapshot (pre.js, common/kpathsea/kpfind.cpp). */
extern void wasm_fmt_snapshot_js(const unsigned *ranges, int nranges, unsigned end);
extern void wasm_fmt_drop_js(void);
extern void kpse_wasm_new_pass(void);
extern void kpse_wasm_snapshot(void (*take)(void));
extern int wasm_ran_tools; /* bibtex or makeindex ran in this compile */

/* Set by the controller: the main file name, or "*lualatex.ini" to dump
 * the format. */
const char *bootstrapcmd;
jmp_buf jmpenv;
int exit_code;

#define UEXIT_TAG 0x83726001
#define ABORT_TAG 0x83726002
#define EXIT_TAG 0x83726003
#define STOP_TAG 0x83726004

void uexitbody(int type, int code, const char *file, int line)
{
    const char *where = strstr(file, "luatexdir");
    if (where == NULL)
        where = strstr(file, "common");
    if (where == NULL)
        where = file;
    switch (type) {
    case UEXIT_TAG:
        if (code != 0)
            fprintf(stderr, "[WASM ENGINE] uexit(%d)@%s:%d\n", code, where, line);
        break;
    case ABORT_TAG:
        fprintf(stderr, "! Error: Call abort():\nAt %s:%d\n\n", where, line);
        code = 0x401;
        break;
    case EXIT_TAG:
        if (code != 0)
            fprintf(stderr, "! Error: Call exit(%d):\nAt %s:%d\n\n", code, where, line);
        break;
    case STOP_TAG:
        if (code != 0)
            fprintf(stderr, "! Error: Compile engine stop(%d):\nAt %s:%d\n\n", code, where, line);
        break;
    default:
        fprintf(stderr, "! Error: Call uexitbody() for unknown tag\n");
        code = 0x402;
        break;
    }
    fflush(stdout);
    fflush(stderr);
    exit_code = code;
    longjmp(jmpenv, 1);
}

/* texk/web2c/lib/uexit.c */
void uexit(int unix_code)
{
    uexitbody(UEXIT_TAG, unix_code, "luatex", 0);
}

/* texk/web2c/lib (texmfmp.c, openclose.c, usage.c): the parts LuaTeX
 * uses. There is no -recorder. */
string output_directory;
string fullnameoffile;
boolean recorder_enabled;

void recorder_change_filename(string new_name) { (void) new_name; }
void recorder_record_input(const_string name) { (void) name; }
void recorder_record_output(const_string name) { (void) name; }

void close_file(FILE *f)
{
    if (f != NULL)
        fclose(f);
}

void usagehelp(const_string *message, const_string bug_email)
{
    (void) bug_email;
    while (message != NULL && *message != NULL)
        fprintf(stdout, "%s\n", *message++);
    uexit(0);
}

/* The array sizes texmf.cnf gives LuaTeX in TeX Live (and the other
 * engines here, common/kpathsea/kpathsea.c). */
void setupboundvariable(integer *var, const_string var_name, integer dflt)
{
    static const struct {
        const char *name;
        integer value;
    } bounds[] = {
        {"max_strings", 500000}, {"strings_free", 100}, {"buf_size", 200000},
        {"nest_size", 500},      {"max_in_open", 15},   {"param_size", 10000},
        {"save_size", 100000},   {"stack_size", 5000},  {"dvi_buf_size", 16384},
        {"error_line", 79},      {"half_error_line", 50}, {"max_print_line", 79},
        {"hash_extra", 600000},  {"expand_depth", 10000}, {"pk_dpi", 72},
    };
    size_t i;
    *var = dflt;
    for (i = 0; i < sizeof(bounds) / sizeof(bounds[0]); i++) {
        if (strcmp(var_name, bounds[i].name) == 0) {
            *var = bounds[i].value;
            return;
        }
    }
}

/* Lua code that adapts TeX Live's Lua packages to the worker, run once the
 * Lua state exists and before any TeX code. */
static void run_startup_lua(void)
{
    if (luaL_loadbuffer(Luas, fontnames_lua, sizeof(fontnames_lua) - 1, "=fontnames.lua") != 0
        || lua_pcall(Luas, 0, 0, 0) != 0) {
        fprintf(stderr, "fontnames.lua: %s\n", lua_tostring(Luas, -1));
        lua_pop(Luas, 1);
    }
}

/* The format snapshot. pre.js restores it only for the main file it was
 * saved with: the command line, main file included, is read before the
 * format is loaded. */
#define SNAPSHOT_MARK 314159
static int snapshot_mark; /* SNAPSHOT_MARK in the snapshot's memory only */
static char snap_fmt_path[1024]; /* the format the snapshot holds */
static struct stat snap_fmt_stat;
/* argc as lua_initialize left it: topenin consumes the command line once
 * (sets argc to 0), and a reload reads it again. */
static int command_line_argc;

/* Would open_fmt_file open the snapshot's format? The same lookup (a format
 * in /output or the project still wins), the same file. */
static int snapshot_format_current(void)
{
    struct stat st;
    char *path = luatexwasm_find_file(TEX_format_default, kpse_fmt_format, true);
    int same = path != NULL && strcmp(path, snap_fmt_path) == 0 && stat(path, &st) == 0
        && st.st_size == snap_fmt_stat.st_size
        && st.st_mtim.tv_sec == snap_fmt_stat.st_mtim.tv_sec
        && st.st_mtim.tv_nsec == snap_fmt_stat.st_mtim.tv_nsec;
    free(path);
    return same;
}

static void take_snapshot(void)
{
    fflush(stdout);
    fflush(stderr);
    snapshot_mark = SNAPSHOT_MARK;
    wasm_fmt_snapshot_js(NULL, 0, (unsigned) (uintptr_t) sbrk(0));
    snapshot_mark = 0;
}

/* Right after load_fmt_file, in a pass that may save the snapshot. */
static void save_snapshot(void)
{
    const char *path = fullnameoffile; /* set by the format's lookup */
    if (path == NULL || strlen(path) >= sizeof(snap_fmt_path) || stat(path, &snap_fmt_stat) != 0)
        return;
    strcpy(snap_fmt_path, path);
    kpse_wasm_snapshot(take_snapshot);
}

enum pass_start { FRESH, RESUMED, RELOAD };

/* main_body() of tex/mainbody.c (TeX Live 2025-11-12) with the snapshot.
 * FRESH: a pass from the startup image, which saves the snapshot after the
 * format is loaded unless it is a format build or bibtex or makeindex ran
 * in this memory. RESUMED: memory is the snapshot; print what a fresh pass
 * prints before the format, and go on from there. RELOAD: memory is the
 * snapshot but the format changed; load it here, keeping the snapshot's
 * Lua state (set up before any format), and save nothing. */
static void luatexwasm_main_body(enum pass_start start)
{
    static char pdftex_map[] = "pdftex.map";
    if (start == RESUMED) {
        int ident = format_ident;
        history = fatal_error_stop;
        t_open_out();
        format_ident = 0; /* a fresh pass has no format yet at the banner */
        print_banner(luatex_version_string);
        format_ident = ident;
    } else {
        int may_snapshot = start == FRESH && !ini_version && !wasm_ran_tools;
        int bad = main_initialize();
        if (start == RELOAD && !ini_version)
            format_ident = 0;
        history = fatal_error_stop;
        t_open_out();
        if (!luainit)
            tracefilenames = true;
        if (bad > 0)
            goto FINAL_END;
        print_banner(luatex_version_string);
        initialize_inputstack();
        if (buffer[iloc] == '*')
            incr(iloc);
        if ((format_ident == 0) || (buffer[iloc] == '&') || dump_line) {
            char *fname = NULL;
            if (format_ident != 0 && !ini_version)
                initialize();
            if ((fname = open_fmt_file()) == NULL)
                goto FINAL_END;
            if (!load_fmt_file(fname)) {
                zwclose(fmt_file);
                goto FINAL_END;
            }
            zwclose(fmt_file);
            while ((iloc < ilimit) && (buffer[iloc] == ' '))
                incr(iloc);
            if (may_snapshot)
                save_snapshot();
        }
    }
    if (output_mode_option != 0)
        output_mode_par = output_mode_value;
    if (draft_mode_option != 0)
        draft_mode_par = draft_mode_value;
    pdf_init_map_file((char *) pdftex_map);
    if (end_line_char_inactive)
        decr(ilimit);
    else
        buffer[ilimit] = (packed_ASCII_code) end_line_char_par;
    fix_date_and_time();
    random_seed = (microseconds * 1000) + (epochseconds % 1000000);
    init_randoms(random_seed);
    initialize_math();
    fixup_selector(log_opened_global);
    check_texconfig_init();
    if ((iloc < ilimit) && (get_cat_code(cat_code_table_par, buffer[iloc]) != escape_cmd))
        start_input();
    text_dir_ptr = new_dir(0);
    history = spotless;
    synctexinitcommand();
    main_control();
    flush_node(text_dir_ptr);
    final_cleanup();
    close_files_and_terminate();
  FINAL_END:
    do_final_end();
}

int _compile(void)
{
    static char *args[16];
    int n = 0;
    int ini = bootstrapcmd != NULL && bootstrapcmd[0] == '*';
    args[n++] = "luatex";
    if (ini) {
        /* fmtutil: luahbtex -ini -jobname=lualatex -progname=lualatex lualatex.ini */
        args[n++] = "--ini";
        args[n++] = "--jobname=lualatex";
        args[n++] = "--progname=lualatex";
    } else {
        args[n++] = "--fmt=stellarlatexluatex";
        args[n++] = "--progname=lualatex";
    }
    args[n++] = "--interaction=nonstopmode";
    args[n++] = "--synctex=1";
    args[n++] = "--output-directory=/output";
    args[n++] = "--nosocket";
    args[n++] = (char *) (ini ? bootstrapcmd + 1 : bootstrapcmd);
    args[n] = NULL;
    exit_code = 0;
    if (setjmp(jmpenv) == 0) {
        if (snapshot_mark == SNAPSHOT_MARK) {
            snapshot_mark = 0;
            /* per-pass lookup state, as a fresh start has it */
            kpse_wasm_new_pass();
            if (snapshot_format_current()) {
                luatexwasm_main_body(RESUMED);
            } else {
                wasm_fmt_drop_js();
                snap_fmt_path[0] = 0;
                argc = command_line_argc;
                luatexwasm_main_body(RELOAD);
            }
        } else {
            lua_initialize(n, args);
            command_line_argc = argc;
            run_startup_lua();
            luatexwasm_main_body(FRESH);
        }
    }
    bootstrapcmd = NULL;
    return exit_code;
}
