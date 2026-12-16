; @using A.B / @using static A.B.C / @using X = A.B — the anchor takes the last child, so an alias's own name is skipped
((razor_using_directive [(identifier) (qualified_name)] @import .)
  (#not-match? @import "<"))

; markup right after a directive is read as type arguments (`A.B<p>`), so the name is rebuilt without them
(razor_using_directive
  (qualified_name qualifier: (_) @import name: (generic_name (identifier) @import)) .)

(razor_namespace_directive (_) @module)

; markup is one opaque node here, so it is re-parsed as HTML; nested elements fall inside the outer one
(element) @embed.html
