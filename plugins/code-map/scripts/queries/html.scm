; read only as markup embedded in Razor, where a component tag is its PascalCase type name
((start_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
((self_closing_tag (tag_name) @use)
  (#match? @use "^[A-Z]"))
