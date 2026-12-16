; import x from 'm' / import 'm' / export … from 'm'
(import_statement source: (string (string_fragment) @import))
(export_statement source: (string (string_fragment) @import))

; import type { T } from 'm' / export type { T } from 'm' — compile-time only, not a module dependency
(import_statement "type" source: (string (string_fragment) @exclude))
(export_statement "type" source: (string (string_fragment) @exclude))

; require('m') / import('m')
(call_expression
  function: (identifier) @_f
  arguments: (arguments . (string (string_fragment) @import))
  (#eq? @_f "require"))
(call_expression
  function: (import)
  arguments: (arguments . (string (string_fragment) @import)))

; Angular @Component({ selector, templateUrl, template }) — a @Directive's selector names no element
((decorator
  (call_expression
    function: (identifier) @_d
    arguments: (arguments (object (pair key: (property_identifier) @_k value: (string (string_fragment) @tag))))))
  (#eq? @_d "Component")
  (#eq? @_k "selector"))
((decorator
  (call_expression
    function: (identifier) @_d
    arguments: (arguments (object (pair key: (property_identifier) @_k value: (string (string_fragment) @import))))))
  (#eq? @_d "Component")
  (#eq? @_k "templateUrl"))
((decorator
  (call_expression
    function: (identifier) @_d
    arguments: (arguments (object (pair key: (property_identifier) @_k value: [(template_string) (string)] @embed.angular)))))
  (#eq? @_d "Component")
  (#eq? @_k "template"))
