# Turns a TeX Live autoheader template (c-auto.in) into the header configure
# would write for Emscripten: every HAVE_* the libc provides is defined.
#
#   python3 gen_cauto.py <c-auto.in> <c-auto.h> <version-suffix>
import re
import sys

src, dst, version = sys.argv[1], sys.argv[2], sys.argv[3]
missing = {
    'HAVE_APPLICATIONSERVICES', 'HAVE_LIBFONTCONFIG', 'HAVE_LIBPOSIX',
    'HAVE_MINIX_CONFIG_H', 'HAVE_NDIR_H', 'HAVE_SYS_NDIR_H', 'HAVE_SYS_DIR_H',
    'HAVE_OBJECT_INITCMD_CONST_CHARP', 'HAVE_WINDOWS_H', 'HAVE_CXX11',
    'HAVE_IOSTREAM', 'HAVE_STRUCT_STAT_ST_MTIM', 'HAVE_SYS_TIMEB_H', 'HAVE_FTIME',
}
values = {
    'SIZEOF_INT': '4', 'SIZEOF_LONG': '4', 'SIZEOF_OFF_T': '8',
    'SIZEOF_VOID_P': '4', 'STDC_HEADERS': '1', 'RETSIGTYPE': 'void',
    'EDITOR': '"vi +%d %s"',
    # No mktex* scripts in the worker.
    'MAKE_TEX_FMT_BY_DEFAULT': '0', 'MAKE_TEX_MF_BY_DEFAULT': '0',
    'MAKE_TEX_PK_BY_DEFAULT': '0', 'MAKE_TEX_TEX_BY_DEFAULT': '0',
    'MAKE_TEX_TFM_BY_DEFAULT': '0', 'MAKE_OMEGA_OCP_BY_DEFAULT': '0',
    'MAKE_OMEGA_OFM_BY_DEFAULT': '0',
}
out = []
for line in open(src):
    m = re.match(r'#\s*undef\s+(\w+)', line)
    if m:
        name = m.group(1)
        if name in values:
            line = '#define %s %s\n' % (name, values[name])
        elif name.startswith('HAVE_') and name not in missing:
            line = '#define %s 1\n' % name
    out.append(line.replace('REPLACE-WITH-WEB2CVERSION', version))
open(dst, 'w').write(''.join(out))
