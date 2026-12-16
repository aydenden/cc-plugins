; <script> blocks are re-parsed; the TypeScript grammar reads plain JavaScript imports as well
(script_element (raw_text) @embed.typescript)

; a component tag is capitalised (also a namespace member, UI.Card); svelte:* elements are built-ins
((start_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
((self_closing_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
