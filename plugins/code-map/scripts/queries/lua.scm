; name: must be a bare identifier, so `obj.require('x')` is out; the anchors keep escapes out
(function_call
  name: (identifier) @_f
  arguments: (arguments . (string . content: (string_content) @import .) .)
  (#eq? @_f "require"))
