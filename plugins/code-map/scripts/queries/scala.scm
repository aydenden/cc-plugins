; package a.b  — one package_identifier node spans the dotted name
(package_clause name: (package_identifier) @module)

; import paths are a flat run of identifier nodes, so each is an @import segment joined with '.'.
; The repetition is greedy, so a plain import yields its whole path in one match.
(import_declaration . (identifier) @import ("." . (identifier) @import)*)

; import a.b._ / a.b.* / a.b.{C, D => E}: the bare path above would also yield the package `a.b`;
; @exclude on its last segment drops that, and the members below carry the import instead
(import_declaration (identifier) @exclude . "." . [(namespace_wildcard) (namespace_selectors)])
(import_declaration . (identifier) @import ("." . (identifier) @import)* "." . (namespace_wildcard) @import.member)
(import_declaration . (identifier) @import ("." . (identifier) @import)* "." . (namespace_selectors (identifier) @import.member))
(import_declaration . (identifier) @import ("." . (identifier) @import)* "." . (namespace_selectors (arrow_renamed_identifier name: (identifier) @import.member)))
