; a string ending in .zig is a file; any other is a package or std
(builtin_function
  (builtin_identifier) @_fn
  (arguments . (string (string_content) @import.path) .)
  (#eq? @_fn "@import")
  (#match? @import.path "\\.zig$"))

(builtin_function
  (builtin_identifier) @_fn
  (arguments . (string (string_content) @import) .)
  (#eq? @_fn "@import")
  (#not-match? @import "\\.zig$"))
