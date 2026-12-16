; a custom element has a dash in its name (the HTML rule); Angular's own ng-* elements are structure, not components
((start_tag (tag_name) @use)
  (#match? @use "-")
  (#not-match? @use "^ng-"))
((self_closing_tag (tag_name) @use)
  (#match? @use "-")
  (#not-match? @use "^ng-"))
