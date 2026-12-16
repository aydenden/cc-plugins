; a relative source is a file path, anything else (a remapped package) is a name.
; The captured node is the quoted string; the grammar has no inner content node.
(import_directive source: (string) @import.path
  (#match? @import.path "^['\"]\\."))

(import_directive source: (string) @import
  (#not-match? @import "^['\"]\\."))
