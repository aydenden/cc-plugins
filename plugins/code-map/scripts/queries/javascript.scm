(import_statement source: (string (string_fragment) @import))
(export_statement source: (string (string_fragment) @import))
(call_expression
  function: (identifier) @_f
  arguments: (arguments . (string (string_fragment) @import))
  (#eq? @_f "require"))
(call_expression
  function: (import)
  arguments: (arguments . (string (string_fragment) @import)))
