; import a.b.C; / import static a.b.C.m;  — the anchor keeps wildcard imports out
(import_declaration (scoped_identifier) @import .)
; import a.b.*;
(import_declaration (scoped_identifier) @import (asterisk) @import.member)
