# First-Class Functions (design sketch)

> **Status**: design — no implementation yet. This document scopes the
> work needed to support anonymous functions, nested function
> definitions, function-valued return/assignment, and chained
> function/method calls.

## Guiding principle: sparkdown is a superset of Luau

Every valid Luau program is also a valid sparkdown program with
identical semantics. Sparkdown adds narrative-flow primitives (scenes,
branches, choices, divert syntax, display interpolation) on top of
the Luau substrate, but core Luau language features must match Luau
exactly. This includes:

- **Lexical scoping** with block-scoped `local`.
- **Capture-by-reference closures** — inner functions see mutations to
  outer `local`s.
- **`local function f()` recursion** via the standard Luau desugar
  (`local f; f = function() ... end`).
- Operator precedence, associativity, error semantics, etc.

When sparkdown extends Luau, the extensions live in sparkdown-only
keywords (`scene`, `branch`, `store`, `const`, `& ` action, `* ` choice,
etc.). They never shadow or alter Luau's core semantics.

Sparkdown's current function model is **expression-only and statement-named**:
```sparkdown
function double(x)
  return x * 2
end
```
A function is a named, top-level construct. It can be *called* but not
*passed around* — there is no first-class function value. All the
deferred predicate methods in [METHODS.md](METHODS.md) (`:map`,
`:filter`, `:reduce`, `:findindex`, …) are blocked on this.

The four features the user listed for "next" all hinge on the same
core lift:

| Feature | What's needed |
| ------- | ------------- |
| Anonymous functions | Function-expression syntax + a runtime function value |
| Functions inside functions | Function definitions allowed in nested scope; scope-chain semantics |
| Returning functions | Function value as a `return` operand; storable in `store` / `local` |
| Chained calls | Lowerer support for `a():b():c()` / `f()()` |

Three of the four (anonymous, nested, returning) are facets of the same
**first-class function value** lift. Chained calls are a smaller,
mostly-orthogonal lowerer change that doesn't need the runtime lift —
worth doing as a standalone Phase 0.

---

## Phase 0: Chained function/method calls (no runtime lift)

Currently `lowerMethodCall` recognizes a single `LuauAccessPath` ending
in a `LuauFunctionAccessor` paired with a sibling `LuauParenthetical`.
It does not recursively handle `a:b():c()` — only the first pair.

**Scope**: extend `lowerExpression.ts` so each consecutive
`access-path + parenthetical` (or `value + parenthetical`) tuple folds
into an `IndexExpression` / `FunctionCall` chain whose receiver is the
*result of the previous step*.

**No runtime change needed.** Functions still get called by name; what
changes is how the lowerer threads the receiver through the chain.

**Unblocks**:
- Cleaner method composition: `a:union(b):concat(",")` (was already
  noted as a gap in the Methods test)
- `string-literal:method()` form (also noted)
- Function call followed by method: `compute():len()`

---

## The big design decisions (Phases 1+)

### Decision 1: Closure semantics — capture-by-reference ✅

**Locked in: capture-by-reference, matching Luau exactly.** Inner
functions see mutations to outer `local`s. Required by the
superset-of-Luau commitment.

```sparkdown
function make_counter()
  local n = 0
  return function()
    n = n + 1
    return n
  end
end

function count_to_three()
  local c = make_counter()
  c() -- 1
  c() -- 2
  return c() -- 3
end
```

The returned closure holds a reference to `make_counter`'s `n`
binding. The outer call returns, but the binding survives because the
closure points at it. Each invocation reads and writes the same slot.

**Engine implications**:

- A function call's `local` bindings can no longer live purely on the
  callstack — if any escape via a returned/stored closure, they need
  heap lifetime. In JS terms, this falls out naturally: a frame is just
  a `Map<string, AbstractValue>` object, and as long as any closure
  references it, the JS garbage collector keeps it alive.

- Each function call creates a fresh `Environment` (the new heap object).
  The environment carries a reference to its *defining* environment (set
  at closure-creation time), not its caller's environment. This is the
  "static link" model — Luau / JS-style lexical scope.

- Variable lookup for a free name walks the environment chain:
  current frame → defining frame → its defining frame → ... → globals.

- Variable mutation looks up the binding and writes in-place. Since
  closures share environment references, mutations are visible to all
  closures that captured the same frame.

**`store` and a top-level `const` are exempt** — they're global, not
lexically scoped. References to them go straight to globals, not
through the environment chain. A `const` inside a function is a local
of its block, like Luau's (`docs/runtime/DIVERGENCES.md`).

**A scene and a branch** hold their locals as a function holds its own. A scene opens a scope of its own in the frame it runs in, and a branch opens one nested in its scene's (`flowScopesOf`, `ts-vm/ProgramStoryState.ts`). A flow's parameters, its `local`s and its `local function`s are bound in its scope, and a `choose` block's choices declare in the scope around the block, each choice's body holding its locals up to the next choice. After the block, and in its `then` clause for any choice but the last, a closure captures a choice body's local by name, so it reads the local only when that choice ran, and a call through a name the local shares with a stdlib namespace (`math`) reaches the builtin. A scene never enters a branch by itself: its own lines skip its branches, and a branch runs only when the story goes to it. A divert to a scene, or to a branch of another scene, closes the flow scopes the frame holds and opens fresh ones (`ProgramStory.keptFlowScopes`), so the locals the flow declared earlier are nil there, as Lua refuses a `goto` into a local's scope; a jump to a label of the same flow keeps them. A divert from a scene or one of its branches to a branch of that scene, or to a label in one, keeps the scene's scope and opens a fresh one for the branch, so the branch reads the scene's parameters and locals as the scene's own lines do; a divert from one of its branches to a label in the scene's own body keeps the scene's scope and closes the branch's, so the label's lines read the scene's values and the branch's locals are nil there. A closure written in a branch captures its scene's parameters and the locals the scene's lines declare above it, as a closure in a nested function captures its enclosing function's locals; in a branch another scene's divert enters, those are nil. A tunnel runs in a frame of its own, so its flow reads none of the caller's locals and leaves them as they were when it returns, except that a tunnel from a scene or one of its branches into a branch of that scene, to a label in one or to a label in the scene's own body, binds each name of the caller's scene scope in its own scene scope as a cell on the caller's binding (`ProgramStory.shareSceneScope`), so the branch reads and writes the scene's values. A thread enters its flow with fresh flow scopes, so it reads none of the spawning flow's locals, even in a branch of the spawning scene. A save holds every scope of each frame, the flows' among them.

**A function or a `define`'s method written at the top level** reads the global of each name its body reads that none of its own scopes binds, or the builtin of a stdlib name (`count`, `math`, `table`), as a Luau function cannot read another function's locals: a `local` at the top level is a compile error, and a scene's or a branch's locals are that flow's. A define's method captures the names its body reads when its table is built, a pointer at the global of each name, so a closure of the method that a save holds passes the parameters the method binds. The root frame is the story's own frame, where scenes and branches run. The compiler decides which of its scenes' and branches' locals and parameters each name a closure reads takes (`RootLocals`), and records the answer, so an incremental compile lowers a closure again when a `local` written, removed or moved above it changes it. A scene's or a branch's `local` or parameter, written outside a function and a block, whose name the document declares more than once that way keeps the cell of its binding in a slot (`name$<ordinal>$<document tag>`), which a later declaration of the name closes on its value and leaves in place, and a closure built in the root frame captures the slot of the declaration it reads (`VarPtr` with `ROOT_SLOT`); such a declaration costs two more instructions (a `VarPtr` of the name and a `SetVar` of its slot). A save written before the slots holds none: a closure captures the binding of the name by name, as the engine that wrote it did, until a declaration of the name runs, which keeps that binding's cell in the slot `name$0` before it replaces it.

**A closure** (a function value, a `local function` in a scene, a branch or a function, `function t.f`) is built where it is written and captures there the locals it reads, as Luau's does (#822), the flow's locals in scope among them: it reads and writes them, shares their cells with every other closure over them, and keeps them once the flow has moved on. A `local function` is a local bound to its closure from the line after its own, as Luau's is, so a line above it reads the global of its name. A scene's local named like a scene reads the local, in a closure as in the scene's own lines, not that scene's visit count. A save that holds a closure built inside a scene's or a branch's `local function`, written by an engine that made such a function a story function, names a function this program does not have: the load warns that the function value names nothing, and calling it fails. A name the document declares only where it is not in scope at the closure (another scene's `local`, or one declared below the closure) is captured at the global. A name a `store`, a `const`, a top-level function or a stdlib entry would answer is captured like any other where a local of the flow takes it at the closure, so a closure written after a `local` of the name reads the local (I-1365), and one written before it reads what the name names there. A top-level `local` is a compile error, so the `local` that shadows a `store` or a `const` is a scene's, a branch's or a choice's.

**Inside a block a statement of a flow's body opens** (an `if`, a `do`, a loop, an `&` line's `for` or `while`), a closure, and a function written there, captures its names by name until I-1468: a closure captures a name it reads, which reaches the block's own local or loop variable, and a name a `store`, a `const`, a top-level function or a stdlib entry would answer is captured where a local of the block or of a flow around it is in scope at the read (`rootLocalAnswerIgnoringBlocks`). A function statement written there captures nothing and reads the global. The converter reads a block's later statements apart from its earlier ones, so a later statement reads the block's locals as globals, and the compiler does not follow the block's own bindings: inside the block a name reads whatever binding of it the frame holds as the closure is built, the flow's own or a block's around it, and the global where neither binds it. Code on the same line after the block's `end` reads the flow's `local` in scope again.

A `define` written in a function has its methods read
that function's locals through a global cell for each
(`DefineCellBinding`), which the define's line points at the running
call's local, so they read the locals of the last call that ran it,
and a save keeps the cell. The converter's reading of a function's
body leaves a define out, so each function's capture scan reads the
methods of the defines written in it too (`defineMethodReads`), at
the define, where a local of the function or of a function between
it and the define binds a name as Luau scopes it: the functions
between a method and a local of a function further out capture that
local (I-1373). A define written in
another define's method is read with that method, so each scan reads
each define once. A top-level define's method leaves out the names
only the defines written in it read, so its captured parameters,
which a save of its closure passes, stay what its own body reads. A direct call of a stdlib
name or a member of a stdlib namespace (`type(x)`, `math.abs(x)`)
still calls the builtin whatever local takes its name, in a function
as in a scene.

A property of such a `define` whose value or bracketed key reads a local visible at the define's line, or the function's `...`, takes its value when that line runs (`splitLineProperties` in `lowerLuauDefine.ts`): the line evaluates the value and stores it in the define's table, each time it runs, in the order the properties are written and after the methods' cells are pointed. A method called after the line runs reads the value it left, and a later change of the local does not change it. Where a later property or a method of the define repeats the name, the table holds that one, as it does when neither reads a local. A computed bracketed key that follows such a property is stored when the line runs too, so the entries keep their order, and a store under a computed key leaves alone a later entry or a method the table already holds under that key. A property that reads no local is in the table from the start of the story, and so are the fields of a `{ … }` value that read none, except in a list, which is left out whole until the line runs. The capture scans read these values as they read the methods (`definePropertyReads`), so the functions between the define and a local of a function further out capture that local.

> **Note on iteration variables**: numeric `for` (e.g. `for i = 1, 10 do`) drives a hidden index, and the user variable `i` is a fresh copy of it each iteration, so a body write to `i` does not change how the loop iterates (`test/luau-conformance/LuaLoops.test.ts`). Loop variables are declared by the loop itself, so numeric and generic `for` loops compile inside anonymous functions and may shadow an outer local (`test/luau-conformance/ForLoopVarCapture.test.ts`).

### Decision 2: Function value runtime representation — new `FunctionValue` ✅

**Locked in: new `FunctionValue` type** (`ValueType.Function`).

A function value carries:
- A reference to the function's compiled `Container` (the body's
  runtime path).
- A reference to the `Environment` it was created in (the static link).
- The parameter list / arity for call-site validation.

`DivertTargetValue` stays as-is for explicit divert-target literals
(`-> some_scene`); function values are a distinct type because they
need to carry the captured environment, which a plain path can't.

**Runtime invariants**:
- `FunctionValue` is **not serializable**. Per D6 (no function values
  in store-reachable state) and D8 (no mid-function saves), a
  `FunctionValue` can never appear in save state. If the save-state
  serializer ever encounters one, it raises an error — that's a bug
  in the deep-check, not a serializable edge case to handle.
- `typeof(f)` returns `"function"` (matches Luau).
- `f == g` is reference-equality (matches Luau).

### Decision 3: Anonymous function syntax — Luau-style only ✅

**Locked in: Luau-form only** (`function(args) body end`). No arrow
form. One syntax to teach; matches the rest of sparkdown's
Luau-flavored choices.

Sparkdown today reserves `function ... end` for *statement* form.
Allowing the same shape at expression position is straightforward — it
just needs grammar disambiguation: a `function` keyword at expression
position starts an anonymous function; at statement position it starts
a named definition.

```sparkdown
function examples(arr)
  local double = function(x) return x * 2 end
  return arr:filter(function(x) return x > 10 end)
end
```

### Decision 4: Nested function definitions

Once anonymous functions land, named nested functions reduce to sugar
over the anonymous form, as Luau's do. A `local function inner()`
inside another function declares a local, `local inner; inner =
function() ... end`. A plain `function inner()` declares nothing: it is
the assignment `inner = function() ... end` (I-1422).
```sparkdown
function outer()
  function inner()  -- syntactic sugar
    ...
  end
  return inner
end
```
desugars to:
```sparkdown
function outer()
  inner = function()  -- the anonymous form
    ...
  end
  return inner
end
```

So `inner` is the variable the name resolves to where the statement is
written:
- a local of `outer`, or a parameter;
- a local of a function around `outer` (I-1349);
- otherwise the global `inner`, which every other function and line of
  the story reads once `outer` has run.

A `store`, a top-level `function` and any other global
of the name, in this script or another, are all assigned. A function
statement never declares a hidden local of the function it is written in.

### Decision 5: Chained method calls on function results

`f():m()` — call `f`, then call method `:m` on its return value.
This works automatically once Phase 0 lands AND function values are
callable as the receiver of a method call (which they would be — same
as any other value).

`f()()` — calling the result of `f` as a function. Requires the
expression grammar to recognize `<value-expression>(args)` as a
function call. Currently the call syntax is anchored to a *name*
(`LuauFunctionCall` ≈ `<identifier>(args)`).

**Recommendation**: extend `LuauFunctionCall` (or add a sibling rule)
to accept a parenthetical at any value position in the access-path
chain. Same lowerer machinery as chained method calls.

---

## Implementation phases (sequenced)

Because we committed to full Luau semantics (capture-by-reference
closures), the engine work for `Environment` + `FunctionValue` is
required up-front. Phasing focuses on landing the engine machinery
first, then layering syntactic surfaces on top.

| Phase | Scope | Independent? |
| ----- | ----- | ------------ |
| 0 | Chained method/function calls in the lowerer (`a:b():c()`, `f():g()`, `f()()`) | Yes — no runtime change. Worth doing first; fixes the chained-method-call gap surfaced during METHODS implementation. |
| 1 | Runtime: `Environment` heap object + per-call environment chain. Variable lookup/mutation walks the chain. **No new syntax** — invisible refactor of how `local`s are stored. | Self-contained. Existing tests should all still pass; this is plumbing only. |
| 2 | Runtime: `FunctionValue` type (path + captured environment). Compile-time: function references at expression position (`local f = some_named_function`). Runtime: invoking a `FunctionValue`. | Builds on 1. |
| 3 | Grammar + lowerer: anonymous function expressions (`function(args) body end`). Each anonymous function definition snapshots the current environment as its static link. Closures work automatically because of Phase 1+2 machinery. | Builds on 2. |
| 4 | Grammar + lowerer: nested `function name() ... end` blocks. Sugar over `name = function() ... end`, and `local function name` over `local name = function() ... end` (with the Luau pre-declaration trick for recursion). | Tiny once 3 lands. |
| 5 | Implement deferred predicate methods (`:map`, `:filter`, `:reduce`, `:find(fn)`, `:findindex`, `:foreach`, predicate `:sort`, `:some(fn)` / `:every(fn)`, `:gsub(pat, fn)`). | Builds on 3. Each is ~10 lines in MethodDispatch.ts. |

Order rationale:
- **Phase 0** is independent and fixes a known gap, so do it first.
- **Phase 1** is the deepest engine change but invisible to authors —
  refactoring how `local`s are stored to use the new `Environment`
  type. Doing this *before* function values means we never have a
  half-state where closures exist but capture is broken.
- **Phase 2** is when function values become observable to authors.
- **Phases 3–5** are syntax surfaces that fall out of the underlying
  machinery.

---

## Resolved decisions

- **D1. Closure semantics**: capture-by-reference (full Luau). ✅
- **D2. Function value type**: new `FunctionValue` (`ValueType.Function`)
  carrying path + captured environment. ✅
- **D3. Recursion**: handled by Luau's `local function f` desugar —
  the local binding is created *before* the function value is built,
  so the closure captures the binding-that-will-hold-itself. No
  special-casing needed at the engine level. ✅
- **D4. Anonymous function syntax**: Luau-form only
  (`function(args) body end`). No arrow-form. ✅
- **D5. Declaration placement**: a script's top level holds declarations only, in `main.sd` as in every other script: a display line, a choice, a divert, an assignment, a call, an `if` / `for` / `while` / `do` block and a marked line that runs (`& x = 1`, `& f()`) are each a compile-time error there ("statement must be inside a scene or branch; the top level holds declarations only"), and the story starts in the scene named `start`, which any script may declare. A hoisted declaration (`store`, `const`, `define` and the definitions written like one, `function`, `type`) is written at a script's top level. Each one inside a scene or branch body, at any depth, is a compile-time error, since it takes effect when the story starts wherever it is written; a `store` declaration inside a `function` or a block (`if` / `for` / `while` / `do`) is one too. A `const` or a `define` inside a function is the function's own, as in Luau. A top-level `run` declares too: its file runs once with the declarations when the story starts, after every global has its value, so the globals it defines exist in every scene a route enters; a `run` inside a scene or a branch runs its file where its line stands. A `local` binding is written inside a scene, branch, choice body or function; one at the top level, or in a block of the top level, is a compile-time error. Assignments to existing `store` variables are allowed in scenes, branches and functions, never at the top level: functions are the standard way to encapsulate state-mutating logic, and `& name = value` sets a store where a scene runs. ✅
- **D6. Function value in a `store`** (deep): forbidden — `FunctionValue`
  cannot appear anywhere reachable from a store (including nested
  tables). Compile-time error for the literal case
  (`store x = function ...`), runtime error at any store-reachable
  write that would introduce a function value (catches nested-table
  cases like `handlers.click = h`), and a save-state serialization
  error as the final backstop. Authors who want a "persistent callable"
  use a top-level `function` declaration; for a "persistent target",
  they use a `divert-target` literal (`store x = -> scene_name`). ✅
- **D8. Mid-function save is impossible.** Since functions are
  expression-only (cannot yield to display statements or choices —
  closed-by-design per DIVERGENCES.md), no save point can occur with
  a function frame on the callstack. All transient locals and captured
  environments are gone by save time. This is the architectural
  guarantee that makes the "environments never appear in save state"
  invariant hold. ✅
- **D7. Storage strategy**: every `local` allocates on the heap (in
  an `Environment` object). No escape analysis. Heap allocation has no
  save-state cost because locals aren't serialized. ✅

## Save state, rollback, and isolation

Sparkdown draws a sharp line between **persistent state** and
**transient runtime state**:

- **`store` and a top-level `const`** are the only persistent variable
  kinds. They declare top-level globals. Save state contains exactly the
  top-level `store` values (plus narrative flow position, read counts,
  random seed, etc. — all already handled by inkjs's existing
  serializer).
- **`local`** is transient runtime state. Locals are created when a
  scope is entered (function call, scene body, block) and destroyed
  when nothing references them anymore. They do **not** appear in save
  state.

### The `store` placement rules (compile-time enforced)

Two rules, both compile-time errors. The key distinction is between
**declaring** a new persistent variable (the `store` keyword
introducing a binding) and **updating** an existing one (a plain
assignment to a variable whose binding was declared elsewhere).

> **R1: `store` *declarations* cannot appear inside a `function` body or
> any block (`if`/`for`/`while`/`do`).** Declarations introduce a new
> persistent variable; the persistent-state namespace must be visible
> at file load time. Putting a `store` declaration inside a function
> means the variable only "exists" when the function is called, which
> doesn't make sense for persistent state.
>
> Assignments to existing `store` variables are allowed in scenes,
> branches and functions, never at a script's top level. Functions are the
> normal way to encapsulate game-state-mutating logic.
>
> `store` declarations cannot appear inside a `scene` or `branch` body
> either, at any depth: _store declaration must be at the top level;
> assign it here with & name = value instead_. A store is initialized
> when the story starts, wherever it is written, so a declaration in a
> scene would claim a timing it does not have. A scene sets a store's
> value where it runs with an assignment, `& name = value`, which the
> editor's "Change to an assignment" quick fix writes in place of the
> declaration.

> **R2: A function value cannot be written to anything `store`-reachable.**
> Closures are runtime-only values whose captured environments are
> transient — they don't survive save/load. Storing one (or putting one
> inside a table that's in a store) would create a dangling reference
> after a round-trip.

Examples:

```sparkdown
// Allowed: store declaration at top level
store player_name = "Alex"
store currentTimeOfDay = 1
store visited_intro = false

// Allowed: a scene or a branch assigns an existing store
scene intro
  & visited_intro = true
  & player_name = "Hero"
  -> hub
end

// R1 violation — store declaration inside a scene or a branch:
scene hub
  branch first_visit
    store first_visit_done = true          -- compile error: declaration
    -> story
  end
end

// Allowed: function MUTATES existing stores (this is the common pattern)
function advance_time(count: number)
  currentTimeOfDay += count                -- assignment to existing store: OK
  if currentTimeOfDay > #TIME_OF_DAY then
    currentTimeOfDay = 1                   -- same: assignment, not declaration
  end
end

// R1 violation — store DECLARATION inside a function:
function init()
  store x = 5                              -- compile error: declaration
end

// R1 violation — store declaration inside a block of a scene:
scene intro
  if has_save then
    store loaded = true                    -- compile error: declaration
  end
end

// R2 violation — function value into a store:
store callback = function(x) return x end  -- compile error

// R2 violation — function value reaching a store via a table:
store handlers = {}
function register(h)
  handlers.click = h                       -- runtime error: deep R2 violation
end

// Workaround for "persistent callable":
function callback(x)                       -- named function — code, not data
  return x
end

// Workaround for "persistent target":
store on_chapter_end = -> credits          -- divert-target value: OK in store
```

The compile-time check for R2 catches the common case where a function
literal is the immediate RHS of a `store` declaration. Indirect cases
(writing a function value into a table reachable from a store) are
caught by a runtime deep-check at `VariableAssignment` and indexed-write
time. A third defense — the save-state serializer rejecting any
`FunctionValue` in globals — catches anything that somehow slipped
through the first two.

### Save / load (cold serialization to JSON)

Unchanged from today. The serializer walks `VariablesState` (the
top-level stores) plus narrative flow state. **Locals are never saved**
— they're rebuilt by the runtime when the script replays from the
save point.

`Environment` objects (the heap-allocated `local` storage introduced
for closures, see "Always-heap" below) live entirely outside the save
file.

### Why mid-function saves are impossible

A potential concern with capture-by-reference closures is what happens
if a save is triggered while a function is mid-execution — would the
captured environment need to be serialized?

**Sparkdown's answer: it can't be, because saves can't happen
mid-function.** Per DIVERGENCES.md, sparkdown functions are
*expression-only*: they cannot emit narrative text, cannot pause for
choices, cannot yield to display statements. A function call runs
synchronously from call to `return`, then control resumes at the
caller.

Save state is captured at narrative-flow points (between display
lines, before choices, after diverts). At every save point, **no
function is mid-execution and the callstack contains only flow frames
(scenes / branches / tunnels), never function frames**. All transient
locals — including any closures created during a function call — are
gone by save time because their frames have popped.

This gives Phase 1 a clean guarantee: **captured environments never
appear in save state**.

### R2 deep-check (closing the indirect-persistence escape hatch)

The one way a closure could *try* to leak into save state is by being
written into a `store`-reachable location indirectly:

```sparkdown
store handlers = {}                    -- table in store

function register(h)
  handlers.click = h                   -- closure → table → store
end                                    -- runtime error here
```

R2 ("no function value in a `store`") must be **deep** to catch this.
Implementation:

1. **Compile-time** catches the direct case (`store x = function …`).
2. **Runtime check on store-reachable writes** — every time a value is
   assigned into a store, or into a table reachable from a store
   (including indexed writes like `t[k] = v` and method-call results
   re-assigned to a store), recursively scan for `FunctionValue`. If
   found, raise a runtime error pointing at the assignment site.
3. **Save-state serializer** is a final defense — if a `FunctionValue`
   somehow survives to serialization, error there too.

The runtime scan is cheap in practice (most assignments are
primitives, and `instanceof FunctionValue` is fast). And it makes the
"closures are transient" guarantee bulletproof.

### No rollback

The runtime never takes back what a continue ran (RUNTIME.md §4), so
neither `store` writes nor `local` writes need tracking beyond their
own storage. This is consistent with the "save state = top-level
stores" invariant.

### `EvaluateFunction` isolation (host API)

**Automatic** under the `store`-top-level rule. A function the host
evaluates can mutate things in two places:

1. Its own frame's locals — discarded when the frame pops. Zero leakage.
2. Top-level `store`s — written to the story's state, as any call
   writes them. `EvaluateFunction` (`Story.ts`) runs the function by
   calling `Continue()` until it can no longer continue, against an
   output stream of its own, and puts the story's output back
   afterwards; the `store` writes it made stay.

The host-evaluated function **cannot** reach any local in the
paused game callstack because:
- Its captured environment (if any) is the environment where the
  function was *defined*, not where the host called it.
- `local`s are unreachable from `store`s by the placement rule.
- The paused game callstack's frames are not part of the host call's
  environment chain.

No extra isolation work needed for closures.

### Storage strategy: always-heap

Every `local` allocates a heap slot in an `Environment` object. This
is required by capture-by-reference semantics — a `local` captured by a
closure must outlive its enclosing function call.

**No escape analysis.** Predictable, simple, eliminates a class of
"captured-or-not" bugs. The locals-don't-need-saving rule above means
heap allocation has no save cost — it's just a JS heap
object that gets GC'd when no closure or active frame references it.

For sparkdown's scale (narrative scripts, not hot-loop game logic),
heap allocation per local is plenty fast. Escape analysis could
land later as an optimization if profiling shows a problem.

---

## Still-open questions

1. **Method-call form on function values**: `f:call(...)` — Luau has no
   built-in `:call` method on functions; you just write `f(...)`. Should
   sparkdown forbid `:method()` syntax on a function-typed receiver
   (compile-time error), or let it fail at runtime ("function value has
   no method `xxx`")? Runtime error is more permissive; compile-time is
   more helpful. Leaning compile-time once we have static type info,
   but not a blocker.

2. **Predicate-method ordering**: once Phase 3 lands, do we implement
   the deferred predicate methods (Phase 5) before considering
   first-class functions "done", or ship Phases 0–4 and treat Phase 5
   as a separate follow-up? Recommendation: ship Phases 0–4 with at
   minimum `:map`, `:filter`, `:foreach` to prove the integration, then
   the rest follow.

3. **Method calls on function-returning expressions** (Phase 0
   sub-case): `f():g()` where `f()` returns a `FunctionValue`. Phase 0
   handles the parser/lowerer side, but Phase 2 needs to make calling
   a function-typed receiver work — they intersect cleanly.
