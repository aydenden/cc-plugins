; OCaml has no import statement: a dependency is the first module of any module path, whether it
; comes from open / include, a module alias, a value path M.N.f, a constructor M.C or a type path M.T.
; The anchor skips the inner, nested paths so only the leftmost module name matches.
; A defined module (`module X = struct ... end`) is a bare module_name, not a path, and is not captured.
(module_path . (module_name) @import)
(extended_module_path . (module_name) @import)
