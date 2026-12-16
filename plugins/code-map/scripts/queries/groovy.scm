(groovy_package (qualified_name) @module)
; import a.b.C / import static a.b.C.m  — the anchor keeps wildcard and aliased imports to their own patterns
(groovy_import import: (qualified_name) @import .)
(groovy_import import: (qualified_name) @import import_alias: (identifier))
; import a.b.*
(groovy_import import: (qualified_name) @import (wildcard_import) @import.member)
