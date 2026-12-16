; -include("x.hrl"). / -include_lib("app/include/x.hrl").  A string is one token; the fact reader takes its quotes off.
(pp_include file: (string) @import.path)
(pp_include_lib file: (string) @import.path)

; -behaviour(gen_server). / -behavior(...).
(behaviour_attribute name: (atom) @import)

; -import(mod, [f/1]).
(import_attribute module: (atom) @import)

; mod:fun(...) — only a literal atom names a module; Mod:fun(...) with a variable does not match
(remote_module module: (atom) @import)

(module_attribute name: (atom) @module)
