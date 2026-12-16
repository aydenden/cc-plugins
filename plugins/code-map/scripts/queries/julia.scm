(module_definition name: (identifier) @module)
; using A / using A, B
(using_statement (identifier) @import)
(import_statement (identifier) @import)
; using A.B
(using_statement (import_path) @import)
(import_statement (import_path) @import)
; using A: f / import A.B: f
(using_statement (selected_import . [(identifier) (import_path)] @import))
(import_statement (selected_import . [(identifier) (import_path)] @import))
; include("x.jl")
(call_expression
  . (identifier) @_f
  (argument_list . (string_literal . (content) @import.path .) .)
  (#eq? @_f "include"))
