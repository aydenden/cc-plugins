; import a.b.C  — the anchor keeps wildcard and aliased imports to their own patterns
(import_header (identifier) @import .)
(import_header (identifier) @import (import_alias))
; import a.b.*
(import_header (identifier) @import (wildcard_import) @import.member)
