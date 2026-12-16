; function: must be a bare identifier, so `obj$library(x)` is out
(call
  function: (identifier) @_f
  arguments: (arguments . (argument value: (identifier) @import) .)
  (#any-of? @_f "library" "require"))
(call
  function: (identifier) @_f
  arguments: (arguments . (argument value: (string . content: (string_content) @import .)) .)
  (#any-of? @_f "library" "require" "requireNamespace"))
(call
  function: (identifier) @_f
  arguments: (arguments . (argument value: (string . content: (string_content) @import.path .)) .)
  (#eq? @_f "source"))
