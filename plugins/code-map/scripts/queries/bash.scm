; `source f` / `. f` with a literal path; an argument holding $ is a variable expansion and is skipped
(command
  name: (command_name (word) @_cmd)
  . argument: (word) @import.path
  (#any-of? @_cmd "source" "."))

(command
  name: (command_name (word) @_cmd)
  . argument: (string . (string_content) @import.path .)
  (#any-of? @_cmd "source" "."))
