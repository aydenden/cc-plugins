; dot-sourcing: `. ./x.ps1`, `. $PSScriptRoot/x.ps1`, `. "$PSScriptRoot\x.ps1"`
(command
  (command_invokation_operator) @_op
  command_name: (command_name_expr [(command_name) (member_access) (string_literal)] @import.path)
  (#eq? @_op "."))

; Import-Module / using module: an argument with a separator or a script extension is a file,
; a bare name is a module. Command names are case-insensitive, so the match spells both cases.
(command
  command_name: (command_name) @_cmd
  command_elements: (command_elements (generic_token) @import.path)
  (#match? @_cmd "^[Ii][Mm][Pp][Oo][Rr][Tt]-[Mm][Oo][Dd][Uu][Ll][Ee]$")
  (#match? @import.path "[/\\\\]|\\.ps[dm]?1$"))

(command
  command_name: (command_name) @_cmd
  command_elements: (command_elements (generic_token) @import)
  (#match? @_cmd "^[Ii][Mm][Pp][Oo][Rr][Tt]-[Mm][Oo][Dd][Uu][Ll][Ee]$")
  (#not-match? @import "[/\\\\]|\\.ps[dm]?1$|^-"))

(command
  command_name: (command_name) @_cmd
  command_elements: (command_elements
    (generic_token) @_kw . (command_argument_sep) . (generic_token) @import.path)
  (#match? @_cmd "^[Uu][Ss][Ii][Nn][Gg]$")
  (#match? @_kw "^[Mm][Oo][Dd][Uu][Ll][Ee]$")
  (#match? @import.path "[/\\\\]|\\.ps[dm]?1$"))

(command
  command_name: (command_name) @_cmd
  command_elements: (command_elements
    (generic_token) @_kw . (command_argument_sep) . (generic_token) @import)
  (#match? @_cmd "^[Uu][Ss][Ii][Nn][Gg]$")
  (#match? @_kw "^[Mm][Oo][Dd][Uu][Ll][Ee]$")
  (#not-match? @import "[/\\\\]|\\.ps[dm]?1$"))

; quoted path arguments
(command
  command_name: (command_name) @_cmd
  command_elements: (command_elements
    (array_literal_expression (unary_expression (string_literal) @import.path)))
  (#match? @_cmd "^[Ii][Mm][Pp][Oo][Rr][Tt]-[Mm][Oo][Dd][Uu][Ll][Ee]$")
  (#match? @import.path "[/\\\\]"))
