/* luatexwasm.c: runs LuaTeX as one compile pass of the controller
 * (common/web2c/controller), the counterpart of _compile() in
 * common/web2c/texmfmp.c for pdfTeX and XeTeX.
 *
 * Each pass starts from the heap the worker had after startup (pre.js
 * restores it), so LuaTeX initialises as a fresh process would: parse a
 * command line, start Lua, load the format, typeset. exit() and uexit() jump
 * back here instead of ending the worker. */
#include "ptexlib.h"
#include "lua/luatex-api.h"
#include <setjmp.h>

#include "fontnames_lua.h" /* lua/fontnames.lua, embedded by CMakeLists.txt */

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
        lua_initialize(n, args);
        run_startup_lua();
        main_body();
    }
    bootstrapcmd = NULL;
    return exit_code;
}
