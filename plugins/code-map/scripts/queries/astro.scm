; the --- frontmatter and <script> blocks are re-parsed as TypeScript
(frontmatter (frontmatter_js_block) @embed.typescript)
(script_element (raw_text) @embed.typescript)

; a component tag is capitalised
((start_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
((self_closing_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
