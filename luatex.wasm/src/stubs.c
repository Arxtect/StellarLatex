/* stubs.c: Lua libraries LuaTeX opens that the wasm build leaves out.
 *
 * - socket: no sockets in a browser worker; LuaTeX only opens it when
 *   shell escape is unrestricted, which the worker never enables.
 * - ffi: luaffi generates machine code (x86/ARM) at run time.
 * - fontloader: the FontForge-based loader; luaotfload reads fonts with
 *   its own Lua loader and harfbuzz.
 * - zip: zziplib; nothing in LaTeX uses it.
 *
 * zip leaves its global nil; ffi is an empty table, because luatex-core.lua
 * requires it (to empty it) unless shell escape is unrestricted. */
#include "ptexlib.h"
#include "lua/luatex-api.h"

int luaopen_ffi(lua_State *L)
{
    lua_newtable(L);
    return 1;
}

int luaopen_zip(lua_State *L)
{
    lua_pushnil(L);
    return 1;
}

int luaopen_socket_core(lua_State *L)
{
    lua_newtable(L);
    return 1;
}

/* fontloader: LuaTeX calls this directly and expects the table to be set
 * as a global by the function itself. */
int luaopen_ff(lua_State *L)
{
    (void) L;
    return 0;
}

/* What the backend asks of the fontloader (luafflib.c):
 * - which font of a .ttc collection has a PostScript name, when the font
 *   was loaded without a subfont index (luaotfload always gives one);
 * - a CFF version of a Type 1 font loaded as a wide (Unicode) font.
 * Without FontForge the first font of a collection is used, and such a
 * Type 1 font can't be embedded. */
int ff_get_ttc_index(char *ffname, char *psname)
{
    (void) ffname, (void) psname;
    return 0;
}

int ff_createcff(char *file, unsigned char **buf, int *bufsiz)
{
    formatted_warning("fontloader", "no Type 1 to CFF conversion in this build: '%s'", file);
    *buf = NULL;
    *bufsiz = 0;
    return 0;
}
