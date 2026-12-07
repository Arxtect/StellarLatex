/* stubs.c: Lua libraries LuaTeX opens that the wasm build leaves out.
 *
 * - socket: no sockets in a browser worker; LuaTeX only opens it when
 *   shell escape is unrestricted, which the worker never enables.
 * - ffi: luaffi generates machine code (x86/ARM) at run time.
 *
 * ffi is an empty table, because luatex-core.lua requires it (to empty it)
 * unless shell escape is unrestricted. zip (zziplib) and fontloader
 * (FontForge) are built as in TeX Live. */
#include "ptexlib.h"
#include "lua/luatex-api.h"

int luaopen_ffi(lua_State *L)
{
    lua_newtable(L);
    return 1;
}

int luaopen_socket_core(lua_State *L)
{
    lua_newtable(L);
    return 1;
}
