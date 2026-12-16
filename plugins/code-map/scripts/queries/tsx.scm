; same grammar family as typescript.scm
(import_statement source: (string (string_fragment) @import))
(export_statement source: (string (string_fragment) @import))
(import_statement "type" source: (string (string_fragment) @exclude))
(export_statement "type" source: (string (string_fragment) @exclude))
(call_expression
  function: (identifier) @_f
  arguments: (arguments . (string (string_fragment) @import))
  (#eq? @_f "require"))
(call_expression
  function: (import)
  arguments: (arguments . (string (string_fragment) @import)))
