; using A.B; / using static A.B.C; / global using A.B; / using X = A.B;
; the anchor takes the last child, so an alias's own name is skipped
(using_directive [(identifier) (qualified_name)] @import .)

(namespace_declaration name: (_) @module)
(file_scoped_namespace_declaration name: (_) @module)
