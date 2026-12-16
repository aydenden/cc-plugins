; import a.b, c as d
(import_statement name: (dotted_name) @import)
(import_statement name: (aliased_import name: (dotted_name) @import))

; from m import …  — the module itself, and each name as a possible submodule
(import_from_statement module_name: (_) @import)
(import_from_statement module_name: (_) @import name: (dotted_name) @import.member)
(import_from_statement module_name: (_) @import name: (aliased_import name: (dotted_name) @import.member))
