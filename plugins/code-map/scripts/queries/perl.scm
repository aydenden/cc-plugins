(package_statement name: (package) @module)
; use A::B; / use A::B qw(x);  — `use 5.010;` is a use_version_statement and never matches
(use_statement module: (package) @import)
(require_expression (bareword) @import)
