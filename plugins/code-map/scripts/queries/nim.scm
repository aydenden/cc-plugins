; import a, b
(import_statement (expression_list (identifier) @import))

; import a/b  — the whole path is one infix_expression
(import_statement (expression_list (infix_expression operator: (operator) @_o right: (identifier)) @import)
  (#eq? @_o "/"))

; import a/b except x — the path sits directly under the statement
(import_statement (infix_expression operator: (operator) @_o right: (identifier)) @import
  (#eq? @_o "/"))

; import a as c / import a/b as c — `as` is an anonymous operator; the module is the left side
(import_statement (expression_list (infix_expression left: (_) @import operator: "as")))

; import std/[os, strutils]
(import_statement
  (expression_list
    (infix_expression left: (_) @import operator: (operator) @_o right: (array_construction (identifier) @import.member))
    (#eq? @_o "/")))

; from a/b import x
(import_from_statement module: [(identifier) (infix_expression)] @import)

; include x / include a/b / include "x.nim" — an include is a file
(include_statement (expression_list [(identifier) (infix_expression)] @import.path))
(include_statement (expression_list (interpreted_string_literal (string_content) @import.path)))
