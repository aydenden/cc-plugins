(namespace_definition name: (namespace_name) @module)

; use A\B\C;  — prefix and name are captured apart so a leading `\` stays out of the specifier
(namespace_use_declaration
  (namespace_use_clause (qualified_name prefix: (namespace_name) @import . (name) @import.member)))
; use A;  — the first name only, an alias is the second
(namespace_use_declaration (namespace_use_clause . (name) @import))
; use A\B\{C, D as E};
(namespace_use_declaration
  (namespace_name) @import
  body: (namespace_use_group (namespace_use_clause . (name) @import.member)))

; require/include of one plain string literal, bare or parenthesised; a literal
; with interpolation or concatenation is not a single path
(require_expression
  [
    (string . (string_content) @import.path .)
    (encapsed_string . (string_content) @import.path .)
    (parenthesized_expression [
      (string . (string_content) @import.path .)
      (encapsed_string . (string_content) @import.path .)
    ])
  ])
(require_once_expression
  [
    (string . (string_content) @import.path .)
    (encapsed_string . (string_content) @import.path .)
    (parenthesized_expression [
      (string . (string_content) @import.path .)
      (encapsed_string . (string_content) @import.path .)
    ])
  ])
(include_expression
  [
    (string . (string_content) @import.path .)
    (encapsed_string . (string_content) @import.path .)
    (parenthesized_expression [
      (string . (string_content) @import.path .)
      (encapsed_string . (string_content) @import.path .)
    ])
  ])
(include_once_expression
  [
    (string . (string_content) @import.path .)
    (encapsed_string . (string_content) @import.path .)
    (parenthesized_expression [
      (string . (string_content) @import.path .)
      (encapsed_string . (string_content) @import.path .)
    ])
  ])
