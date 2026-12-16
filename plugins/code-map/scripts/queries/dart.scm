; import / export / part and each branch of a conditional import all carry a `uri`.
; A uri with a package: or dart: scheme is a module name, any other is a file path.
; The captured node is the quoted string literal; the grammar has no inner content node.
(uri (string_literal) @import
  (#match? @import "^['\"](package|dart):"))

(uri (string_literal) @import.path
  (#not-match? @import.path "^['\"](package|dart):"))
