# Builtin Method Set

Sparkdown exposes builtin operations on strings and tables via Luau's method-call syntax (`receiver:method(args)`). This document lists them, as `METHOD_DISPATCH` in [`MethodDispatch.ts`](../../src/ts-vm/MethodDispatch.ts) implements them, and the ones that do not exist yet. Methods that a script defines itself, on a table or in a `define`, are described in [`DIVERGENCES.md`](./DIVERGENCES.md) and [`FUNCTIONS.md`](./FUNCTIONS.md).

Each method is one builtin function for every receiver, which reads the receiver's type where it accepts both strings and tables. The compiler picks it by its name alone, so a colon call of a name listed here (`t:insert(x)`) calls the builtin even where the receiver has a function of its own by that name. A dot call is not a method call: `t.insert(x)` calls the table's own `insert`, and raises `attempt to call a nil value` when it has none, and `table.insert(t, x)` calls the library, unless the script has a `table` of its own.

## Design principles

1. **Luau-flavored naming and semantics.** When Luau and JS differ,
   pick the Luau spelling — `:sub` (not `:slice`), `:rep` (not
   `:repeat`), `:find` (not `:indexof`), `:gsub` (not `:replace`),
   `:insert` (not `:add`), `:concat` (not `:join`), etc. Sparkdown is a
   Luau-flavored dialect; authors who already know Luau shouldn't have
   to relearn names *or* behavior. Return-value conventions also follow
   Luau — `:find` returns `nil` on miss (not `-1` or `0`); negative
   indices on `:sub` match `string.sub`; etc. JS conventions are only
   borrowed where Luau has no equivalent (`:at`, `:trim`, `:startswith`,
   `:padstart`, `:some`, `:every`). Intentional behavioral divergences
   from Luau are called out explicitly in the Decisions section.
2. **Lowercase, no separators.** `:startswith`, `:padstart`, `:sortby`.
   Matches the Luau stdlib convention (`math.randomseed`,
   `bit32.byteswap`, `bit32.countlz`, `utf8.nfcnormalize`,
   `utf8.charpattern`). camelCase and snake_case are *not* used —
   sparkdown stdlib names are one smashed lowercase token.
3. **Pure-return everywhere.** No method mutates its receiver — `:sort`,
   `:reverse`, `:insert`, `:remove` all return a new value. Diverges
   from Luau's `table.insert` / `table.sort` (which mutate) but avoids
   the footgun and keeps the expression-substitution model uniform.
4. **1-based indexing, inclusive ranges.** Matches Luau. `:at(1)` is the
   first element. `:sub(2, 4)` returns positions 2, 3, 4.
5. **Negative indices on `:at` and `:sub`.** `-1` is the last element.
   Matches Luau `string.sub` (which already accepts negative indices)
   and JS/Python conventions.
6. **No method takes a function.** The methods that would take one (`:map`,
   `:filter`, `:findindex`, predicate `:sort`) are not implemented, though
   functions are values ([`FUNCTIONS.md`](./FUNCTIONS.md)) and the library
   functions take them (`table.sort(t, comp)`, `string.gsub(s, pattern, fn)`).
   See [Not implemented](#not-implemented-methods-that-take-a-function).

---

## Strings

Where a method exists in Luau's `string` library, the spelling matches
the Luau name. Methods with no Luau equivalent use JS/Python naming.

| Method | Returns | Source | Notes |
| ------ | ------- | ------ | ----- |
| `s:len()` | number | Luau | Equivalent to `#s`. |
| `s:upper()` | string | Luau | |
| `s:lower()` | string | Luau | |
| `s:reverse()` | string | Luau | |
| `s:sub(i [, j])` | string | Luau | Inclusive range. Negative indices allowed. Omitted `j` → end of string. |
| `s:rep(n [, sep])` | string | Luau | Optional separator between copies. Luau's `string.rep` takes none, and the type checker warns about it. |
| `s:find(pattern [, init [, plain]])` | number, number, captures \| nil | Luau | 1-based start and end of the first match, then the pattern's captures; `nil` if not found. `pattern` is a Luau pattern unless `plain` is true. For "contains" tests: `if s:find(sub, 1, true) then`. |
| `s:match(pattern)` | string \| number \| nil | Luau | The first match of a Luau pattern, or its first capture when it has any. Luau returns every capture. |
| `s:gsub(old, new)` | string | Luau | Replace all occurrences. *Plain text only: `old` is not a pattern, and `new` must be a string. Returns just the new string; Luau returns `(newstring, count)`. `string.gsub` follows Luau.* |
| `s:split([sep])` | table | Luau | Returns array-table of pieces. Default separator `","` (matches Luau `string.split`). |
| `s:at(i)` | string | JS | Single-character substring. Negative `i` counts from end. Out-of-range → `nil`. Convenience for `s:sub(i, i)` with the nil-on-out-of-range behavior. |
| `s:trim()` | string | JS | No Luau equivalent. Both ends. |
| `s:trimstart()` | string | JS | |
| `s:trimend()` | string | JS | |
| `s:startswith(prefix)` | bool | JS/Python | No Luau equivalent. |
| `s:endswith(suffix)` | bool | JS/Python | |
| `s:padstart(len [, ch])` | string | JS | No Luau equivalent. Default fill `" "`. |
| `s:padend(len [, ch])` | string | JS | |

**Dropped vs earlier sketch:**
- `:slice` → use `:sub`
- `:repeat` → use `:rep`
- `:indexof` → use `:find`
- `:replace` → use `:gsub`
- `:includes` → use `:find` truthily (`if s:find(sub, 1, true) then`)
- `:concat` → use `..` operator

---

## Tables

Sparkdown tables are `ObjectValue` maps. Methods treat tables as
either *arrays* (integer-keyed, dense) or *records* (string-keyed)
depending on the method — `:at` / `:sub` / `:sort` / `:reverse` /
`:ipairs` are array operations; `:keys` / `:values` / `:pairs` work
on any shape.

### Available (no predicates needed)

| Method | Returns | Source | Notes |
| ------ | ------- | ------ | ----- |
| `t:len()` | number | Luau (`s:len` parallel) | Number of entries, string-keyed ones included, so `({a = 1}):len()` is 1 where `#{a = 1}` is 0. |
| `t:find(value)` | number \| nil | Luau | 1-based position of first match; `nil` if not found. Matches Luau `table.find`. For "contains" tests: `if t:find(x) then`. |
| `t:concat([sep [, i [, j]]])` | string | Luau | String-join array elements from index `i` to `j`. Default sep `""`, default range whole array. Non-string elements coerced via `tostring`. Matches Luau `table.concat` arity. |
| `t:sort()` | table | Luau | Ascending. Numbers and strings only; mixed types error. Stable. (Pure-return; diverges from mutating `table.sort`.) |
| `t:insert([pos,] value)` | table | Luau | New table with `value` inserted. One-arg form appends; two-arg form inserts at `pos` (1-based). Matches Luau `table.insert` arity. (Pure; diverges from mutating `table.insert`.) |
| `t:remove([i])` | table | Luau | New table with element at index `i` removed; default last. (Pure; diverges from mutating `table.remove`, which returns the *removed element*. Sparkdown returns the new table — use `t:at(i)` first if you need the removed value.) |
| `t:clone()` | table | Luau | Shallow copy. |
| `t:at(i)` | any | JS | Element at 1-based index. Negative `i` counts from end. Out-of-range → `nil`. (Luau has only `t[i]`, which doesn't support negative indices.) |
| `t:sub(start [, end])` | table | Luau-flavored | Sub-array. Inclusive range, negative indices. Named for symmetry with `s:sub`. Luau has no direct equivalent (`table.move` is close but multi-arg). |
| `t:reverse()` | table | JS | No Luau equivalent. |
| `t:sortby(key)` | table | sparkdown | No-predicate convenience: sort array of records ascending by `record[key]`. Stable. |
| `t:min()` | any | sparkdown | Smallest element by `<` comparison. Numbers and strings only; mixed types error. Empty table → `nil`. |
| `t:max()` | any | sparkdown | Largest element by `>` comparison. Same type/empty rules as `:min`. |
| `t:random()` | any | sparkdown | Random element from the array portion, drawn from the story's generator, which `math.randomseed` seeds. Empty table → `nil`. |
| `t:some(other)` | bool | JS | Overlap test: `true` if any element of `other` is in `t`. |
| `t:every(other)` | bool | JS | Superset test: `true` if every element of `other` is in `t`. |
| `t:union(other)` | table | JS/Python | Set union. |
| `t:intersection(other)` | table | JS/Python | Set intersection. |
| `t:difference(other)` | table | JS/Python | Elements in `t` not in `other`. |
| `t:keys()` | table | sparkdown | Array of keys. Insertion order for record tables; 1..n for arrays. |
| `t:values()` | table | sparkdown | Array of values. Same ordering rule. |
| `t:pairs()` | table | Luau-flavored | Array of `[key, value]` two-element tables, walking *all* keys (record + array). Same ordering rule. Named after Luau's `pairs(t)` global, though semantics differ (sparkdown returns a materialized array; Luau returns an iterator function). |
| `t:ipairs()` | table | Luau-flavored | Array of `[index, value]` two-element tables, walking *integer keys only* from `1` upward, stopping at the first hole. Named after Luau's `ipairs(t)` global. Use this when you want the array portion only and don't care about record fields. |

> **Insertion order.** `:keys()`, `:values()` and `:pairs()` walk the
> table's `ObjectValue` map in insertion order. `:ipairs()` walks only the
> integer keys `1..n`.

**Dropped vs earlier sketch:**
- `:join` → use `:concat` (Luau name for string-join)
- `:indexof` → use `:find`
- `:add` → use `:insert`
- `:includes` → use `:find` truthily
- `:slice` → use `:sub`
- `:intersect` → use `:intersection` (noun form, parity with `:union` / `:difference`)
- The old `:concat` (append-two-tables) — name now taken by string-join.
  Append-tables can be built from `:insert` in a loop; revisit if a
  named method is needed (likely `:append` or `:extend`).

### Not implemented: methods that take a function

No entry of `METHOD_DISPATCH` takes a function. Function values exist, so nothing in the language blocks these methods; they are not written. The Today column says what a call does now.

| Method | Returns | Source | Today | Notes |
| ------ | ------- | ------ | ----- | ----- |
| `t:map(fn)` | table | JS | Error: `attempt to call missing method 'map' of table` | |
| `t:filter(fn)` | table | JS | The same error | |
| `t:reduce(fn, init)` | any | JS | The same error | |
| `t:findindex(fn)` | number \| nil | JS | The same error | 1-based index where `fn(el)` is truthy; `nil` if none. (JS returns `-1`; `nil` matches `:find`.) |
| `t:foreach(fn)` | nil | Luau (deprecated) / JS | The same error | Both Luau (deprecated `table.foreach`) and JS (`Array.prototype.forEach`) use this name. |
| `t:sort(fn)` | table | Luau | Ignores `fn` and sorts ascending | Predicate form of `:sort`. `table.sort(t, fn)` takes a comparator. |
| `t:find(fn)` | any | overload | Looks for `fn` itself among the values | Function argument → predicate, any other → value lookup. |
| `s:gsub(pat, fn)` | string | Luau | Error: `:gsub expected new to be a string` | `string.gsub(s, pat, fn)` takes a replacer function. |
| `t:some(fn)` / `t:every(fn)` | bool | JS | A closure is compared as an empty table, so `:some` is `false` and `:every` is `true`; a named function raises `:some expected other to be a table` | |
| `s:some(fn)` / `s:every(fn)` | bool | JS | Error: `:some expected receiver to be a table` | Per-character predicates. |

---

## Decisions

- **`:find` returns `nil` on miss.** Matches Luau `table.find` and
  Luau `string.find`. Authors write `if t:find(x) then ... end` —
  the standard Luau idiom. `:findindex`, once written, follows the same
  convention.
- **`:sort` and `:sortby` are stable.** Equal-keyed elements preserve
  their original relative order (matches JS post-ES2019).
- **`:keys` / `:values` / `:pairs` preserve insertion order** for
  record-style tables, the order of the `ObjectValue`'s map.
- **Out-of-range `:at` returns `nil`.** Consistent with `t[i]` index
  access and `s:sub` empty-result behavior. No error thrown.
- **String `:at(i)` vs `s[i]`.** `s[i]` also gives the character at a
  positive index, but counts nothing from the end, and gives `""` where
  `:at` gives `nil`.
- **Patterns.** `s:find` and `s:match` read Luau patterns. `s:gsub` replaces
  plain text only; use `string.gsub` for a pattern.
- **Return counts.** `s:find` returns the start, the end and the captures, as
  Luau's does. `s:gsub` returns only the new string and `s:match` only the
  first capture, where Luau returns the count and every capture.
- **Pure-return diverges from Luau mutating semantics.** Authors coming
  from Luau will expect `table.insert(t, x)` to mutate `t`. Sparkdown's
  `t:insert(x)` returns a new table. This is the single biggest
  intentional deviation from Luau. A related divergence: Luau
  `table.remove` returns the *removed element*; sparkdown's `t:remove`
  returns the *new table* (so it composes with other pure-return
  methods). Use `t:at(i)` to grab the element first if needed.

---

## Lowering

`lowerMethodCall` ([`lowerExpression.ts`](../../src/compiler/lower/expression/lowerExpression.ts)) turns a colon call of a name in the builtin set into a call of `__method_<name>` with the receiver first:

```
foo:find(a, b)   →   __method_find(foo, a, b)
```

`callBuiltinMethod` ([`MethodDispatch.ts`](../../src/ts-vm/MethodDispatch.ts)) runs the entry of `METHOD_DISPATCH` by that name, which checks the receiver's type and raises an error for one it does not take. The `__method_` names are the compiler's and the runtime's own, so the lowercase-no-separator convention of author-facing names does not apply to them.

Any other method name in a colon call is looked up on the receiver when the call runs, through its metatable's `__index` chain, and raises `attempt to call missing method '<name>' of <type>` when nothing answers.
