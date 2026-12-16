; @import "x.css" / url("x.css") / url(x.css); remote URLs are not files in the repo
(import_statement
  . (string_value (string_content) @import.path)
  (#not-match? @import.path "^(https?:|//)"))

(import_statement
  . (call_expression (arguments . (string_value (string_content) @import.path)))
  (#not-match? @import.path "^(https?:|//)"))

(import_statement
  . (call_expression (arguments . (plain_value) @import.path))
  (#not-match? @import.path "^(https?:|//)"))
