; Clojure's grammar is a generic s-expression tree, so every form is matched by its head symbol or keyword.

; (ns my.ns ...)
(list_lit . (sym_lit name: (sym_name) @_ns) . (sym_lit name: (sym_name) @module)
  (#eq? @_ns "ns"))

; (ns x (:require [a.b :as c] [d.e :refer [f]] g.h) (:use [u.v]))  — :import lists Java classes and is skipped
; [a.b] and [a.b :as c]
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k) (vec_lit . (sym_lit) @import .))
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k) (vec_lit . (sym_lit) @import . (kwd_lit)))
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))
; bare symbol: g.h
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k) (sym_lit) @import)
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))
; prefix list [a [b] [c] [d]]: members are the vectors that directly follow the prefix or each other
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k)
    (vec_lit . (sym_lit) @import . (vec_lit . (sym_lit) @import.member)))
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k)
    (vec_lit . (sym_lit) @import . (vec_lit) . (vec_lit . (sym_lit) @import.member)))
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))
(list_lit . (sym_lit name: (sym_name) @_ns)
  (list_lit . (kwd_lit name: (kwd_name) @_k)
    (vec_lit . (sym_lit) @import . (vec_lit) . (vec_lit) . (vec_lit . (sym_lit) @import.member)))
  (#eq? @_ns "ns") (#any-of? @_k "require" "use"))

; (require '[a.b :as c]) / (require 'a.b) / (use 'a.b)
(list_lit . (sym_lit name: (sym_name) @_f)
  (quoting_lit (vec_lit . (sym_lit) @import))
  (#any-of? @_f "require" "use"))
(list_lit . (sym_lit name: (sym_name) @_f)
  (quoting_lit (sym_lit) @import)
  (#any-of? @_f "require" "use"))
