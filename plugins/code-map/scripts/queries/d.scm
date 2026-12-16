; import a.b; / import a.b, c.d; / import a.b : x, y; / import e = a.b; with any public / static prefix.
; An alias is a field of `imported`, not a module_fqn, so only the module itself matches.
(import_declaration (imported (module_fqn) @import))

(module_declaration (module_fqn) @module)
