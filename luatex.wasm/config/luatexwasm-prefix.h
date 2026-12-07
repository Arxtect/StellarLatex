/* Included before every LuaTeX source file (-include).
 *
 * LuaTeX runs as one compile pass inside a long-lived worker, so exit() from
 * TeX, Lua (os.exit) or a library must not end the process: it jumps back to
 * _compile() (luatexwasm.c), like uexit() does for pdfTeX and XeTeX
 * (common/w2c/config.h). <stdlib.h> is included first so its declaration of
 * exit() is not rewritten. */
#ifndef LUATEXWASM_PREFIX_H
#define LUATEXWASM_PREFIX_H
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>

#ifdef __cplusplus
extern "C"
#endif
    __attribute__((noreturn)) void
    uexitbody(int type, int code, const char *file, int line);

#define LUATEXWASM_EXIT_TAG 0x83726003 /* EXIT_TAG in common/w2c/config.h */
#define exit(code) uexitbody(LUATEXWASM_EXIT_TAG, (code), __FILE__, __LINE__)
#endif
