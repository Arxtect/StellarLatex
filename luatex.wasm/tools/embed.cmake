# Writes a file's bytes into a C header as a NUL-terminated array.
#
#   cmake -DIN=<file> -DOUT=<header> -DNAME=<identifier> -P embed.cmake
file(READ "${IN}" hex HEX)
string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," hex "${hex}")
file(WRITE "${OUT}" "/* Generated from ${IN} by embed.cmake. */\nstatic const char ${NAME}[] = {${hex}0x00};\n")
