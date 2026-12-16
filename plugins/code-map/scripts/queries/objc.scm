; #include / #import share one node; `@import Foundation;` is a module_import and is not read.
; The delimiters stay so resolution knows which search applies.
(preproc_include path: (string_literal) @import)
(preproc_include path: (system_lib_string) @import)
