; <script> blocks are re-parsed; the TypeScript grammar reads plain JavaScript imports as well
(script_element (raw_text) @embed.typescript)

; <script lang="tsx|jsx"> — a later pattern wins on the same node
((script_element
  (start_tag
    (attribute
      (attribute_name) @_name
      (quoted_attribute_value (attribute_value) @_lang)))
  (raw_text) @embed.tsx)
  (#eq? @_name "lang")
  (#any-of? @_lang "tsx" "jsx"))

; a component tag is PascalCase or, written the HTML way, has a dash; keep-alive and transition-group are Vue built-ins
((start_tag (tag_name) @use)
  (#match? @use "^[A-Z]|-")
  (#not-any-of? @use "keep-alive" "transition-group"))
((self_closing_tag (tag_name) @use)
  (#match? @use "^[A-Z]|-")
  (#not-any-of? @use "keep-alive" "transition-group"))
