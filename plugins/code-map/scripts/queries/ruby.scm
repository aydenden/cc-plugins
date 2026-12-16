; the anchors keep an interpolated string out; !receiver keeps `foo.require 'x'` out
(call
  !receiver
  method: (identifier) @_m
  arguments: (argument_list . (string . (string_content) @import .) .)
  (#eq? @_m "require"))
(call
  !receiver
  method: (identifier) @_m
  arguments: (argument_list . (string . (string_content) @import.path .) .)
  (#any-of? @_m "require_relative" "load"))
