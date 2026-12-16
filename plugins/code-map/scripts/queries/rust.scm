; mod x;  — a module in another file; an inline `mod x { … }` is not
(mod_item name: (identifier) @import.mod !body)

; use a::b; / use a; / use a::b as c;
(use_declaration argument: (scoped_identifier) @import)
(use_declaration argument: (identifier) @import)
(use_declaration argument: (use_as_clause path: (_) @import))
; use a::*;
(use_declaration argument: (use_wildcard (_) @import))
; use a::{b, c::d};
(use_declaration argument: (scoped_use_list
  path: (_) @import
  list: (use_list [(identifier) (scoped_identifier)] @import.member)))
