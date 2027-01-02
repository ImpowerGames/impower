# Sparkdown Divergences

Sparkdown is built on two upstreams: **ink** (via the inkjs fork at
[`src/inkjs/`](../../src/inkjs/)) supplies the runtime and the screenplay/scripting
layer, and **Luau** supplies the expression / statement / type syntax. This
document catalogs places where sparkdown intentionally diverges from each
upstream in ways a user familiar with either language might find surprising.

Items that aren't differences but rather _missing-but-planned_ features live in
[`DEFERRED.md`](./DEFERRED.md) instead.

Each entry links to the relevant lowerer or grammar rule when possible, so the
description stays grounded in the actual implementation.

---

## Coming from ink

### Glue: `<>` → a `..` on each side of the join

Ink's `<>` glue becomes a pair of `..` marks: a display line that ends with `..` joins the next display line shown when that line begins with `..`, in the same beat. The join keeps the spaces written before the first mark and drops those after the second, so `A ..` then `.. B` shows "A B", `A   ..` keeps all three spaces, and `A..` then `..B` joins with none. Anything but a dot may touch a mark, so `Wait...` and `...and then` stay ellipses. A `..` in the middle of a line (`a..b`, `a .. b`) is text, except beside a break (below), and tags or a `//` comment may follow the `..` that ends a line. A mark on one side only joins nothing: `A ..` then `B`, or `A` then `.. B`, shows two lines, and inside a block body the line break between them stays. A lone leading `..` raises the runtime warning below wherever it stands, in a block body too.

```sparkdown
You see a ..
if has_key then
  .. rusty key.
else
  .. locked door.
end
```

A `..` may begin the text after any inline line's colon (`ALICE: .. It's me.`). A line that begins with `..` and names a speaker keeps its cue, which names the box's new speaker when it carries on in a box (below); joined into the same beat, the beat keeps the first line's routing. An action line that begins with `..` names no routing, so it takes the routing of the line it joins.

Which line is shown before a line that begins with `..` can depend on the run: the line may be the first of an `if` branch or of a scene a divert reaches, or come after logic. So the compiler reports nothing about the marks, and the engine decides each join as the story runs. A line that ends with `..` leaves its newline waiting and offers to join. The next line that shows takes the offer when it begins with `..`, and anything else that shows writes the newline first. A line that begins with `..` after a line that does not end with one shows as a line of its own, with a runtime warning: "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it." A line that ends with `..` before one that does not begin with `..` raises nothing, since a branch may leave the offer untaken. A divert holds its line open, so a scene whose first line begins with `..` joins `A -> s` too. A bare `..` line, or one with only a tag or a comment after the mark, shows nothing and leaves the offer for the line after it. A `load` line cannot end with `..`, because everything after `load` names assets, and the compiler reports one that does. Text after a `>` break on a `load` line is not part of the directive, so a `..` that ends it joins as usual.

A `..` on each side of a `>` break waits for the click and then carries on in the same box, as Ren'Py's `extend` does: `Hold on .. > .. tight.` in one line, or `Hold on .. >` ending one line and `.. tight.` beginning the next line shown. The marks and the `>` may touch each other and the words beside them (`Abso..>..lutely.`), as a break needs no space on either side. After the click the box keeps the text it shows, which is not typed again, and only the continuation is typed after it, with its own typing sound: "Hold on tight." and "Absolutely.". Chains work: in `One .. > .. two .. > .. three.` each of the two clicks adds to the box. With a mark on one side of the break only, the part after the click starts a new box, and a lone `..` after the break is warned about as above. A `..` that ends a line after a break (`A > ..`) has no part after the break to begin, so it marks nothing.

What the continuation brings replaces what the box shows. A continuation with a cue (`???: Hello... .. >` then `ALICE: .. It's me.`) shows ALICE's name over "Hello... It's me." and is typed with ALICE's settings, and a parenthetical on its cue or on a line of its own before its words replaces the one shown; without them the box keeps its own. The kind of box stays the first part's: an action box extended by `BOB: .. Who's there?` shows the words and no name. The box keeps its portrait unless the continuation shows another, and a sound or voice the first part started keeps playing unless the continuation starts another on its channel. Blank lines, comments and logic between the break and the continuation run at the click. A line shown in between, pictures included, takes the offer away, so a picture shown with the continuation goes on the continuation's line (`.. [[b]] tight.`). Choices after the continuation attach to the box as to any box, and choices end it.

The break's table carries `pause` and `extend` and writes its newline, so each part is a step of its own: the lines of the first part preview it alone, the lines of the continuation preview the whole box, and a checkpoint or PLAY from a continuation shows the whole box with the earlier text at once and the continuation typed. The interpreter keeps the box it showed in its saved state, and carries a step on in it only when the step's first table is the continuation's.

Every join is decided as the story runs ([`lowerDisplay.ts`](../../src/compiler/lower/lowerers/lowerDisplay.ts)). The table of a line that ends with `..` carries `glue`, or `extend` before a break, and the table of a line that begins with `..` carries `continues`. `display` leaves a `glue` line's newline waiting, as it does a `choose` caption's, and drops it when a `continues` table follows, so the two tables share a step and the beat takes the first one's routing. When no line offered, `display` warns and takes `continues` off the table. Inside a block body, where both lines are known, the compiler joins them in the body's text. No `Glue` object reaches the compiled program.

### Explicit statements: `~` → `&` (top level only)

Ink uses `~ x = 5` to introduce a logic line outside a knot. Sparkdown uses
`&` at the top level. Inside function bodies you can omit the prefix
entirely.

```sparkdown
& store x = 5      # top-level declaration (explicit form)
store x = 5        # equivalent — implicit form, also works at top level
& total = total + 1  # reassignment (explicit form)
total = total + 1    # equivalent, in a scene or a branch
```

A story line that starts with `name = value` is a reassignment with or without `&` (`LuauSparkdownReassignment`), so `total = total + 1` in a scene changes `total` and shows nothing. An option of an alternator written on its own line is a story line and reads the same way. An option of a set written on one line or glued into a line holds text, so `cycle | n = n + 1 end` shows `n = n + 1`. The declaration form `store x = 5` parses as `LuauSparkdownVariableDefinition` either way, because `LuauSparkdownExplicitStatement` includes a declaration rule ahead of the rest of its content, which is why `& store x = 5` and `store x = 5` are interchangeable. Inside a function body there is no `&` marker: the body is Luau, and a reassignment is written `total = total + 1` (#1374). See [`lowerExplicitStatement.ts`](../../src/compiler/lower/lowerers/lowerExplicitStatement.ts).

### Weaves use `choose ... then ... end` blocks, not mark-counting

Ink expresses weave nesting through mark counts: `* * * choice` is a
depth-3 choice nested inside depth-2 nested inside depth-1, and
`- - text` is a depth-2 gather that closes the depth-2 choices.
Sparkdown replaces this with explicit block syntax that matches the
Luau register (`if/then/end`, `function ... end`):

```sparkdown
choose
  Marcus stands in the doorway. He's not smiling.
  * "What do you want?"
    "An explanation."
  * "How did you find me?"
    "Wasn't hard."
  * [Wait him out.]
    The silence stretches. He frowns.
    "Tell me what happened."
    choose
      * "Nothing happened."
        He laughs once, sharp. "Try again."
      * "Everything happened."
        He goes very still.
      * "I can't talk about it."
        "You can. You just don't want to."
    then
      He sits down without being asked.
    end
then
  label optional_label           // names the gather
  "Either way, I'm not leaving until I hear it."
end
-> DONE
```

Translation rules from ink:

- `* * * foo` (depth 3) → single `*` inside three nested `choose` blocks
- `- - foo` (depth 2 gather) → `then` clause of the innermost `choose`
- `- (label) foo` → `then`, with `label NAME` and `foo` on the lines below
- `* (label) foo` → `* label NAME`, with `foo` on the next line
- Multiple weaves at the same scope: each `choose ... then ... end` is self-contained — write `end` then start the next `choose`. (No chaining shortcut: keeping the close-token explicit avoids relying on indentation for block scoping.)

The display lines written in a `choose` block before its first choice are its caption, the line the choices answer. The last of them shows together with the choices: its newline waits, so the step runs on through whatever runs between it and the choices and completes with the caption and the choices at once. That holds on every run where nothing else shows before the choices, whether what runs is an assignment, an external call, a function that shows nothing, or a conditional that shows nothing this time, and a first choice inside a conditional is reached the same way. If something does show first (a `display` call, a line a function or a conditional shows, a tag), the caption's newline is written before it, the caption is a step of its own, and the next step starts with what showed. Earlier caption lines are steps of their own. Write the line the choices answer inside the block, as in the example above, so it stays on screen while the player picks.

A `choose` block holds the flow: once its choices are offered, nothing after the block runs until one is taken. Every choice that does not divert away continues at the block's `end`, runs the `then` body if there is one, and goes on to whatever follows the block, at any nesting: the rest of an `if` arm the block sits in, then what follows that `if`, and so on out. The `then` body is optional. A block that offers no choice, because every choice in it is gated off, holds nothing: the flow runs through its `then` body and on past it. A `* ->` fallback choice is taken when no other choice is available. A block holds only for the choices it offers itself: choices offered before it, or by a thread (`<- name`) started in it, do not make it hold, however the flow reached the block. A `choose` block written in another block's preamble, before its first choice or inside an `if` there, offers its choices together with that block's; its choices continue at that block's `end`, and what follows it in the preamble runs before the choices are offered.

A condition is an `if … end` around the choices it gates, which replaces ink's `{cond}` guard form:

```sparkdown
choose
  * "Always available"
  if has_key then
    * "Unlock the door." -> inside
  else
    * "Try the window."
  end
  if player.alive and not exhausted then
    * "Run."
  end
end
```

It is the only way to write a condition for a choice, and it takes any
Luau expression, read by Luau truthiness as in every other `if`, so a
visit count is compared with a number (`if shop > 0 then`). On a
choice's own line an `if` is text. This stays in sparkdown's
Luau-keyword register for control flow and keeps `{}` reserved for
output-stream interpolation. The choose block also pushes a `local`
scope frame.

Cost vs. ink's syntax: roughly 3 more lines per simple weave (the
`choose` / `then` / `end` keywords). The gain: depth is structural
not numeric (no counting marks), nesting is visually unambiguous,
gathers and choices are named by the same `label NAME` line as any
other place, and the syntax matches the rest of the Luau-style block
constructs.

> **Migration status:** ink's legacy mark-counted weave syntax
> (`* * *` for nested choices, `- - text` for nested gathers) is no
> longer accepted — all weaves use `choose ... then ... end`, and
> the bare `- (label)` anchor form is replaced by `label NAME` (see
> below).

### Label anchors: `- (label)` → `label NAME`

Ink uses `- (label) text` to declare a named divert target outside a
weave (typically inside an `if` block or knot, as a jump destination).
Sparkdown replaces it with the dedicated `label NAME` keyword form —
no parens, no overloaded `-` mark, and no collision with the rest of
the Luau-style block syntax. The anchor still captures subsequent
sibling statements as its body via inkjs's weave-assembly, so the
runtime behavior is unchanged.

Ink disallows gathers inside multiline conditionals because its
`{ cond: - branch1 - branch2 }` form uses `-` as the branch-arm
prefix, making a gather's `-` ambiguous. Sparkdown's multiline
conditional is `if cond then ... elseif ... else ... end` and its
label uses a keyword rather than `-`, so anchors appear freely inside
`if` / `elseif` / `else` branch bodies:

```sparkdown
if x == 1 then
  Tom enters.
  -> meet_again
  label meet_again
  The crowd hushes.
end
```

The same applies after the block:

```sparkdown
if x == 1 then
  Tom enters.
  -> meet
elseif x == 2 then
  Sarah enters.
  -> meet
end
label meet
Now they look at each other.
```

Both shapes work today without lowerer changes — the anchor is a
runtime container that any divert can target by name, and sparkdown's
if-block lowerer just walks the body statements through
`lowerStatements` without filtering. Regression-tested in
`Conditions.test.ts`.

### Conditionals: `{cond: yes|no}` → `if / elseif / else / end`

Ink's inline conditional expression `{cond: yes|no}` maps onto sparkdown's
Luau-style block:

```sparkdown
if x > 0 then
  positive
elseif x < 0 then
  negative
else
  zero
end
```

Lowered by [`lowerSparkdownIfBlock`](../../src/compiler/lower/lowerers/lowerSparkdownIfBlock.ts).
Luau's `if x then y else z` expression is a value wherever an expression stands
(see [below](#an-if-expression-continues-on-a-line-that-begins-its-next-clause)).

### Alternators: `once / cycle / stopping / shuffle` → `queue / cycle / chain / shuffle`

Ink alternator marker keywords are renamed in sparkdown:

| ink        | sparkdown |
| ---------- | --------- |
| `once`     | `queue`   |
| `cycle`    | `cycle`   |
| `stopping` | `chain`   |
| `shuffle`  | `shuffle` |

`{!a|b|c}` (ink's once-marker syntax) is not supported — use the keyword form
on the alternator block instead.

### Logical operators: keyword form only

| ink    | sparkdown |
| ------ | --------- |
| `&&`   | `and`     |
| `\|\|` | `or`      |
| `!`    | `not`     |

Only the keyword form is exposed in the grammar; the runtime's
`NativeFunctionCall` opcodes were renamed to match
([`nativeFunctions.ts`](../../src/program/stdlib/nativeFunctions.ts)). Error
messages mention the operator the user actually wrote. Short-circuit semantics
for `and` / `or` are honored as in Luau.

Ink's membership operators (`?` / `!?`, or the `has` / `hasnt` keyword
forms sparkdown briefly exposed) are removed — see
[Membership: method calls, not operators](#membership-method-calls-not-operators)
below.

### Lists → tables

Ink's first-class `LIST` construct (with item arithmetic, list-of-lists, etc.)
maps onto sparkdown's Luau tables. There is no separate `list` keyword; what
ink would express as a `LIST` is an `ObjectValue` populated by an
[`ObjectExpression`](../../src/inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression.ts).
Length (`#items`), indexing (`items[k]`), and membership are all implemented;
list-specific arithmetic (`(a, b) + (c)`) is not.

### Membership: method calls, not operators

Sparkdown does not support ink's dedicated membership operators (`?` / `!?`
and the `has` / `hasnt`).
Instead use the builtin membership methods (see
[`MethodDispatch.ts`](../../src/ts-vm/MethodDispatch.ts)):

| ink            | sparkdown                                        |
| -------------- | ------------------------------------------------ |
| `list ? item`  | `list:find(item) ~= nil`                         |
| `list !? item` | `list:find(item) == nil`                         |
| `set ? subset` | `set:intersection(subset):len() == subset:len()` |

For the common element-membership case (`item ∈ collection`), `:find`
returns the key of the matching entry or `nil` on miss, so it composes
naturally with `if t:find(x) then ... end` / `t:find(x) ~= nil`.
Subset-containment doesn't have a single dedicated method — compose
`:intersection` + `:len`, or define a per-project helper.

Why the change: ink's `?` overloaded "any-element membership" with
"subset containment" depending on operand types — splitting into named
methods makes the intent explicit at the call site, and the receiver-
type dispatch already used for `:union` / `:intersection` /
`:difference` / `:min` / `:max` / `:random` etc. covers it uniformly.
The grammar no longer reserves `has` / `hasnt` as keywords, so authors
can use those words as identifiers (`local has = ...`, `function
hasnt() end`, etc.).

### `local` is block-scoped, and a scene's locals are the scene's (unlike ink's `temp`)

In ink, `temp x = ...` is function-scoped: there is one temp-var bag per call-stack frame, and re-declarations within nested branches collide. In Luau, `local x = ...` is block-scoped: an inner `local x` creates a new binding that shadows any outer `x` for the rest of the inner block, and the outer `x` is visible again after the block exits.

Sparkdown follows Luau. The compiler brackets every block body (`if` / `elseif` / `else`, `for`, `while`, `repeat`, `do`) with `BeginScope` / `EndScope`, and the runtime's `CallStack.Element` carries a stack of temp-var maps, innermost last. `local x = ...` adds to the innermost scope; reassignment without `local` walks innermost to outermost to find the existing binding.

```sparkdown
scene start
  local x = 1
  if true then
    local x = 2
    {x}           -- 2
  end
  {x}             -- 1
end
```

A `local` lives inside a scene, a branch, a choice's body or a function. A scene opens a scope of its own, and a branch opens one nested in its scene's, so a scene's locals and parameters belong to that scene as a function's belong to the function:

```sparkdown
scene start
  local greeting = "Hello"
  {greeting}.
  -> forest
end

scene forest
  {tostring(greeting)}   -- nil: the start scene's local is not in scope here
end
```

A name read, assigned or captured in a scene or a branch means the variable declared above the place where the name is written, as in Luau, however often the scene declares the name and in whatever order the declarations run:

```sparkdown
scene start
  local a = 1
  branch middle
    {a}                              -- 1
    {(function() return a end)()}    -- 1
    & a = 5                          -- writes the first
    ->->
  end
  local a = 2
  -> middle ->
  {a}                                -- 2
end
```

A name with no declaration above it in its scene is the global of that name, even where the scene declares it further down, so with no `store` of the name the compiler warns that it cannot find the variable.

Luau has no jump past a declaration, and a scene does: a jump to a label or to a branch can skip the `local` a name means. The name then means the nearest one declared above that has run, and the global where none has.

Each pass of a loop (`for`, `for in`, `while`, `repeat`) opens a scope of its own, as in Luau, so a name above a local of the loop reads the outer one on every pass, and so does a closure written there. The `until` of a `repeat` is in its pass's scope and reads the body's locals:

```sparkdown
scene start
  local a = 1
  for i = 1, 2 do
    {a}                              -- 1, then 1
    local a = 2
  end
end
```

A scene runs its own lines and skips its branches, the lines after a branch's `end` included, and a branch runs only when the story goes to it and ends at its `end` without returning to the scene; a scene that starts with a branch does not enter it, unlike an ink knot, which falls into its first stitch. A flow's `end` reached through a tunnel ends the story, since a tunnel returns only through `->->`, and one reached through a thread ends the thread. A divert to a scene, or to a branch of another scene, opens fresh scopes for it, so a local the flow declared earlier is nil there, as Lua refuses a `goto` into a local's scope; a jump to a label inside the same flow keeps the flow's locals. A divert or a tunnel from a scene or one of its branches into a branch of that scene, to a label in one or to a label in the scene's own body, keeps the scene's parameters and locals readable and writable there, since a branch runs as part of its scene; a divert from a branch to a label in the scene's own body closes the branch's locals. Any other tunnel runs its flow in a frame of its own and leaves the caller's locals as they were when it returns, and a thread enters its flow with fresh scopes. A closure written in the flow (a function value, a `local function`, an inline handler) captures the flow's locals as upvalues, and a function or a `define`'s method written at the top level reads the global of the name, as a Luau function cannot read another function's locals ([`FUNCTIONS.md`](./FUNCTIONS.md)).

ink's `temp` either errors on a re-declaration or treats both as the same binding, and keeps one bag for a whole knot. There is no keyword for that shape in Sparkdown: a variable that must survive across blocks is declared in the outer scope, and one that must survive across scenes is a `store`. A save holds every scope of each frame as an array of maps (`temps`); a save in the single-`temp` format loads as a one-element scope stack.

### Functions are expression-only

Ink allows a function body to emit narrative text into the surrounding
flow (a "function-as-subroutine") — `function five() five` returns 5
**and** prints the literal `five` into the calling line's output.
Sparkdown's `function ... end` is strictly expression-returning: the
body parses as Luau-only. A line that would be narrative elsewhere
(`Hello there.`, `Hi, Bob`) is read as Luau and **rejected at compile
time** with Luau's own first syntax error for it. The function still
ends at its own `end`.

Authors who want a callable narrative unit should use a `scene` or
`branch` divert with parameters instead — the same composability
without two overlapping callable shapes:

```sparkdown
scene greet(name)
  Hello, {name}.
  ->->

-> greet("Marcus") ->
```

A function that has a line to show calls `display("text")`, which shows it as a line of its own, or adds it to the line whose interpolation called the function.

The shared callable surface stays in one keyword family (scene/branch +
divert), and `function ... end` keeps its pure-expression contract
(returns a value, no flow side-effects).

### Ink syntax NOT supported

- **`ref` parameters** — sparkdown follows Luau's value/reference
  semantics: primitives (numbers, strings, booleans) pass by value;
  tables / objects pass by reference. The `ref` keyword is intentionally
  absent — for ref-like semantics on primitives, authors wrap the value
  in a single-key table (`store box = {value = 0}` and mutate
  `box.value` inside the callee) or mutate the relevant `store`
  variable directly (globals are accessible from inside any function).
  This is a deliberate design choice, not a missing feature.
- **Ink function declaration syntax (`=== function f(n) ... ===`)** — use
  `function f(n) ... end` instead.
- **`# tag` content with inline logic** — front matter (between `---`
  markers) is emitted as `# key: value` tags but cannot contain `{expr}`.

### Fewer rules on parameter and flow names

- A parameter can be diverted to without being marked. Ink asks for `-> target` in the parameter list of a knot that diverts to `target`; sparkdown parameters are untyped, so `scene go(target)` with `-> target` in its body compiles and runs. A `target: ->` annotation is accepted and changes nothing.
- A scene or branch may take the name of a builtin function (`scene next`). It is only ever diverted to, so `-> next` reaches the scene and `next(t)` still calls the builtin. A `function` may not take a builtin's name, since every call of that name would reach it.
- The bare `_` may repeat in a parameter list (`function f(_, _, value)`), as in Luau. Any other repeated name is an error, one starting with `_` included.

### Tag emission

Sparkdown wraps each display line in a `BeginTag` / `Text("<type>")` / `EndTag`
pair before the body to label the line type (`action`, `dialogue:Alice`,
`heading`, etc.). Ink only emits `BeginTag` / `EndTag` for user-written `#`
tags after the line content. If you walk the runtime output stream looking for
specific control commands, expect the extra metadata tags.

---

## Coming from Luau

### `..` is context-sensitive

In Luau, `..` is always string concatenation. In sparkdown it has three meanings:

- At the end of a display line, or before a `>` break → **glue mark** that offers to join: `A ..`, `A..`, `A .. >`
- At the start of a display line, or after a `>` break → **glue mark** that takes the offer: `.. B`, `A .. > .. B`
- Between operands in an expression → **string concat**: `"a" .. "b"`

The grammar's `Glue` rule matches only a `..` that ends a line of display text or stands before a break, and its `LeadingGlue` rule one that begins a line of display text; inside `{...}` or a logic line, `..` is always concatenation. An inline alternator in display text is also written between `..` marks (`.. queue|a|b ..`), and those marks are part of the alternator.

### `\` is floor division

Sparkdown writes floor division `a \ b`, and its compound form `a \= b`. They have the precedence, the operands and the metamethod, `__idiv`, of Luau's `//` and `//=`: `7 \ 2` is `3` and `-7 \ 2` is `-4`. `\` divides only where code is read: in a function, on an `&` line, in a line that assigns to a name (`coins \= 2`), in the value after a keyword, inside `{...}`, and in a `define`, a layout or a style. In code a `\` at the end of a line carries the expression on to the next line, as any other operator does.

In story text a `\` escapes the character after it, and at the end of a line it joins the next line. A story line that begins `card \= x` or `card\= x` assigns to `card`, as `card += x` does; to show such a line, write the `\` before the name, `\card = x`. A `\=` later in a line of text shows `=`. In a quoted string it is the string's escape character, as in Luau.

### `//` and `/* */` are comments

Sparkdown comments code with `//`, to the end of the line, and `/* */`, inside a line or over several, as it comments story text. A `/* */` comment ends at the first `*/`. So Luau code that divides with `//` changes meaning when it is pasted: `n // 2` is `n` and a comment, and nothing reports it. `//!strict`, `//!nonstrict` and `//!nocheck` on a module's first line set its type-checking mode. Luau's `--`, `---` and `--[[ ]]` are read as comments in code too.

### `&` prefix for statements in a scene

A call outside a function body must be prefixed with `&`, because without it
the line is display text. A reassignment works with or without `&`, since a
line that starts with `name = value` is read as one, and so is one that assigns
several names (`x, y = 1, 2`). Declarations work without
`&` because they start with a recognizable keyword: `store` and
`const` at a script's top level, and `local` in a scene, a branch or a
choice's body.

A line that begins with a declaration or an assignment is Luau to its end, so `local n = 5; local q = 1; bump()` declares both names and makes the call. A call that begins the line, or that follows a block's `end` on a line begun by neither, is display text without an `&`; after an `end`, a `;` before the call works too (`do n = 1 end; bump()`). A `;` in a line that begins as text is part of the text. A divert may end a line of statements: `gold = gold - 1 -> shop` pays and goes to `shop`. Nothing may follow the divert on its line, a block's `end` included.

### `store` declaration keyword

Sparkdown adds `store` alongside Luau's `local`. `store` declares a
ink-style global variable (persisted in save state); `local` is a per-scope
binding (see below). Standard Luau has no `store`.

A `store` is declared at a script's top level and initialized when the story
starts. Inside a scene or a branch, at any depth, a declaration is an error,
``store declaration must be at the top level; assign it here with & name =
value instead``, and the scene sets the store where it runs with
`& name = value`. A `local` at a script's top level, or in a block the top
level opens, is an error too: ``local declaration must be inside a scene,
branch or function; use store or const at the top level``.

### `const` at the top level is a published constant; inside a function it is Luau's

A `const` at a script's top level is the story's published constant: a
global that does not change, declared with the story's globals before it
starts. A `const` inside a scene or a branch is an error, ``const declaration
must be at the top level``. A top-level `const` takes one name and one value
(``A `const` takes one name and one value``), its value must be a constant
expression
(``A const must be initialized to a constant expression``), a second `const`
of its name is an error on that second name (``Duplicate identifier``), and
assigning to it, inside a function or out, is ``Cannot re-assign the const``.

A `const` inside a function, at any depth of its blocks, is Luau's: a local
of its block that cannot be reassigned. It takes several names
(`const X, Y = 1, 2`), any value (`const v = t.field`), shadows and is
shadowed like a `local`, and two functions each have their own `const` of one
name. The errors are Luau's, at Luau's range: `Missing initializer in const
declaration` where it has more names than values and no call to spread
across them, and `Variable 'X' is constant and may not be reassigned` for an
assignment to it. A `run` file's text is the body of the function a `run`
calls, so its `const`s are Luau's too. `ConstMultiDeclaration.test.ts` and
`LuauNamesAndFunctionConst.test.ts` pin the two scopes.

### Only Luau's keywords are reserved

A name may be any word but Luau's keywords (`and break do else elseif end
false for function if in local nil not or repeat return then true until
while`), which are rejected where Luau rejects them, with Luau's message.
Sparkdown's own statements (`store`, `const`, `define`, `scene`, `branch`,
`include`, `system`, ...) and ink's (`var`, `temp`, `VAR`, `CONST`,
`EXTERNAL`, ...) are recognized by their shape, so their words are names
wherever Luau allows a name: a `local`, a parameter, a function's name, a
table key. A scene's, a branch's, a choice's or a gather's name is the
story's own, diverted to rather than read as Luau, so it may be any word its
construct's shape allows, Luau's keywords included (`label then`,
`-> then`). One gap remains: the grammar still reads `define` and `store`
inside a function as Sparkdown's declarations where a value or a statement
begins (`local store = 1`, `return define`), and `const` at the start of the
line that continues a list of names (`local a,` then `const = 1, 2`, which is
reported as a missing name), ImpowerGames/impower-internal#1328.

### Math builtins use Luau names, not ink's all-caps form

Sparkdown exposes ink's runtime math builtins under their Luau standard-
library names rather than ink's `FLOOR` / `CEILING` / etc. conventions:

| ink              | sparkdown            |
| ---------------- | -------------------- |
| `FLOOR(x)`       | `math.floor(x)`      |
| `CEILING(x)`     | `math.ceil(x)`       |
| `POW(x, y)`      | `math.pow(x, y)`     |
| `MIN(x, y)`      | `math.min(x, y)`     |
| `MAX(x, y)`      | `math.max(x, y)`     |
| `RANDOM(a, b)`   | `math.random(a, b)`  |
| `SEED_RANDOM(s)` | `math.randomseed(s)` |

Each function has a declaration in [`sparkdown.stdlib.yaml`](../../../../definitions/yaml/sparkdown.stdlib.yaml), under its dotted full name (`math.floor`) and with its arity, and an implementation in [`StdLib.ts`](../../src/ts-vm/StdLib.ts). `joinStdLib` joins the two into the `STDLIB` map, and throws as the module loads when a name has one without the other. The lowerer's [`mapStdLibCallToBuiltin`](../../src/compiler/lower/luau/luauAst.ts) reads the declarations in their generated form, `packages/sparkdown/language/sparkdown.stdlib.json`, via `lookupStdLibBuiltin(receiver, method, argCount)`. So adding a function takes a declaration in the YAML, the regenerated JSON and an implementation in `StdLib.ts`.

See [STDLIB.md](STDLIB.md) for the full coverage matrix — supported
methods, unsupported methods (with implementation notes), and which
ones can't fit the table-driven model (variadic / multi-return /
side-effecting). The goal is eventual full Luau stdlib coverage.

### Narrative-flow builtins live under `count.*`

Ink's `TURNS`, `TURNS_SINCE`, `READ_COUNT`, and `CHOICE_COUNT` builtins
don't have luau-stdlib equivalents (they're ink-specific narrative-flow
queries), so sparkdown groups them under a new `count.*` namespace.
The `count` prefix makes it clear at the call site that these return
numeric _counts_ rather than the things being counted:

| ink                      | sparkdown                 |
| ------------------------ | ------------------------- |
| `TURNS()`                | `count.turns()`           |
| `TURNS_SINCE(-> target)` | `count.turns(-> target)`  |
| `READ_COUNT(-> target)`  | `count.visits(-> target)` |
| `CHOICE_COUNT()`         | `count.choices()`         |

`count.turns` is arity-overloaded — `count.turns()` returns the global
turn counter, `count.turns(-> target)` returns turns since `target` was
last visited. Same conceptual operation ("turn counter against a
reference point"), disambiguated by whether a reference point was
provided. Mirrors `math.log(x)` / `math.log(x, base)` in standard Luau.

`count` is not reserved, so a script may give the name to a value of its own. What a `count.` call reaches then depends on where the name is declared:

- A `store`, a `const` or a top-level `function` named `count` takes the name in every function and scene, with the warning ``Built-in global 'count' is overwritten here; consider using a local or changing the name``. Every `count.` call reads that value: `count.turns()` calls the `turns` it holds, and raises `attempt to call a nil value` when the table has no `turns`, `attempt to index number with 'turns'` for a number, or the same for a function. `count.visits(-> target)`, `count.visited(-> target)` and `count.turns(-> target)` give the script's function the target as any function of the script receives one. A colon call (`count:turns()`) passes the table as the first argument, as it does on any table. A `count` the script assigns takes the name once the assignment has run, and the calls before it reach the builtins.
- A `local` or a parameter named `count` hides the builtin in its own scope, with no warning, and every `count.` call there reads that value in the same way. Where only some paths bind the local, such as after a `choose` block one of whose choices declares it, the call reads the local when it is bound and the builtin when it is not. Outside that scope `count.turns()` is still the turn counter.

`count.visits`, `count.visited` and the one-argument `count.turns` are aliases of ink's `READ_COUNT` and `TURNS_SINCE`. They are listed under `inkAliases` in [`sparkdown.stdlib.yaml`](../../../../definitions/yaml/sparkdown.stdlib.yaml), which `lookupStdLibBuiltin` ([`StdLibSignatures.ts`](../../src/program/stdlib/StdLibSignatures.ts)) reads in its generated form.

### A malformed type annotation is reported only where its type cannot begin

Missing closing delimiters in otherwise readable function, return-pack, table, indexer, generic and `typeof`
types are now also reported in checked Luau, including cast targets. The limitation described below applies to
other malformed type forms.

`local x: number = 1` and `function f(x: number): string ... end` are checked by the type checker ([`docs/compiler/TYPECHECK.md`](../compiler/TYPECHECK.md)), which warns where a value does not match its annotation; as in Luau, an annotation never changes a value at runtime, and the lowerer drops it. Luau's parser also reports an annotation it cannot read. Sparkdown reports the ones where a type is missing or cannot start with the token where one must stand, at any position a type can appear (`local x: = 1`, `local w:` before a line that starts with `local`, `{ a: number | }`, `for k: in pairs(t)`, `local c: : number`, `local y: ?number`), an annotation written with `::` (`local x :: number`), and one with no name before it (`function f(: number)`, `{ a: number, : string }`), with Luau's wording and range, from the type checker's reading of the Luau in the syntax tree. In a scene's or branch's parameters and a `store` declaration, which the checker does not read, the validator gives the same wording and range. Any other malformed annotation, such as `local a: (number, number)`, which lacks the `->` of a function type, gets no diagnostic: Sparkdown's grammar reads an annotation only far enough to find where it ends.

### TypeCast (`::`) is a no-op at runtime

`a :: SomeType` lowers to just the expression `a`. Type-only annotation.

### Functions are Luau's, except where one may be written

Functions are values, `local function` declares a local, and a closure captures variables by reference, as in Luau: `local function add(a) return function(b) return a + b end end` and then `add(1)(2)` gives 3. [`FUNCTIONS.md`](./FUNCTIONS.md) describes how. What differs is where a function may be declared:

- `function name() ... end` in a scene's or a branch's body is an error, ``function declaration must be at the top level``. Write `local function name() ... end` there.
- `local function name() ... end` at a script's top level is an error, as any `local` there is (see "`store` declaration keyword" above). Write `function name() ... end` there, which declares a global.

### `print` writes to the console, and `warn` follows Roblox

`print(...)` hands its text to the player's console rather than to a standard output, and joins its arguments with a space where Luau writes a tab. It never shows text in the story; a function shows text with `display("text")`. `warn(...)` is not in Luau's own library: it follows Roblox's, as a runtime warning the story carries on from.

### Methods: strings and tables have builtin ones

`obj:method(args)` looks the method up on `obj`, through its metatable's `__index` chain, and passes `obj` as the first argument, as in Luau. So `penguin:fly()` on a `new Bird.Penguin()` calls `Bird.Penguin`'s `fly`, or `Bird`'s when it defines none, and a global function is not a method: `t:bump()` raises `attempt to call missing method 'bump' of table` whether or not a global `bump` exists.

What differs is the builtin methods ([`METHODS.md`](./METHODS.md)), which Sparkdown calls on a string or a table:

- Tables have methods without a metatable (`t:find(x)`, `t:sort()`, `t:concat(", ")`), none of which Luau has. `:concat` joins the strings and numbers of a list as `table.concat` does. They return a new value and leave `t` as it was, where `table.sort(t)` and `table.insert(t, x)` change `t`.
- `s:gsub(old, new)` replaces plain text and returns only the new string, and `s:match(pattern)` returns only the first capture. `string.gsub` and `string.match` follow Luau.
- In a colon call, a builtin method's name is taken before the receiver is looked at, so `t:find(x)` does not reach a table's or a `define`'s own function of that name (`find`, `sort`, `insert`, `len` and the rest). Give the method another name, or call it with a dot: `t.find(t, x)` calls the table's own `find`, as in Luau.

### Method shorthand inside `define`

Inside a `define` block, method bodies omit the `function` keyword:

```sparkdown
define Bird.Penguin {
  canFly = false
  fly()
    display("Penguins can't fly...")
  end
  swim()
    self.isSwimming = true
  end
}
```

Standard Luau requires `function name() ... end`. Sparkdown's grammar adds a
`LuauMethodDefinition` rule scoped to `LuauDefine` only — at the top level,
`name()` is still a function-call expression. Each method is a closure with an
implicit `self` parameter, stored in the define's table under its name, and
`new Bird.Penguin()` makes an instance to call it on.

### `declare` and `...` inside `define`

A `define KIND.NAME` is checked against the properties its kind and the
definitions it is built on declare, and a property none of them has is a
warning. Two marks inside a `define` body say that an addition is meant:

```sparkdown
define gadget {
  power = 1
  contacts {
    ...
  }
}

define gadget.phone {
  declare ringtone = "chime"
  contacts {
    mum = "555 0199"
  }
}
```

- `declare KEY = value` and `declare KEY { … }` add a property to the definition
  and to every definition built on it. In Luau, `declare` begins a global
  declaration in a definition file; here it is read only before a property of a
  `define` body or block, in front of `store`, `const` and the other modifiers. A
  property, a method or a value named `declare` keeps its name.
- `...: Type` gives the type of the values of the level it opens.
- `...` on its own opens the level it is written in, so any property may be added
  there. A `...` in a function's parameters or body is Luau's vararg.

Neither mark changes the compiled value. A kind marked
`["$recursive"] = true`, such as `style`, is not checked.

### The types of a definition

Luau has no definitions, so it has no types for them. Sparkdown gives each kind
the type of a sealed table: a property has the type it is annotated with, or the
type of its default, and every definition of the kind has the kind's properties
and its own. The values of a `define`, an `override` and a `replace`, the
definitions that a script names (`item.sword.sharpness`), what `new` makes and the
expressions in displayed lines are checked against these types by Luau's checker,
with Luau's messages, always as warnings; only a wrong value in a `synth` is an
error, with a message of its own, since no sound can be made from it. The modes are Luau's: `nocheck` checks
nothing, and `nonstrict`, the default, and `strict` differ in script code and
displayed lines as they do in Luau, while the values in a definition are checked
the same in both. A type never changes a value. See
[the type checker](../compiler/TYPECHECK.md#the-types-of-definitions).

### `override` and `replace`

`override KIND.NAME { … }` and `override KIND { … }` merge properties into a
definition or into a kind's defaults, and `replace KIND.NAME { … }` starts a
definition again from its kind's defaults. `replace layout` and `replace component`
put a new tree in the place of an old one. Every block applies
after every `define`, in script order, before the story runs, so a block may read
a definition written below it. A `store` or `const` whose value reads a changed
definition starts from the changed value, unless a `define` or a block needs the
value of that `store` first or calls a function of the script.

A block inside a definition, such as `stats { strength = 4 }` or
`stats = { strength = 4 }`, has the fields that it writes and every other field from
the same block of its parent and its kind, in a `define`, an `override`, a `replace`
and in what `new` is given. A list and a table from a variable take the place of
what was there. See [Tables](./RUNTIME.md#8-tables).

`nil` in an `override KIND { … }`, in a block of it too, removes the property from
the kind's defaults, so a definition that has no value of its own reads `nil`. The
table that the block becomes has a mark in the place of each `nil`, which the story
takes out before it merges the table. In an `override KIND.NAME { … }`, `nil` removes the
definition's own value, so the value of its parent or its kind shows again. In a
`define KIND.NAME` or a `replace KIND.NAME` it has nothing to remove. In a nested block,
`nil` gives what leaving its line out gives, so `marks { [1] = 99, [3] = nil }` replaces a
table as `marks { [1] = 99 }` does. Where the
property holds a definition, `equipped { power = nil }` clears `power` in what that
property holds, and the definition itself keeps its value. The context that the compiler
makes does not show what is cleared there where a definition only inherits the property,
or where `nil` removes a numbered item; the context of the running story does.

Script code that assigns `nil` removes only the value of the table it names, as in
Luau: after `& hero.ann.nickname = nil`, `hero.ann.nickname` reads the kind's value
again. A `store` property differs from the others here, since every definition of the
kind gets a copy of its value before the story starts. After `& hero.title = nil`,
`hero.ann.title` still reads its copy, while `override hero { title = nil }` clears
the copies as well.

Neither word is reserved. Each is a declaration only at the start of a line that
goes on as such a header does: a target and then a `{` on the same line, whatever
the braces hold, or a dotted target or a `layout` or `component` with a
name that ends the line. Everywhere else it is a name, so `replace = 2`,
`override(x)` and `{ override = 1 }` read as they do in Luau. In a scene,
`replace the lamp` is story text and `replace the {lamp}` is reported as a
declaration out of place, as `define the {lamp}` is. A `{` inside a comment
(`replace the lamp // {why}`) does not count.

### A module is a `.sdm` file

A file of code that a script loads with `run` is named `.sdm`, so `run helpers` runs `helpers.sdm`. A `.luau` file is not read: nothing in it is compiled or reported, and a `run` that finds only `helpers.luau` is an error that says to rename the file to `helpers.sdm`. See [scripts and projects](../guide/Structure.md#28-scripts-and-projects).

### No `class` declarations

Luau's user-defined classes (`class Name ... end`, `class Child extends Base`, with `public` fields) are an experiment behind its `DebugLuauUserDefinedClasses` flag and not part of the language Luau ships. Sparkdown does not read them: `class` is an ordinary name, so `class Name` is two names in a row, which the grammar cannot finish reading. Sparkdown's classes are `define` blocks (`define Base.Name { ... }`). Upstream's `classes.luau` conformance fixture is skipped for this reason, and so are the type-checker cases that declare a class.

### No `export local`, `export const` or `export function`

Luau's value exports share a file's locals and functions with the files that load it, without a returned table. Luau has written them but keeps them switched off by default, behind its `LuauExportValueSyntax` flag, so they are not part of the language Luau ships. Sparkdown reads them as Luau does with the flag off: the word `export` is an incomplete statement, reported where it stands, and the `local`, `const` or `function` after it is read as a statement of its own. After an attribute (`@native export function`), the error says that the attribute cannot mark `export`. `export type` is not affected. A `.sdm` file that a script loads with `run` shares a function by declaring it without `local`. The type-checker cases that export a value are skipped for this reason.

### No `if local` or `if const`

Luau can name a value and test it in one line (`if local x = value then`, `if const x = value then`, and the same after `elseif`), with the name in scope only inside that `if`. The syntax is behind its `DebugLuauIfLocalSyntax` flag, off by default, and not part of the language Luau ships. Sparkdown does not read it. Declare the local on the line before and test it with a plain `if`. The type-checker cases that use either form are skipped for this reason.

### `"..."` interpolates; `'...'` does not

In Luau, `{expr}` interpolation works **only** in backtick strings — `"..."`
and `'...'` are both plain literals. Sparkdown extends interpolation to
double-quoted strings as well, so these are equivalent:

```
`Hello, {name}!`
"Hello, {name}!"
```

**Single-quoted strings are deliberately left literal**, and they are the
workaround whenever you don't want a brace read as interpolation:

```
return '{'                     -- a literal brace
'{x {y} z}'                    -- a %b{} subject, not an expression
local aaa = '{bbb={ddd=next}}' -- a snippet of code
```

`[[...]]` is literal too (and multiline), and `\{` escapes a single brace
inside a double-quoted string.

Why the split: a brace inside a plain string is ordinary Lua — code
generation, JSON, a `%b{}` pattern subject — so *something* has to stay
literal. Making both quote forms interpolate breaks real Lua source, which is
not hypothetical: it broke two upstream conformance fixtures
(`return '{'` in `tables.luau` swallowed the following code into an
unterminated interpolation; the `%b{}` subject `"{x {y} z}"` tried to resolve
`y` as a variable). Leaving `'...'` alone keeps that code valid while still
giving the common case — a string with a value spliced into it — the
convenient quotes.

Malformed interpolations follow Luau, and are checked against Luau's own
parser tests (ported to
[`InterpolatedStringErrors.test.ts`](../../test/luau-conformance/InterpolatedStringErrors.test.ts)):

| source | diagnostic |
| --- | --- |
| `` `{a` `` | Malformed interpolated string; did you forget to add a `}`? |
| `` `{}` `` | Malformed interpolated string, expected expression inside '{}' (at the string's section that opened it, `` `{ ``) |

Both used to be silent. An unterminated `{` escaped its string and consumed
the rest of the FILE, turning one typo into a cascade of unrelated errors; an
empty `{}` lowered to nothing and DELETED itself from the value, so
`` `a={}; x=3` `` became `a=; x=3`. Luau lexes the first as a `BrokenString`,
which a TextMate grammar cannot reproduce directly, so the equivalent here is
to bound the scope and report it.

Bounding is per-quote (`LuauDoubleQuotedStringInterpolation`,
`LuauBacktickStringInterpolation`) rather than on the shared rule, because the
boundary character differs. The backtick rule sets `applyEndPatternLast` —
nested backtick strings inside an interpolation are legal Luau
(`` `Hello {`from inside {"a nested string"}`}` ``, from upstream
`stringinterp.luau`), so the content patterns must get first refusal before
the boundary is consulted.

An unfinished backtick string is reported as unfinished, but its scope does not end at its line the way Luau's `BrokenString` does: it runs to the end of the enclosing block, so a `}` on a later line belongs to the string rather than to an enclosing table. Luau's lexer tests for this and for `{{` (sparkdown's function-call shorthand, #223, so never a broken token) are ported to [`LexerConformance.test.ts`](../../test/luau-conformance/LexerConformance.test.ts) and kept as skipped cases there.

Both diagnostics apply to `"..."` exactly as they do to `` `...` ``: a
double-quoted string is not a weaker dialect of a backtick one. A string that
genuinely holds braces — a Lua pattern like `%b{}`, or JSON — uses `'...'` or
`[[...]]`.

That has a cost worth stating: because Luau never interpolates `"..."`,
upstream fixtures write brace-containing values with double quotes, and those
lines now need rewriting to the literal form. They are patched at read time in
[`upstreamPatches.ts`](../../test/luau-conformance/upstreamPatches.ts) rather
than edited in place, because re-vendoring is an `rm -rf` + fresh copy
(see `upstream/VENDORING.md`) that would silently discard an in-place edit.
If that patch list grows beyond a handful of lines, treat it as evidence to
revisit the `"..."` interpolation decision rather than as routine upkeep.

One more divergence is deliberate and permanent: Luau rejects `{{` inside an
interpolated string outright ("Double braces are not permitted within
interpolated strings; did you mean '\{'?"). In sparkdown, `{{name}}` /
`{{name(args)}}` is the **function-call shorthand** (issue #223) — it calls
the named function and interpolates its return value — and it works uniformly
in every interpolation context: display text, Sparkle content strings,
field/prop values, and both `"..."` and `` `...` `` Luau strings. (The
shorthand superseded spec decision D3, which briefly made `{{`/`}}`
literal-brace escapes in Sparkle content strings; the literal escape is now
`\{` / `\}` — the same spelling Luau itself suggests.)

### Luau's native 64-bit integers are unsupported

Sparkdown does not support Luau's native 64-bit integer literals, integer
values/type, or `integer` library. This is the deliberate limitation chosen
in [#1309](https://github.com/ImpowerGames/impower/issues/1309#issuecomment-5964149375),
including after that ticket closes; full integer support would be separate
feature work.

Integer-shaped literals such as `0i`, `123i`, `0xABi` and `0b101i` report the
error **Luau 64-bit integer literals are not supported in Sparkdown**. The
error covers the whole literal, including its suffix and underscores. Large
integer-shaped literals receive the same unsupported error; Sparkdown does
not implement native integer range or overflow checks. Luau also accepts
hexadecimal integer spellings with no digits, such as `0xi` and `0x_i`;
these receive the same unsupported error. Zero-digit binary spellings such
as `0bi`, and other malformed spellings such as `123ii`, `0xg` and `1.2.3`,
report **Malformed number**. Ordinary
number literals remain numbers.

The inherited Luau checker recognizes upstream `integer` annotations and
`integer.*` declarations. That recognition does not supply native integer
values or the library at runtime, and an annotation does not convert a number
into a 64-bit integer. Accepting those names in the checker is not evidence
that integer code can run correctly in Sparkdown.

The two upstream fixtures `conformance/integers.luau` and
`conformance/integers_regspill.luau` remain intentional exceptions to the
Luau parser oracles: Luau accepts their integer syntax, while Sparkdown
rejects their unsupported literals. The parser disagreement is retained,
not fixed. The runtime conformance harness also skips these two files
because they require Luau's native integer implementation. The decision in
#1309 and this section remain their tracking references after issue closure.
Active diagnostic coverage lives in
[`UnsupportedIntegerLiterals1309.test.ts`](../../test/luau-conformance/UnsupportedIntegerLiterals1309.test.ts).

### Malformed literals and statements are diagnosed in Luau's words

Luau's parser tests for malformed input are ported under [`test/luau-conformance/`](../../test/luau-conformance/) (`*Errors.test.ts`), one file per area, with every upstream snippet and message quoted verbatim. A case sparkdown does not match is a `describe.skip` whose name states the reason, so the gap is visible in the test report rather than silently absent.

Literal-level diagnostics match Luau's wording exactly:

| source | diagnostic |
| --- | --- |
| `"\xFO"`, `"\u{}"`, `"\359"` | String literal contains malformed escape sequence |
| `` `\xQQ {1}` `` | Interpolated string literal contains malformed escape sequence |
| `"abc` (no closing quote, or a newline before it) | Malformed string; did you forget to finish it? |
| `` `a {b} c `` (a backtick string's last section unfinished on its line) | Malformed interpolated string; did you forget to add a '`'? |
| `` `a {b`) `` (a string its line ends inside, after an interpolation's expression) | Malformed interpolated string; did you forget to add a '}'? |
| `123x`, `0b123`, `0xg`, `1..2` | Malformed number |
| `--[[unfinished` | Expected identifier when parsing expression, got unfinished comment |

Luau's lexer fails these as `BrokenString` / `BrokenComment` / a number that does not convert; a TextMate grammar cannot fail a token, so the [`ValidationAnnotator`](../../src/compiler/documents/annotators/ValidationAnnotator.ts) recognizes the shapes instead: a string node that ends at its line with no closing quote, a block-comment node with no closing part, an escape node whose digits are missing or out of range, a number whose next character is a letter, digit, `_` or `.` (the grammar reads `123x` as the number `123` followed by `x`, so the diagnostic is what tells the author). A string with no closing quote ends at its line, as Luau's lexer ends it, so the function around it keeps its `end` and the lines after it are read as written (I-1318). The number check applies wherever a Luau number appears, which includes `define` and `config` field values (`version = 1.0.0` is malformed there, as it is in Luau); `style` and `theme` values are unit values rather than Luau numbers, and the inline text command's control argument is excluded, so `8px`, `1rem` and `<1.5x:...>` are not flagged.

These literal cases are deliberately different:

- `\u{110000}` through `\u{7FFFFFFF}` are malformed escapes to Luau's parser (its own `utf8.luau` writes `"\u{110000}"` only as Lua 5.4's), and in Luau code Luau's error is reported for them (I-1322). Where the grammar's own check reads a string (outside the Luau a type checker reads) they are accepted, and since a JS string cannot hold a code point above U+10FFFF, they lower to U+FFFD.
- Native integer literals are unsupported as described above; malformed integer spellings such as `0xABii` retain **Malformed number** rather than Luau's **Malformed integer**.

Every syntax error Luau's parser reports in a pure-Luau body (a function's own Luau, its header and its body, and a `.sdm` or `run` file) is reported, in Luau's words at Luau's range, from the type checker's reading of the Luau in the syntax tree ([`docs/compiler/TYPECHECK.md`](../compiler/TYPECHECK.md)), Luau's recovery from the first included (I-1322): a missing or malformed expression (`local y = 1 +` before `local`, `f(1,)`, `t.a.`, `{}.x`), a statement that is a value but not a call (`x + 1`, with `Incomplete statement: expected assignment or a function call`), a reserved word as a table key (`{nil=1}`) and a table type with two indexers, a function with no valid name (`function +()`, `local function ()`), a parameter with no comma before it (`function f(a: number b)`), an unexpected token, a non-variable assignment target, an ambiguous call across a newline, a method call whose name is on the next line (`flag:` then `Hello there.`, read as the method `Hello`), and a block that took its function's `end` (`while true` with no `do`), which Luau reports as the function left open at the end of the input, with its `did you forget to close` suggestion. Where the validator reports the same error, the type checker's report stands in its place. A story statement's Luau, bounded by its line, keeps its earlier reporting, one owner for each error (#931, #1907). Two ranges differ from Luau's on purpose: an error at the end of a unit's Luau begins where the unit's text ends, which in a `.sd` document is before the line after the Luau rather than at it, and a missing type's range ends with the line it is missing from. An `end` at a script's top level that closes no scene, branch or block is reported on the `end` (`Expected <eof>, got 'end'`), and text after a scene's or branch's name or parameters is reported on its header line, except a `--` comment, which is a comment there. A line of a scene that starts with a keyword and goes on after what belongs to it has one report, Sparkdown's own, and Luau's errors for that line are left out (`TEXT_AFTER_KEYWORD`).

Luau's statement errors that are still not matched are the `describe.skip` groups in `StatementErrors.test.ts` and `TableErrors.test.ts`, among them a missing `end` that Luau's indentation hint pins on an inner block, which the grammar closes at the nearest `end`; statements after a `return`, `break` or `continue`, which Sparkdown reads (see above); non-ASCII text where a name is expected, which is narrative; and Luau's error limit. The bodies the type checker does not read (a `define`'s methods, a Sparkle handler's closure) report every syntax error of their lowerer's reading of the body alone, in Luau's words at Luau's range, as a function's body does (I-1368). Where the validator reports one in the same words, the reading's report stands in its place. A closure's reading closes the function value it runs as with an `end` the author did not write, at the closure's `}`: an error there is reported at the `}` and names it (`got '}'`), and the end of input the reading meets past that `end` is no part of the closure. Where the validator and the reading word one mistake differently, both are reported in these bodies, where a function shows the validator's alone: `` `a {}` `` (`` `{}` `` and `'{}'`) and `1i` (64-bit integers unsupported, and **Malformed number**). A malformed type annotation is reported only where its type cannot begin (see "A malformed type annotation is reported only where its type cannot begin" above), and Luau's tests for the rest are recorded in `TypeAnnotationErrors.test.ts`; Luau's compiler-side errors about register limits and `continue` jumping over a local are recorded in `CompilerErrors.test.ts`.

### A value on the line after `return` counts only when `return` starts its line

In Luau, `return` reads an expression list that may begin on the next line. Sparkdown does the same when `return` is the whole of its line (a comment may follow it): the next non-blank line is the returned value unless it begins with `end`, `else`, `elseif`, `until`, `local`, `return`, `break`, `do`, `while`, `repeat`, `for` or `;`. A line beginning with `if` or `function` is read as the value, because both can start an expression. A `return` after any other code on its line, such as `if x then return`, `for i = 1, 3 do return`, `local t = 1 return` or `function f() return`, ends at that line, so a value written on the next line is not returned and never runs, and no error reports it (the `UnreachableCode` lint warns about it only in some layouts). Write the value on the `return` line, or start a new line with `return`.

The grammar decides this from the `return`'s own line, and narrative code reaches the same rule through `&` statements, where the next line is prose: `& return`, `& f() return`, and forms that put a block keyword before `return`, such as `& repeat return` and `& y = if c then 1 else return`. So a `return` after other code has to end at its line.

### A block of a scene takes a line for each part

In Luau, `if rich then gold = 0 end` may stand on one line. In a function's body, in braces and after an `&` it does in Sparkdown too. On a line of a scene or a branch that starts with the keyword, or that has it right after an arm's `|` or `=>`, only a `//` comment may follow the header, a clause or the closing word, so that the first word of a line tells whether it is text ([the guide's Keywords chapter](../guide/Keywords.md)).

### An if expression continues on a line that begins its next clause

In Luau, an if expression reads across line breaks like any expression. Sparkdown reads it across a line break only where the next line begins the clause that comes next or continues the one before it: a condition continues onto a line that begins with its `then`, and a `then` arm onto a line that begins with its `else` or `elseif`, and either continues onto a line that begins with `.name`, `:name`, `[`, `-`, another binary operator or `::`. After the `else` arm's value, a line that continues a value in Luau code (a function or other Luau block, where the same lines continue any value) extends the `else` arm, which runs to the end of the expression as it does in Luau (`else 2` then `+ 1` reads as `else 2 + 1`). In a narrative body, a line after the expression is narrative, as it is after any other value. A `then` or `else` at the end of its line takes its value from the next line, unless that line begins a statement (`end`, `until`, `local`, `return`, `break`, `do`, `while`, `repeat`, `for`, `;` or a named `function`). A value on the line after a `then` must be indented: at the start of a line it reads as the line after the expression, and the `then` arm is reported as having no value. An `if` that begins a line where a value is read, such as a nested if expression on the line after `then`, begins an if expression.

```sparkdown
store y = if c
  then 1
  elseif d
  then 2
  else 3
```

Any other line ends the expression. So an `if` alone at the end of its line, with its condition on the next line, ends the expression early, and so does a condition or arm whose next line begins with a value rather than one of the forms above. Sparkdown then reports the part the expression lacks in Luau's words: "Expected 'then' when parsing if then else expression", "Expected 'else' when parsing if then else expression", or "Expected identifier when parsing expression" for a missing condition or value. Start the condition on the `if` line. The grammar decides where an expression ends from the start of each line, without seeing the lines after it, so this is what keeps an if expression whose `then` or `else` is not yet written from reading the lines below it into itself.

A whole `{…}` interpolation in display text is Sparkdown's inline conditional, which may leave out its `else` (`{if has_key then "The door opens."}`); an if expression anywhere else needs one, as in Luau.

### Four of Luau's lints, and no lint directives

Sparkdown reports Luau's `LocalUnused`, `UnreachableCode`, `DuplicateCondition` and `ForRange` lints with Luau's messages, lacks the other rules of Luau's linter, and has no `--!nolint` or other `--!` directives to silence them. [`docs/compiler/LINTS.md`](../compiler/LINTS.md) lists which lints sparkdown has, lacks and omits, and where its four rules report less than Luau's do.

### A top-level line that begins with an attribute is Luau

A top-level line of a `.sd` script that begins with a Luau attribute, `@` glued to a name or to `[` (`@native`, `@[deprecated]`), is Luau wherever its function stands. The function may be on the same line, after comments, or on a later line at any indentation. A line of attributes with no function after them reports Luau's missing-function error. Story text may not begin with an attribute. This is the maintainer's decision on the question #921 left open, made for #1924.

A write keeps its `@`:
- A spaced write (`@ target: text`) is never an attribute.
- An unspaced write whose target is a name or a dotted name path (`@hud: text`, `@hud.panel: text`) stays a write, since Luau never follows an attribute with `.` or `:`.
- Any other unspaced target (`@my target: text`) begins a Luau line, so write it spaced: `@ my target: text`.

`@` elsewhere in a story line (`Mail me @ home`) stays story.

### Regex literals: `@/pattern/flags`

Not a Luau form at all. A regex literal is raw, so a pattern keeps single
backslashes instead of the doubled ones a string needs
(`"/([\\p{L}]+)/u"` → `@/([\p{L}]+)/u`), and its `{n,m}` quantifiers cannot
collide with `{expr}` interpolation. It lowers to the verbatim
`/pattern/flags` string — sigil dropped, delimiters kept — so it is
interchangeable with the quoted form at runtime.

**The `@` sigil is load-bearing.** A bare `/pattern/` cannot be distinguished
from division in this tokenizer, and no amount of tightening the pattern fixes
it. Languages that allow bare `/re/` (JS, Ruby, Perl) lex with parser feedback:
the lexer is told whether it is at an operand or an operator position. A
TextMate rule is handed a slice with no such state, and lookbehind is
unavailable for the same reason, so there is nothing to condition on. Both
placements were measured and both fail — in operand position the rule never
fires at all (`LuauArithmeticOperation` claims the leading `/` first), and
ahead of that rule it fires in operator position too, so
`{10/2} and {10 / 2}` lexed `/2} and {10 /` as a regex.

`@` works because every other `@` rule requires an identifier, `[`, `(` or `=`
after the sigil (`@attribute`, `@[attribute]`, `@has(...)`, `@click=`), so none
of them can match `@/`. It also leaves `/` as the familiar delimiter, which matters: `/` is the
one candidate that appears in **zero** of the built-in patterns, whereas `!`
(`[!?]`, intonation), `:` (`(?:`) and `|` (`(?:^|\b)`) are all common inside
them and would need escaping.

The regex BODY is tokenized into anchors, character classes, quantifiers,
groups and alternation — the same breakdown VS Code's TypeScript grammar gives
a JS regex — rather than being one flat string.

### Sparkdown additions on top of Luau

These don't exist in stock Luau:

- **Display lines** — `:`-prefixed inline forms (`: Hello world`) and block
  forms for `dialogue`, `action`, `heading`, `title`, `transitional`, `write`.
- **Choices** — `+ choice text -> target`.
- **Diverts** — `-> target` for unconditional flow.
- **Threads** — `<- thread_name`.
- **Gathers** — `- (gather_name)`.
- **Scenes / branches / knots / stitches** — top-level navigation structure.
- **Tags** — `# tag` after a line, captured into `currentTags`.
- **Asset lines** — `[[image]]` and `((audio))` mid-line or as their own line.
- **Front matter** — `---` delimited block at the top of a file; each field
  becomes a `# key: value` tag.
- **`define` blocks** — sparkdown's OOP shorthand for typed structs with
  properties and methods. Inheritance via `define KIND.X as Y { ... }`.
- **`display(...)`** — shows a line of text from Luau code, given as one or more values or as a display table.
- **`\` line-join** — preserves a single newline between two lines while
  treating the second as plain text. Like glue but newline-preserving.
- **`debug.console`** — `debug.console.open()` and `debug.console.close()` open and close the player's console, beside Luau's `debug.info` and `debug.traceback`. The web editor opens its Problems panel, and a standalone game shows its console drawer. Neither function does anything in a scrubbed preview.

---

## Resolved divergence: Pico root font-size vs. `config.ui.reference_resolution`

Historically, the Pico showcase (`docs/sparkle/pico-showcase.sd`) differed from
the Pico CSS reference page because `builtins.sd` used `rem` pinned to a fixed
`16px` document root font-size (adjusted only via the now-retired
`config.ui.root_text_size`), while Pico's root font-size scaled with the
viewport (`100%` to `131.25%`, resolving to `18px` at the comparison width).

`builtins.sd` now authors its UI in `1920×1080` logical `px` with
`config.ui.scale_with_screen_size = true`, and `config.ui.root_text_size` has
been removed. `docs/sparkle/pico-showcase.sd` rescales uniformly to match
Pico's `18px` comparison density via `config.ui.reference_resolution = { width = 1707, height = 960 }`
without mutating the host document's root font-size.

---

## Runtime / serialization quirks

These don't affect the source language but can surprise anyone inspecting the
compiled bytecode or driving the runtime directly.

### Whole-number floats are serialized as `"<n>.0f"` strings

The JSON wire format distinguishes `7` (int) from `7.0` (float) by emitting
the latter as the string `"7.0f"` rather than the bare number `7`.
[`SimpleJson.Writer.WriteFloat`](../../src/ts-vm/SimpleJson.ts) emits the
marker; `JsonSerialisation.JTokenToRuntimeObject` recognizes it (via
`/^([0-9]+.[0-9]+f)$/`) on the way back in. Without this, `7 / 3.0`'s `2.333…`
would round-trip as `2`.

### A story runs from `program.chunks`

`SparkdownCompiler.compile()` returns a `program` whose `chunks` is what a story runs from: `new ProgramStory(program.chunks)`. See `testStory` in [`engineUnderTest.ts`](../../test/engineUnderTest.ts).

### Internal whitespace is not collapsed

The inkjs engine was patched to disable whitespace collapsing in the output
stream — sparkdown treats whitespace (including number of spaces between
words) as semantically meaningful for typing-pace effects. See
[`src/inkjs/README.md`](../../src/inkjs/README.md) for the engine-fork rationale.
