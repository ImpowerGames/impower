# First-Class Functions

Functions are values in Sparkdown, as they are in Luau: a function can be held in a variable or a table, passed as an argument, returned, stored in a `store` and called through any expression that gives one. This document describes how function values, closures, nested functions and their saves work, over the engine in `packages/sparkdown/src/ts-vm` ([`RUNTIME.md`](./RUNTIME.md)).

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

The forms a function takes:

| Form | What it is |
| ---- | ---------- |
| `function double(x) ... end` at a script's top level | A declaration of a global function, read by its name as a value |
| `function(x) ... end` where an expression stands | A function value, a closure over the locals it reads |
| `local function f() ... end` in a scene, a branch or a function | A local bound to a closure |
| `function f() ... end` in a function's body | An assignment of a closure to the variable `f` names there (Decision 4) |
| `function t.f() ... end`, `function t:f() ... end` | A function stored in the table `t` |

A call takes any expression as its callee and as its receiver, so `f()()`, `f():m()`, `a:b():c()` and `t[k](x)` each call what the expression before them returned. `Call` runs a function the compiler resolved by name, `CallVar` what a variable holds, and `CallValue` what an expression left on the evaluation stack ([`RUNTIME.md`](./RUNTIME.md) §7). As in Luau, a call reads the function it calls before its arguments run, so an argument that assigns another function to the name or the field changes the next call and not this one; a colon call looks its method up after them.

A builtin that takes a function takes any function value: `table.sort(t, comp)`, `string.gsub(s, pattern, fn)`, `pcall(f)`, a metamethod. The methods of [`METHODS.md`](./METHODS.md) take no function: `:map`, `:filter`, `:reduce`, `:findindex` and `:foreach` do not exist (`t:map(fn)` raises `attempt to call missing method 'map' of table`), `t:sort(fn)` ignores its argument, `t:find(fn)` looks for the function itself among the values, and `s:gsub(pattern, fn)` raises an error.

---

## Showing text and writing to the console

A function body is Luau, so it holds no display lines. Three library functions let it speak:

```sparkdown
function check_inventory()
  print("inventory:", #inventory)
  if #inventory > 10 then
    warn("inventory is over the limit")
  end
  display("You check your pack.")
end
```

- `print(...)` writes to the console while the story plays, and never shows on screen.
- `warn(...)` raises a runtime warning at the call. The story goes on.
- `display("text")` shows a line, the same as `display({ text = "text" })`. When an interpolation calls the function, the text joins that line.

---

## The design decisions

### Decision 1: Closure semantics: capture by reference

A closure captures variables, not values, as Luau's does: inner functions see mutations to outer `local`s, and the outer function sees theirs.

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

The returned closure holds a reference to `make_counter`'s `n` binding. The outer call returns, but the binding survives because the closure points at it. Each invocation reads and writes the same variable.

How the engine does it:

- A call frame holds its locals in a stack of maps, one per scope (`CallStack.Element.temporaryScopes`, `ts-vm/CallStack.ts`). A local no closure captures lives and ends there.
- Where a closure is built, the code before `MakeClosure` pushes a `VariablePointerValue` (`ts-vm/Value.ts`) for each name the function captures, an upvalue cell that names the variable, its frame and its scope. While that scope is open the cell is open, and a read or a write through it reaches the local itself. Two closures over one variable get the same cell (`openVariablePointer`, `ts-vm/evaluation.ts`).
- When the scope ends, with its block or its frame, or when a `local` of the name is declared again in it, the cell closes: it takes the variable's last value and holds it from then on, for every closure that shares it.
- The captured names are parameters of the closure's function, ahead of the ones its author wrote. A call of a closure pushes its cells under the caller's arguments (`extractClosureTarget`, `ts-vm/evaluation.ts`), so the body reads and writes each captured name through its cell.
- A function nested several levels deep captures a local of an outer function through each function between them.

A `store` and a top-level `const` are global, not lexically scoped: a function reads them by name, and assigns a `store` by name, and a closure captures one only where a local of the same name may answer instead (see below). A `const` inside a function is a local of its block, like Luau's ([`DIVERGENCES.md`](./DIVERGENCES.md)).

**A scene and a branch** hold their locals as a function holds its own. A scene opens a scope of its own in the frame it runs in, and a branch opens one nested in its scene's (`flowScopesOf`, `ts-vm/ProgramStoryState.ts`). A flow's parameters, its `local`s and its `local function`s are bound in its scope, and a `choose` block's choices declare in the scope around the block, each choice's body holding its locals up to the next choice. After the block, and in its `then` clause for any choice but the last, a closure captures a choice body's local by name, so it reads the local only when that choice ran. Where only some of the paths to a line bind a local that shares its name with a library or a builtin function, a call (`math.abs(x)`, `type(x)`) and a library's constant (`math.pi`) are decided as the line runs: they read the local where it holds a value and the library where it is unbound or nil (`BodyLocals.bindingPaths`). Such a line stands after a choice that declares the local, after a label written below the local, or in a branch of the scene that declares it. A line above such a label is one too where a loop that starts below the local holds both, since a jump to the label skips the local and the loop's next pass reaches the line. Where every path binds the local, as on the other lines below it in the scene, the `if`, the loop or the alternator's arm that declares it, the line reads it alone, and a local that holds nil raises an error. A scene never enters a branch by itself: its own lines skip its branches, and a branch runs only when the story goes to it. A divert to a scene, or to a branch of another scene, closes the flow scopes the frame holds and opens fresh ones (`ProgramStory.keptFlowScopes`), so the locals the flow declared earlier are nil there, as Lua refuses a `goto` into a local's scope; a jump to a label of the same flow keeps them. A divert from a scene or one of its branches to a branch of that scene, or to a label in one, keeps the scene's scope and opens a fresh one for the branch, so the branch reads the scene's parameters and locals as the scene's own lines do; a divert from one of its branches to a label in the scene's own body keeps the scene's scope and closes the branch's, so the label's lines read the scene's values and the branch's locals are nil there. A closure written in a branch captures its scene's parameters and the locals the scene's lines declare above it, as a closure in a nested function captures its enclosing function's locals; in a branch another scene's divert enters, those are nil. A tunnel runs in a frame of its own, so its flow reads none of the caller's locals and leaves them as they were when it returns, except that a tunnel from a scene or one of its branches into a branch of that scene, to a label in one or to a label in the scene's own body, binds each name of the caller's scene scope in its own scene scope as a cell on the caller's binding (`ProgramStory.shareSceneScope`), so the branch reads and writes the scene's values. A thread enters its flow with fresh flow scopes, so it reads none of the spawning flow's locals, even in a branch of the spawning scene. A save holds every scope of each frame, the flows' among them.

**A function or a `define`'s method written at the top level** reads the global of each name its body reads that none of its own scopes binds, or the builtin of a stdlib name (`count`, `math`, `table`), as a Luau function cannot read another function's locals: a `local` at the top level is a compile error, and a scene's or a branch's locals are that flow's. A define's method captures the names its body reads when its table is built, a pointer at the global of each name, so a closure of the method that a save holds passes the parameters the method binds. The root frame is the story's own frame, where scenes and branches run. The compiler decides which local or parameter of its scenes, branches and blocks each name a closure reads takes. Each statement of a flow's body is converted on its own, so the converter reports the scopes it opens and the locals it binds in them, and the table built from those reports (`BodyLocals`, `compiler/typecheck/bridge/bodyLocals.ts`) answers for the names a statement's own text does not bind. The compiler records each answer, so an incremental compile lowers a closure again when a `local` written, removed or moved above it changes it.

**A closure** (a function value, a `local function` in a scene, a branch or a function, `function t.f`) is built where it is written and captures there the locals it reads, as Luau's does (#822), the flow's locals in scope among them: it reads and writes them, shares their cells with every other closure over them, and keeps them once the flow has moved on. A `local function` is a local bound to its closure from the line after its own, as Luau's is, so a line above it reads the global of its name. A scene's local named like a scene reads the local, in a closure as in the scene's own lines, not that scene's visit count. A save that holds a closure built inside a scene's or a branch's `local function`, written by an engine that made such a function a story function, names a function this program does not have: the load warns that the function value names nothing, and calling it fails. A name the document declares only where it is not in scope at the closure (another scene's `local`, or one declared below the closure) is captured at the global. A name a `store`, a `const`, a top-level function or a stdlib entry would answer is captured like any other where a local of the flow takes it at the closure, so a closure written after a `local` of the name reads the local (I-1365), and one written before it reads what the name names there. A top-level `local` is a compile error, so the `local` that shadows a `store` or a `const` is a scene's, a branch's or a choice's.

Inside a block a statement of a flow's body opens (an `if`, a `do`, a loop, an `&` line's `for` or `while`), a function value or a `local function` captures by the same rules: a name reads the block's own local or loop variable written above it, then a local of a block or of the flow around it, and the global where none of them is in scope there. Each pass of a loop opens a scope of its own, as Luau's does, so a name written above a local of the loop's body reads the outer one on every pass, and closures of different passes hold different cells of the body's locals.

An arm of a story alternator (a `queue`, `cycle`, `chain`, `shuffle`, `match` or `plural` whose arms are story lines) is a block, as in Luau. Its locals are read in the arm, by a plain `{name}`, a closure and a call alike, whatever else has the name, and end with it: below the arm the name reads what it names there (a local of the flow, a `store`, a top-level function or a library), whether or not the arm ran, and the editor's check reports it where it names nothing, as below an `if`. An arm that declares a local is compiled as a `do` block is, so a jump to a label in the arm keeps the arm's locals (I-4242).

An arm of an alternator that is Luau, one in braces on a dialogue line (`Shown {cycle | local a = 1 a | 2 end}.`) or one that is a value or a statement in Luau, is a block, as in Luau. Its locals are read inside it by a closure, a direct call and a library call alike, whatever else has the name, and end with it: below the arm the name reads what it names there, and the editor's check reports it where it names nothing, as below an `if`. The converter reads the arm where it stands, as statements and a value under the alternator's node (`readAlternatorArms.ts`), so the arm's names resolve as the names around it do (I-4024). A `break` or `continue` in an arm in braces on a dialogue line cannot leave the loop around the line, since the line would be cut there: it is an error, and the alternator is written as a statement on a line of its own instead. A loop written in the arm keeps its own `break` and `continue` (I-5084).

A flow can declare a name twice in one scope, and a branch written between the two declarations runs after both. There a closure, a plain `{name}` and an assignment all take the first, the one declared above them, as Luau does. The compiler decides which declaration a name means (`BodyLocals.place`) and writes it into the variable's name in the program: each declaration in a scene is a variable of its own, `a~1` for the second `a` and `a~2` for the third, and `a~global` is a name with no declaration above it whose scene declares it below. As the line runs, `a~2` means the innermost of `a~2`, `a~1` and `a` that the frame holds, so a declaration that a jump skipped gives way to the one it hides, and then the global `a` (`CallStack.BoundKey`). A `local` in a block is numbered after those of the scene, branch and blocks around the block, and a branch's after all of its scene's, so no two share a number that a jump could mistake. Blocks beside each other start at the same number, since a jump out of one closes it: a block inserted above another leaves the other's program as it was. A name that means one of these lists the numbers it can fall back to (`a~2,0`), so it never takes a local declared below its block or branch. A closure captures the variable that this finds. A debugger, a watch and a save's list of values show one variable of each name in a scope: of those that have run, the one declared last (`newestLocals`).

A function statement (`function g() ... end`) inside a `do`, an `if` or a `for` depends on where the block stands. In a block of a scene or a branch it is a compile error, ``This `function` declaration must be at the top level.`` In a block at the top level of a `.sd` script the block itself is one, `A statement must be inside a scene or branch; the top level holds declarations only.` In a block of a function's body, or of a `.sdm` file, whose code is the body of a wrapper function, it is a closure: it captures the block's locals, a loop's variable among them, keeps them after the block's `end`, and is assigned to the variable its name resolves to there (Decision 4).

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
which a save of its closure passes, stay what its own body reads.

A property of such a `define` whose value or bracketed key reads a local visible at the define's line, or the `...` of a function that takes it, takes its value when that line runs (`splitLineProperties` in `lowerLuauDefine.ts`): the line evaluates the value and stores it in the define's table, each time it runs, in the order the properties are written and after the methods' cells are pointed. A method called after the line runs reads the value it left, and a later change of the local does not change it. Where a later property or a method of the define repeats the name, the table holds that one, as it does when neither reads a local. A computed bracketed key that follows such a property is stored when the line runs too, so the entries keep their order, and a store under a computed key leaves alone a later entry or a method the table already holds under that key. A property that reads no local is in the table from the start of the story, and so are the fields of a `{ … }` value that read none, except in a list, which is left out whole until the line runs. The capture scans read these values as they read the methods (`definePropertyReads`), so the functions between the define and a local of a function further out capture that local. The engine reads the defines when a game is built or its program updated, so it does not see a value stored on the line; a `...` in a define of a builtin kind (`character`, `style`) is therefore still the error it is outside a function (`readsLineVarargs` in `defineSyntax.ts`).

> **Note on iteration variables**: numeric `for` (e.g. `for i = 1, 10 do`) drives a hidden index, and the user variable `i` is a fresh copy of it each iteration, so a body write to `i` does not change how the loop iterates (`test/luau-conformance/LuaLoops.test.ts`). Loop variables are declared by the loop itself, so numeric and generic `for` loops compile inside anonymous functions and may shadow an outer local (`test/luau-conformance/ForLoopVarCapture.test.ts`).

### Decision 2: How a function value is represented

There is no value class for functions alone. A function value is one of three things:

- A named function is a `SymbolValue` (`ts-vm/Value.ts`), whose `valueType` is `ValueType.DivertTarget`. It holds a `SymbolRef`: the function's symbol id, the generation of the symbol table that id belongs to, its qualified name and its label. Reading a top-level function's name gives one, as a divert target (`-> credits`) gives one for its scene, so both answer `isFunctionReference` (`ts-vm/evaluation.ts`).
- A closure is a table, an `ObjectValue` over a map, that `MakeClosure` builds with three keys. `__closure_fn` holds the `SymbolValue` of the function's code, whose symbol is anonymous. `__closure_upvals` holds a table of the captured cells, keyed `"0"`, `"1"` and on. `__closure_user_arity` holds the number of fixed parameters its author wrote, without the captured ones and without a `...`. Every function written as an expression is one, whether or not it captures anything.
- A builtin (`math.abs`) is a marker table that names its entry in the standard library (`ts-vm/StdLibMarker.ts`).

What holds for all of them:

- `type(f)` and `typeof(f)` return `"function"` (`luauTypeOf`, `ts-vm/StdLib.ts`), so a closure never shows as a table. Indexing one raises `attempt to index function with 'x'`, which is also what a method call on one (`f:call()`) raises.
- `f == g` holds for two references to one named function, and for a closure only with itself: each run of a function expression builds a closure of its own. Comparing a named function with a closure or a builtin raises a cast error (`Can't cast g from 4 to 6`) where Luau answers false.
- `tostring(f)` is `function: ` and the function's name, with the field's name for a function written as a table's field, `<anonymous>` for any other function written as an expression, and `function: builtin: math.abs` for a builtin (`functionText`, `ts-vm/Value.ts`).
- A call gives missing arguments nil and drops surplus ones. A function value carries no parameter names: the arity comes from `__closure_user_arity` or from the function's code (`FunctionTargetOf`).

### Decision 3: Anonymous function syntax: Luau's only

An anonymous function is written `function(args) body end`. There is no arrow form. A `function` keyword where an expression stands begins an anonymous function, and one where a statement stands begins a named definition; a name between `function` and `(` in an expression is a compile error, as in Luau.

```sparkdown
function examples(arr)
  local double = function(x) return x * 2 end
  table.sort(arr, function(a, b) return a > b end)
  return double(arr[1])
end
```

### Decision 4: Nested function definitions

A named function inside another function is sugar over the anonymous form, as Luau's is. A `local function inner()` declares a local, `local inner; inner = function() ... end`. A plain `function inner()` declares nothing: it is the assignment `inner = function() ... end` (I-1422).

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

### Decision 5: Chained calls

`f():m()` calls `f`, then the method `m` of what it returned, and `f()()` calls what `f` returned as a function. Each step of a chain takes the result of the step before it as its receiver or its callee, over any number of steps. A step whose callee is nil raises Luau's error for it, `attempt to call a nil value`, or `attempt to call missing method 'm' of table` for a method.

---

## Resolved decisions

- D1. Closure semantics: capture by reference (full Luau).
- D2. Function value type: a named function value is a `SymbolValue`, and a closure is a table carrying `__closure_fn`, `__closure_upvals` and `__closure_user_arity`.
- D3. Recursion: `local function f` creates the local before it builds the closure, so the closure captures the binding that will hold it.
- D4. Anonymous function syntax: Luau's form only (`function(args) body end`), with no arrow form.
- D5. Declaration placement: a script's top level holds declarations only, in `main.sd` as in every other script: a display line, a choice, a divert, an assignment, a call, an `if` / `for` / `while` / `do` block and a marked line that runs (`& x = 1`, `& f()`) are each a compile-time error there ("A statement must be inside a scene or branch; the top level holds declarations only."), and the story starts in the scene named `start`, which any script may declare. A hoisted declaration (`store`, `const`, `define` and the definitions written like one, `function`, `type`) is written at a script's top level. Each one inside a scene or branch body, at any depth, is a compile-time error, since it takes effect when the story starts wherever it is written. A `store` inside a function's body, at any depth, is a compile-time error for the same reason (see R1). A `const` or a `define` inside a function is the function's own, as in Luau. A top-level `run` declares too: its file runs once with the declarations when the story starts, after every global has its value, so the globals it defines exist in every scene a route enters; a `run` inside a scene or a branch runs its file where its line stands. A `local` binding is written inside a scene, branch, choice body or function; one at the top level, or in a block of the top level, is a compile-time error. Assignments to existing `store` variables are allowed in scenes, branches and functions, never at the top level: functions are the standard way to encapsulate state-mutating logic, and `& name = value` sets a store where a scene runs.
- D6. Function value in a `store`: allowed. A store may be declared with a function literal (`store f = function(x) return x end`) or a top-level function's name (`store f = double`), be assigned any function value, or hold a table with functions anywhere in it, and a save keeps them.
- D7. Storage: a frame's scopes hold every `local`, and a captured one moves into its upvalue cell when its scope ends. The compiler does no escape analysis.
- D8. Saves and functions: a save holds a function value wherever one is held, in a global, a table, a local of a scene or a closure's cell, and the closures a function built outlive its call in the save as they do in the story.

## Save state and isolation

The state of a story that a save keeps is of two kinds:

- A `store` is a global, declared at the top level and visible in every flow. A save holds the value of each. A top-level `const` is a global too, and a load keeps the value the program gives it.
- A `local` belongs to its scope: a scene, a branch, a choice's body, a block or a function call. A save holds the scopes of every frame on the call stack, so a story loaded inside a scene reads the scene's locals as they were. A local ends with its scope, and a value only it held is gone then, unless a closure captured it.

Which of the two to use follows from who reads the value: what later scenes read goes in a `store`.

### The `store` placement rules

The key distinction is between declaring a persistent variable (the `store` keyword introducing a binding) and updating an existing one (a plain assignment to a variable whose binding was declared elsewhere).

R1: A `store` declaration belongs at a script's top level. Inside a `scene` or `branch` body, at any depth and so in any block there, it is a compile error: ``A `store` declaration must be at the top level; assign it here with `& name = value` instead.`` A store is initialized when the story starts, wherever it is written, so a declaration in a scene would claim a timing it does not have. A scene sets a store's value where it runs with an assignment, `& name = value`, which the editor's "Change to an assignment" quick fix writes in place of the declaration.

Inside a function's body, at any depth, it is a compile error too: ``A `store` declaration must be at the top level; assign it here with `name = value` instead.`` That holds for every function: a top-level one, a `local function` in a scene, a function value, a define's method and an inline event handler. The declaration would take its value when the story starts and not when the function is called, so write it at the top level and assign it in the function with `name = value`, without the `&` a scene's line needs. The same quick fix writes that assignment.

Assignments to existing `store` variables are allowed in scenes, branches and functions, never at a script's top level. Functions are the normal way to encapsulate game-state-mutating logic.

R2: A `store` may hold a function value, directly or inside a table. An assignment or a save never refuses one. The declaration's own value may be a function literal, the name of a top-level function of any script (`store f = double`, above or below `double`) or a table that holds functions. The bare name of a builtin, as in `store f = tostring`, is a compile error (`starting-value-builtin`), so declare the store and assign that name where the story runs.

R3: A `store` may start with the value of another store, a `define` or a `const`, written as its name or as a field of it (`store b = a`, `store b = a.x`, `store held = weapon.axe`). A table is shared, not copied. Stores take their first values in order, from the top of `main.sd` down and then through the other scripts, so a store that `b` names must be declared above `b` or, for a `b` in another script, in `main.sd`. When it takes its value later, the line is a compile error (`starting-value-set-later`). The same holds for a store read inside a larger starting value (`store b = a or 0`, `store b = { v = a }`, `store b = a + 1`) and for one that a `define`'s field reads when a store starts with that field, which is reported in the `define`. A field that an `override` or a `replace` touches, in the definition, in one it is built on, in its kind or in a definition it holds, is not checked. A function value reads a store when it is called, so its body may name a store declared below. A `const` is ready wherever it is written. So is a `define`, with the fields an `override` gives it, unless it reads the store that names it (`starting-value-built-later`). The name of a scene, a branch or a style, a name nothing declares and a field nothing gives are compile errors too.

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

// R1 violation — store declaration inside a block of a scene:
scene intro
  if has_save then
    store loaded = true                    -- compile error: declaration
  end
end

// R2: a store holds a function value
store callback = function(x) return x end
store on_new_day = advance_time

// R2: a function value reaches a store through a table
store handlers = {}
function register(h)
  handlers.click = h                       -- `handlers.click(x)` calls it, before and after a load
end

// A store holding a scene to divert to
store on_chapter_end = -> credits
```

### Function values in a save

A save writes each function value in the form its kind needs (`WriteRuntimeObject`, `ts-vm/JsonSerialisation.ts`):

- A `SymbolValue` is written as `^symsave`, which names the function by its source and not by its id: a named function by its qualified name, and an anonymous one by the statement that holds it and its place in that statement (`symbolForm`, `ts-vm/ProgramSave.ts`).
- A closure is written as the table it is, with its `__closure_fn` as `^symsave`. A table is written once and referred to by id after that, so two variables that held one closure hold one closure after the load.
- An upvalue cell is written as `^var` with an id, and a closed cell with its value, so a loaded closure keeps what it captured and two closures that shared a cell share it again. An open cell finds its local again among the saved scopes.
- A builtin is written by its name, as `stdfn`.

A load resolves each `^symsave` in the program it loads into, so a save made before an edit keeps its functions as long as the program still has them. For a function that is gone the load gives a warning, `A function value of the save (double) names nothing in this program.`, and the value stays a function value that fails when it is called. Reading a `^symsave` with no program to resolve it in is an error, `A function value of a save read without its program.`

### A save inside a function

A function's body holds no story lines or choices ([`DIVERGENCES.md`](./DIVERGENCES.md)), and a function that shows nothing runs to its `return` before the story rests. A function that shows a line with `print` is the exception: the story rests at that line with the function half run. A save taken there holds the function's frame as it holds a scene's: where it stands, its scopes and its upvalue cells. The loaded story runs the rest of the function and returns to the caller.

### No rollback

The runtime never takes back what a continue ran (RUNTIME.md §4), so neither `store` writes nor `local` writes need tracking beyond their own storage.

### `EvaluateFunction` isolation (host API)

A function the host evaluates runs in a frame of its own. It can change:

1. Its own frame's locals, which are discarded when the frame pops.
2. The globals, `store`s among them, which it writes to the story's state as any call does. `EvaluateFunction` (`ts-vm/ProgramStory.ts`) runs the function by calling `Continue()` until it can no longer continue, against an output stream of its own, and puts the story's output back afterwards; the `store` writes it made stay.
3. What a closure it calls has captured. A function finds a name in its own frame, in its captured cells or among the globals, never in the frames of the paused story below it, so a top-level function reads none of a scene's locals. A closure that a scene put in a `store` holds the scene's local itself, and a host call that runs that closure reads and writes that local.
