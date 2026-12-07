/* common_compat.c: what the shared code (common/) expects of an engine's
 * kpathsea, for LuaTeX, whose kpathsea (src/kpse_shim.c) keeps the program
 * name in its instance. Built without the TeX Live headers, where
 * kpse_program_name is a macro. */
char *kpse_program_name = "makeindex";
