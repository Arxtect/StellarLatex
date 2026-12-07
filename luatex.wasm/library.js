mergeInto(LibraryManager.library, {
  kpse_find_file_js: function(nameptr, format, mustexist) {
    return kpse_find_file_impl(nameptr, format, mustexist);
  },
  kpse_find_pk_js: function(nameptr, dpi) {
    return kpse_find_pk_impl(nameptr, dpi);
  },
  prepareExecutionContext_js: function() {
    return prepareExecutionContext();
  },
  wasm_fmt_snapshot_js: function(ranges, nranges, end) {
    saveFormatSnapshot(ranges, nranges, end);
  },
  wasm_fmt_drop_js: function() {
    self.fmtsnap = null;
  },
  wasm_path_kind_js: function(path) {
    return wasmPathKind(UTF8ToString(path));
  }
});

