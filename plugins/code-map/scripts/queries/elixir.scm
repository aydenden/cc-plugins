; alias / import / require / use A.B  and  alias A.B, as: C
(call
  target: (identifier) @_k
  (arguments . (alias) @import)
  (#any-of? @_k "alias" "import" "require" "use"))

; alias A.{B, C}
(call
  target: (identifier) @_k
  (arguments
    . (dot left: (alias) @import right: (tuple (alias) @import.member)))
  (#any-of? @_k "alias" "import" "require" "use"))

; defmodule A.B do
(call
  target: (identifier) @_k
  (arguments . (alias) @module)
  (#eq? @_k "defmodule"))
