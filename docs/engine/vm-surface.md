# The story VM's surface

One `Vm` over a program is the only way anything outside the story VM reaches it. This document specifies that surface: what each operation does, what it returns, each way it can fail and when it may be called. It is the design of record for I-3012, the first slice of I-3011.

The declarations are in `packages/sparkdown/src/vm`, one file per group of this document, and they import nothing from `src/program` or `src/ts-vm`. The adapter over `ProgramStory` (I-3013) implements them first, and the wasm layer of the Rust VM (I-3032) exports the same typings, so replacing one implementation with the other changes no caller. `packages/sparkdown/test/vm/vmSurface.test.ts` holds this document to the declarations: every operation of `Vm` has an entry here, every entry names an operation that exists and each failure it can return, and every row of the mapping says where its member goes.

[What the corpus settles](#what-the-corpus-settles) names the five areas in which this document states the main rule and leaves the unusual situations to recorded cases. [Decisions](#decisions) records each point this document settles, with its reason and the alternative it was chosen over. [Mapping](#mapping) takes every member of the current VM that code outside it uses to an operation here, a lookup on the compile side's program root, or the reason it has no counterpart.

## Terms

- Program: a compiled story. On this surface it is the packed program of `docs/engine/binary-program.md`, and an update is the packed form of what one compile changed.
- Address: a `ProgramAddress`, the chunk id times 2^21 plus an offset in the chunk. It names one instruction. Where a line of source runs, and what line an address is on, are questions for the compile side's program root, not for the VM.
- Story: what a VM holds for its program: where it stands, its call stack, globals, tables, visit counts, turn count, random seed and the output of the line it is writing.
- Turn: the story counts its turns, and the script reads the count and how many turns ago a scene was last visited. A turn begins each time `start` places the story and each time a choice of a menu is taken, by `choose` or by a menu verdict. A jump the script makes begins none, and neither does a choice the story takes by itself with no menu showing. A story run from where construction or `reset` left it has begun none.
- Beginning: where a story stands when nothing has placed it, the top of the scene named `start`. A program with no such scene has no beginning. Neither has a program compiled from a Luau script, whatever scenes it holds, and none of that program's declarations run.
- Line and beat: a line is what the story writes up to a line end. A beat is what one finished line shows: its runs, tags and display tables.
- Menu: the choices showing while the story waits for one to be taken.
- Decision site: a conditional jump that the compiler marked as a decision. A Luau `if` expression's test or an `and` or `or` the compiler marked is a decision site only outside a function body. Its address names it.
- Snapshot: a capture of the story, whole (a keyframe) or as what changed since the snapshot before it (a delta). A snapshot id names one.
- Diagnostic: an error or a warning the story raised. Its `address` is that of the instruction the VM was executing when it was raised. While an instruction calls back into the script, as a library function or a metamethod does, the instruction executing is the one inside the function called, and once that function has returned it is the calling instruction again. When no instruction is executing, `address` is `null`: an operation that runs a function of the script raises such an error when it cannot begin the function, or cannot use what the function returned. The address never names an instruction an earlier operation executed, nor one of a function that has returned. Failure: the reason the VM declined an operation.
- Host: the functions a VM is given for everything it asks of, or tells, its environment.

## Rules

1. Plain data goes in and comes out: nil, boolean, number, string, list and map. No VM object crosses, and a table is a copy unless the operation says it is named by its id.
2. Ids are numbers: addresses, snapshot ids, table ids and function ids. A stale id is refused, or answered with `null` or `false`. It never names something else, because an id is not given to a second snapshot, table or function.
3. The VM calls nothing back except its host. What the caller learns about a run comes back in the run's result.
4. An error in the script is a diagnostic in a result. It is never a thrown exception.

Every operation follows three conventions for its answer:

- An operation that can decline returns either a success whose `ok` is `true`, carrying whatever it produced, or `{ ok: false, failure }`, where `failure.kind` says why and the other fields of `failure` say what. A declined operation changes nothing unless its entry says otherwise.
- A lookup that can find nothing returns `null`.
- Nothing throws, with one exception: a host function that calls the VM that is calling it. A VM is not re-entrant, and that call throws.

Names follow one pattern. A reader is named for what it answers (`global`, `frames`, `history`), a writer begins with `set`, and a yes-or-no question begins with `can` or `has`.

A list in a result is in the order its entry gives. Where an entry gives none, the order is the one the current VM gives, which the corpus records and every VM keeps. Seven results are sets instead, which hold each member once in no order a caller may rely on: the `reads` of a tracked call, the changed set, the `globals` and `tables` of a write summary, the ids `snapshotNeeds` gives, the `within` of a define, the `values` of `saveValues`, which hold one entry for a key, and the `conditions` and `choices` of `decisionCursors`, which hold one entry for a site.

Every operation is synchronous, so outside a host function no run or call is ever in progress, and any operation may be called. What the story is doing decides which operations decline, and `standing().status` says what it is doing:

| Status | The story | What runs next |
| --- | --- | --- |
| `stopped` | stands nowhere, as when it has ended or its program has no beginning | nothing, until `start`, `reset`, `setProgram`, a restore or a load places it |
| `ready` | stands between two lines | `run` |
| `paused` | stands inside a line, where a limit, a breakpoint, a decision or the edge of a search's scene stopped a run | `run`, which goes on with the line |
| `choosing` | shows a menu | `choose`, or a menu verdict |

`start`, `reset`, `restore`, `loadSnapshot`, `loadSave`, `loadSaveValues`, `setProgram` and `end` may be called in any status. They abandon a paused line and a showing menu.

The script runs only inside `run`, `call`, `callTracked` and `textTracked`, which runs a table's `__tostring` metamethod; inside the operations that run the declarations, which are `createVm`, `sibling`, `reset`, `start` with a preset when it resets the story, and `setProgram` when the declarations do not carry; and inside `loadSave` when it takes a recorded choice again. The operations that read a program's save-value keys, which are `saveValues`, `applySaveValues`, `savedKey`, `placeSavedKey` and `start` with a preset, may also run the declarations on stories of the VM's own that no caller sees, the first time any of them reads that program's keys, to learn the declared stores and their fields; nothing they run reaches the caller's story. Every other operation reads and writes a table's own entries and runs no metamethod.

A VM holds more than its story. The table says what each operation that replaces the story does to the rest:

| | Beat history | Snapshots | Table and function ids | Decision script | Watches | Write tracking | Changed set |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `reset` | emptied | kept | stale | kept | kept | off | emptied |
| `start` | kept | kept | kept | kept | kept | kept | kept |
| `start` with a preset, when it resets the story | emptied | kept | stale | kept | kept | off | emptied |
| `restore` | cut back to the snapshot's beat | kept | kept, for what the snapshot holds | kept | kept | kept | kept |
| `loadSnapshot` | replaced by the snapshot's beat | kept | kept, for what the snapshot holds | kept | kept | kept | kept |
| `loadSave` | replaced by the save's beats | kept | stale | kept | kept | kept | kept |
| `setProgram` | kept | kept | kept when the declarations carry, else stale | kept | kept | off | emptied |

The changed set and the write summary record what the story and the caller write. They are not told what a restore, a load or a reset changed, so a caller that shows values reads them again after one.

## What the corpus settles

This document states the contract a caller depends on: the operations, what goes into each and what comes back, the ids, the failures, when a run stops and the limits a caller sets. In five areas it states the main rule and stops there. What the VM does in the unusual situations of those areas is the behaviour of the whole machine at once, and the reference for it is the corpus, the recorded cases of I-3024 to I-3026: each case records what the current VM does, step by step through this surface, and a VM that replays the cases and matches them is right.

| Area | Main rule under | Settled by the corpus |
| --- | --- | --- |
| The beat history, and saves and snapshots around a choice | `run`, `captureBeat`, `history`, `toSave`, `loadSave` | which points become records, and which record is newest, after a restore, a load, a write between beats or a run without history; what a save or a snapshot holds around a choice outside the ordinary run of play; which beat an edited program places a save at |
| Script that a library function runs | `run`, [Debug](#debug), [Search](#search) | what is seen of a watch, a decision site and a verdict inside one |
| What a program update does to what the VM holds | `setProgram`, `restore` | each case in which the declarations run again; what of a snapshot, a record or a count survives into another version of the program |
| The VM's own fixed limits | `run`, `capture`, [Literal](#literal) | where each limit falls, and what the script sees when it is reached |
| What a start, a preset and a first run count | [Terms](#terms), `createVm`, `reset`, `start` | which visits a start and a story's first run count, and when; how many turns old the script reads a count after a start, one that a preset set among them |

Where a case and a rule of this document differ, one of them is wrong: the rule is corrected, or the case goes on the exemption list of I-3011 as a difference of the current VM that another VM need not share.

## Values

### Value

A `Value` is `null` for nil, a boolean, a number, a string, a list of values, or a map from string keys to values. A whole number and a decimal are one kind of number. A string is text, a JavaScript string here. How a VM whose strings are bytes carries a string that is not UTF-8 is the point I-3032 settles with its values, and it keeps `string` as the type here.

A value copied out of the VM follows these rules:

- Nil, a boolean, a number and a string copy as themselves.
- A table with at least one entry, whose keys are exactly the whole numbers from 1 to n, copies as a list of n values.
- Any other table, the empty table included, copies as a map. An entry is kept when its key is a string, a number or a boolean. A number or boolean key becomes the text `tostring` gives it. When two keys give the same text, the string key's entry is kept.
- A copy holds a table's own entries. Its metatable, and what `__index` would supply, are not copied.
- An entry that holds a define copies as a map of its `$type` and `$name`, not as a copy of the define. Where a block changed fields of the define for that entry alone, the map has those fields too. In a style, a table that `new` made from a define copies as a map of that define's `$type` and `$name` and its own fields, since a style holds it as a value and never as a block of properties; one made from a type has the type's name as its `$type` and a null `$name`. Anywhere else such a table copies as its own fields. A type's own entry for each of its defines is the exception, and copies as any table does.
- A table met again inside its own copy is not copied a second time. Nor is anything with no plain form: a function, or a reference to a scene or label. Such a value is `null` where it is an element of a list, is left out where it is an entry of a map, and is nil on its own. One case differs: a reference to a scene or label that a call returns as its own result comes back as text (see [`call`](#callname-args)).
- A table reached twice without containing itself is copied at each place.

A value copied in becomes: nil, a boolean, a number or a string as it is; for a list, a table with keys 1 to n; for a map, a table with its string keys. A `null` element of a list, and a `null` entry of a map, make no entry.

### ValueRef and Argument

A `ValueRef` is how a value crosses when a table or a function must stay the one it is. It is one of `{ kind: "value", value }` for nil, a boolean, a number or a string; `{ kind: "text", text }` for a story-text value, its `StoryText`; `{ kind: "table", table }` for a table, named by its `TableId`; and `{ kind: "function", function }` for a function or a reference to a scene or label, named by its `FunctionId`.

An `Argument` is a `ValueRef` whose `value` may be any `Value`, and whose `text` is passed in as a story-text value: a list or map given that way is copied in as a new table, while a `table` or a `function` passes the very table or function it names. Every `ValueRef` is an `Argument`, so what a tracked call returned can be handed to the next call unchanged.

A table id or function id is good, which is to say it names its table or function, in each of three cases:

- While the story reaches the table or function.
- From the operation that returned it until the script next runs, which is when the next `run`, `call`, `callTracked` or `textTracked` begins. It may be passed to that operation as an argument. So a list a binding built and returned can be read with `entries`, and handed to the next binding, though nothing in the story reaches it.
- While a caller holds it. `holdRef` keeps one across any number of runs and `releaseRef` ends one hold. A caller holds what it keeps, as a layout holds the items of a list it shows, and holds first what it passes to more than one call.

Outside these cases an id may be stale. When a VM reclaims what nothing reaches is its own concern, so whether such an id still answers differs between VMs and nothing depends on it. Every id goes stale when the story's tables are replaced (the table of ids above), whoever holds it, and that ends its holds.

### StoryPart, StoryText and StoryCue

A `StoryPart` is one piece of what a line shows, and plain data, and a `StoryText` (`readonly StoryPart[]`) is a sequence of them. `{ kind: "text", text }` is text the script wrote or a value the story computed, such as an interpolation or a string given to `display`, and `{ kind: "raw", text }` text a raw span wrote, kept as written. A text part's backslash escapes the character after it, and a computed value's backslashes are doubled, so it shows as written; the player reads no marks, tags or directives in a text part. `{ kind: "tag", tag }` is a `CompiledTag`: `name`, `closes` when it closes, `argument` as written, `level` for a stress or effect tag, `value` for `speed`, `pitch` and `wait`, and `look`, the style keys a look tag adds. `{ kind: "directive", directive }` is a `CompiledDirective`: `kind` (`image`, `layout`, `load`, `cutscene` or `audio`), `control`, `target`, `assets`, `clauses` (each clause's value, `after` and `over` in seconds, `to` a number but an image's framing name) and `with`, each named effect and its own clauses. Parts carry no codes in their text: a character a script writes is text, whatever it is. `plainText` (`display/storyParts.ts`) is a `StoryText`'s text and raw parts joined, without tags and directives, and `shownText` the same with each text part's escapes read.

A story-text value is what a script's story-text literal, `` @`…` ``, evaluates to: its parts, which no script can change. `type` gives `table`. `..` and `table.concat` and `:concat` join it with story text, strings and numbers into story text, a string or a number written as one text part, and `table.concat` and `:concat` give story text when the separator is story text, however few items they join; `==` and `~=` compare two of them by their parts, with each text part read as the text it shows, so an escaped character equals the same character joined in from a string, and never hold one equal to a string or a table; `#` counts its shown text; and `tostring`, `string.format`'s `%s`, `print` and a Luau string's `{x}` give its shown text. It copies out as its `StoryText`, as a display table's `text` does, crosses as a `ValueRef` of kind `text`, and its `Literal` is a table whose one entry is the key `$parts` holding the parts as literal tables, which a literal written in reads back as story text.

A display table's `cue` is a `StoryCue`: `name` and `parenthetical` are `StoryText`s, so a directive or tag written in a cue plays where it stands, `speaker` is the name after `as`, and `variant` the position.

### Literal

A `Literal` is a value a person reads and edits: a save's values, starting values, a value typed into the debugger. It is nil, a boolean, a number, a string, or a `LiteralTable`, whose `entries` are in order and each either `{ value }`, which takes the next whole-number key from 1, or `{ key, value }` with a key of any kind but nil. No table holds a key that is NaN, so an entry with that key makes no entry when a literal is written in. A table read out has `partial` set when it holds entries with no literal form, which are left out; a literal written in ignores `partial`. A define's literal is a table of its `$type` and `$name`. Where a block changed fields of the define for one entry, the literal of that entry has those fields and the `store` fields too. A literal table with a `$type` and a `$name`, written in, is the define they name when the story has it, changed by the table's other entries when it has any. A function, a reference to a scene or label and any other table that has a metatable have no literal form. Neither has a table nested deeper than the VM reads, a fixed limit of the VM, which is also what ends the reading of a table that contains itself.

Unlike a `Value`, a literal keeps a number key apart from a string key and keeps the order of its entries. It is the same type as `Literal` in `packages/sparkdown/src/program/startingValueLiterals.ts`, declared here because this module imports nothing from `src/program`, and `vmSurface.test.ts` holds each assignable to the other. That file's `parseLiteral` and `formatLiteral` turn a literal from and into the text an editor shows. That text is not the VM's concern.

### Keys in the current VM

A story text given as the key of a table is the string it shows, which is what `tostring` gives for it, in every VM and wherever a script gives a key: a read, a write, a table constructor, `rawget`, `rawset` and `next`. So two story texts that show the same words are one entry, whatever their styles, tags and directives are, and so is the string of those words, though `==` tells a text from the string and from a text in another style. `pairs` gives the string. A function that answers for a table, as its `__index` or its `__newindex`, is handed the story text itself. The current VM's `rawget` and `rawset` do not take a story text as a key (I-1417).

A VM is not required to tell a number key from a string key of the same text. The current VM stores every key of a table as text, so a table there has one entry for `1` and `"1"`. It copies a table out by these rules with its keys as it holds them: keys `"1"` to `"n"` make a list. In a `Literal` it gives a key whose text is the text it writes for a number as that number (`"23"`, `"-1.5"`, and not `"007"` or `"1.0"`), and a literal that writes both the number and the string writes one entry, the later value winning. It stores a key that is a table or a library function as text of the form `__tableid:<n>` or `__stdlibfn:<name>`, so a string key of exactly that form is taken for such a key and left out of a copy and of `entries`. The rule above about two keys of the same text binds a VM that holds both. The difference between the two VMs is one of those the exemption list of I-3011 carries.

## Program

Declared in `VmProgram.ts`.

#### `createVm(program, host, options?)`

Constructs a VM. It is the `CreateVm` function each implementation exports, not an operation of `Vm`. It reads and checks the packed program, links every library function the program names, and runs the declarations, which give the globals their first values. A program compiled from a Luau script runs none of them (see [Terms](#terms)).

- **Returns:** `vm`; `diagnostics`, what the declarations raised; and `conditions`, each decision condition the declarations evaluated, as a run lists them.
- **Fails:** `malformed`, when the bytes are not a packed program this VM reads; `unknownFunction`, when the program names a library function the VM does not have. Each carries a `message`.
- **Afterwards:** the story stands at its beginning, `ready`, with no turn begun, and a run plays it from there. A program that has no beginning leaves it `stopped`.

`options`, each with its default:

| Option | Default | Sets |
| --- | --- | --- |
| `rewindBeats` | 128 | how many records the beat history keeps; a whole number, and one below 1 is taken as 1 |
| `saveHistory` | 16 | how many of the newest records a save holds; a whole number, and one below 1 is taken as 1, since a save holds at least the beat it is of |
| `processEscapes` | `true` | whether a backslash escape in the story's text is replaced by the character it stands for |
| `collapseWhitespace` | `true` | whether runs of spaces and tabs in a line are collapsed |

A declaration diagnostic is a `Diagnostic` with two more fields: `declaration`, the address of the instruction of the declaration that was running, which is the call when a function the declaration called raised it, and `global`, how many of that declaration's globals had been declared when the diagnostic was raised. With them the compiler reports the diagnostic at the expression or the line it belongs to. An error ends only the value that raised it (`GuardValue` in [the instruction set](binary-program.md#3-the-instruction-set)): the other declarations run, and the VM is made.

#### `setProgram(update)`

Replaces the program with its next version. `update` is the packed update that turns the program the VM holds into the new one.

- **Does:** leaves the story as `reset` leaves it, with one difference. When the declarations carry, every global keeps the value it has and the declarations do not run. The VM decides whether they carry and says which happened in its answer. They carry when the update changes no declaration, no constant and no code inside a function, since a declaration may call any function, and nothing else stands in the way; what else can is for [the corpus](#what-the-corpus-settles).
- **Keeps:** the snapshots and the beat history. A position in either that the new program no longer holds as it was is placed by its saved form when it is restored. What else of a snapshot, a record or a count survives into the new program is for the corpus.
- **Returns:** `declarations`, `"carried"` or `"rerun"`, and `diagnostics` and `conditions`, as `createVm`, from the declarations when they ran again.
- **Fails:** `malformed` and `unknownFunction`, as `createVm`; `wrongBase`, when the update was not made from the program this VM holds. The VM then holds the program and the story it held before.

#### `sibling(host, options?)`

Constructs another VM over the program this one holds, as `createVm` would from the same packed program, without reading the program again. The two share nothing else: a snapshot id or a table id of one is stale in the other.

- **Returns:** `vm`, `diagnostics` and `conditions`, as `createVm`. It cannot fail, because the program is already linked.

Editing a save uses a sibling: it loads the save, applies the changes and writes the save back, and the VM the game plays on is untouched.

## Running

Declared in `VmRunning.ts`.

#### `reset(seed?)`

Returns the story to what construction gives: the declarations run again, and the story stands at its beginning with no turn begun. `seed` is a whole number that seeds the story's random generator. Without it the VM takes a seed from `host.unixTime()`.

- **Returns:** `diagnostics` and `conditions`, as `createVm`.

#### `reseed(seed)`

Gives an untouched story (see [`standing`](#standing)) the seed `seed`, a whole number, without running the declarations again, and leaves it untouched. The story then is what `reset(seed)` would leave, and draws what it would draw. The story's declared seed is the seed its declarations last ran under, which `createVm`, `sibling`, `reset` or a `setProgram` that ran them gave, or the seed a reseed since gave. It is not the seed `saveValues` reads, which a `math.randomseed` call in the declarations replaces. `reseed` takes the seed when it is the story's declared seed, which changes nothing, or when the declarations neither drew from the random generator nor called `math.randomseed`; otherwise what they drew or seeded belongs to the declared seed. Whether the declarations used the generator is what they did: a draw counts even when it leaves the generator's last value at zero, and a `math.randomseed` call counts even when it gives the seed the declarations ran under. A taken reseed makes `seed` the declared seed. A caller that wants the story under a seed whatever it holds calls `reseed` and, when it declines, `reset` with the same seed.

- **Fails:** `touched`, when the story is not untouched, whatever its declarations did; `drawn`, when the story is untouched, the seed differs from its declared seed, and the declarations drew from the random generator or called `math.randomseed`. A declined reseed changes nothing.

#### `start(target, preset?)`

Places the story at a target with an empty call stack and leaves it `ready`. It is the one way to move the story from outside, and no operation moves it while keeping its call stack. Placing the story begins a new turn.

A story that construction or `reset` left at its beginning needs no start: a run plays it from there, and no turn has then begun. A caller chooses between the two by calling `start` or not. Which visits a start and a story's first run count, and when, is for [the corpus](#what-the-corpus-settles).

`target` is one of:

- `{ kind: "beginning" }`: the program's beginning. A program that has none leaves the story `stopped`.
- `{ kind: "flow", name, args? }`: the scene, branch, label or function with that qualified name, entered with `args` as its arguments. An argument past its parameters is dropped, and a label takes none.
- `{ kind: "address", address, args? }`: the instruction at `address`. `args`, when given, are bound in order to the parameters of the innermost scene or branch the address stands in, and the address of an instruction that binds the parameters enters the flow with them.

Without `preset`, the story is placed with the globals, counts and seed it has. With one, the story starts from its declared values under the preset's seed: `preset.values` are applied to them, and then the story is placed. A preset takes `store:`, `visits:` and `place:` values, each applied as `applySaveValues` applies it, and a value under any other key is skipped. One thing differs from `applySaveValues`: a store's own value is applied before the values of its fields, whatever order the preset gives them, so a field's value is not overwritten by its store's. The values are applied before the start begins its turn and places the story. How many turns old the script then reads a count the preset set is for [the corpus](#what-the-corpus-settles).

Three optional fields of a preset carry what a run held where `saveValues` was read, so that the start goes on from there. A preset without them starts on the first turn with the first draw of its seed.

- `draw` is the last random draw. It is set after the seed, so the next draw is the one the run would have made.
- `turn` is the turn index the story reads once it is placed; the turn the start begins is included in it.
- `visitedAt` gives counts the turn index they were last visited on, each under the key it has in `values`. A count without one reads as visited on the turn before the start, and a turn for a count that `values` does not set above 0 has no effect.

A story that `reseed(preset.seed)` would take the seed for keeps the values its declarations gave it, and the declarations do not run again: it takes the preset's seed as `reseed` gives it. Any other story is first reset as `reset(preset.seed)` does. So an initializer that reads the clock keeps its value across every start that does not run the declarations again.

- **Returns:** `diagnostics` and `conditions`, as `createVm`, from the declarations when a preset reset the story, and `skipped`, the preset values that were not applied, in the order given.
- **Fails:** `unknownFlow`, `unknownAddress`.

#### `run(options?)`

Runs the story until it stops, and says why.

`options`, each with its default:

| Option | Default | Effect |
| --- | --- | --- |
| `steps` | no limit | the run stops with `stepLimit` once it has executed this many instructions |
| `callbackSteps` | no limit | the most instructions that one instruction of the story's own code may execute inside the library functions it calls, in the script they call back; passing it ends the story with an error |
| `callDepth` | no limit | the run stops with `depthLimit` once an instruction leaves the call stack deeper than this |
| `history` | `"record"` | `"record"` keeps the start of the beat a run begins, which `captureBeat` and `toSave` give while the story is inside the beat, and records on the beat history the points the story rests at; `"skip"` does neither |
| `tunnelAtBase` | `"error"` | what a tunnel return does when no caller is left on the stack: `"error"` raises an error, `"end"` ends the story, as a story started in the middle of a tunnel's body needs |
| `recordExecuted` | `false` | fills `executed` and `instructionStarts` |
| `recordBeatAddresses` | `false` | fills `beatAddresses` |
| `breakpoints` | none | the run stops once it has executed an instruction at one of these addresses |
| `watches` | `"ignore"` | `"check"` stops the run once an instruction has assigned a watched variable; see [Debug](#debug) |
| `decisions` | `"take"` | `"pause"` stops the run with `decision` before a decision site that has no condition verdict waiting; see [Search](#search) |
| `stopAtBeats` | `true` | `false` goes on past a finished line, so the run never stops with `beat`; see [Search](#search) |
| `within` | none | the name of a scene; the run stops with `left` before an instruction that stands in another scene, while no frame and no waiting thread on the call stack stands in the named one and the flow the instruction is in is not a function |

`steps` and `callDepth` are whole numbers, and one below 1 is taken as 1, so neither limit stops a run before it has executed an instruction. `left` and `decision` are met before an instruction and can: a run repeated at a decision site with no verdict waiting returns the same `decision` and zero `steps`. `callbackSteps` is a whole number of 0 or more; at 0 a library function that calls back into the script ends the story.

A run stops only between two instructions of the story's own code. A library function that calls back into the script, such as `table.sort` with a comparator, `pcall` with a function, or an operator with a metamethod, runs as part of the one instruction that called it, and a run cannot pause inside it. The instructions it executes count towards `steps`. A breakpoint among them is reported when the library function returns, and a watch is compared then, across the whole instruction (see [Debug](#debug)). `callbackSteps` is the guard against one that never returns: an instruction that goes on to execute one instruction more than that inside its library functions ends the story with an error that `pcall` does not catch, and the stop is `ended` with `"error"`.

A VM may have a fixed limit of its own on one call back into the script besides. The current VM has one, and where it falls and what the script sees there are for [the corpus](#what-the-corpus-settles).

The game runs with `history: "record"` and a search with `"skip"`. Under `"record"` the start of a beat is kept from the run that begins the beat until its line ends, or, when the line ends in a menu, until a choice is taken. A beat that a run begins under `"skip"` has no start kept. What is kept and recorded when the option changes between two runs of one line, or when a run goes on from inside a line that a restore or a load put the story in, is for [the corpus](#what-the-corpus-settles).

The result's `stop` is one of:

| `kind` | The story | Carries |
| --- | --- | --- |
| `beat` | finished a line and is `ready` | `beat` |
| `choices` | shows a menu and is `choosing` | `site`, the menu's decision site; `caption`, the beat written with the menu, or `null`; `choices` |
| `chose` | reached a menu, took the choice a menu verdict named and is `ready` | `site`, `caption`, `choices`, and `index`, the choice taken |
| `ended` | is `stopped` | `ending`, `last`, `address`, `tunnelReturn`, below |
| `stepLimit` | is `paused` | |
| `depthLimit` | is `paused` | |
| `breakpoint` | is `paused`, and `breaks` says what it hit | |
| `decision` | is `paused` before a decision site | `site`; `value`, what the site's condition holds now, read by Luau truthiness at a Luau expression decision, or `null` when it is no value a jump can test; `raised`, the addresses of the choices raised so far in this beat, in the order raised, hidden default choices included |
| `left` | is `paused` before an instruction outside `within` | `scene`, the scene it stands in |

An `ended` stop carries `ending`: `"fin"` when the story reached an end statement, `"out"` when it ran out of story, `"error"` when it raised an error, and `null` when the story was `stopped` already when the run began, so that the run ended nothing. `last` is the beat written since the last line end, or `null`. `address` is the end statement for `"fin"`, the instruction executed last for `"out"`, and `null` otherwise. `tunnelReturn` is `true` when the story ended at a tunnel return under `tunnelAtBase: "end"`.

A `beat` is `parts`, the line as a `StoryText` ([StoryPart](#storypart-storytext-and-storycue)); `tags`, in the order the line gave them; and `display`, a copy of each table the line's `display` calls wrote, in order, each table's `text` a list of parts. A caller that shows beats passes over one with no parts and no display table. A `Choice` is its `index` in the menu, `address` (the address of its `Choice` instruction, which is what identifies it), `parts` and `tags`. A menu's `site` is the address of the instruction the story executed last before the menu showed, or `TOP_LEVEL_START` when it has executed none since it was placed. A menu verdict for the menu carries that site.

One instruction can meet several of these at once, and the stop is then the first that applies in this order: `ended`, `choices` or `chose`, `beat`, `breakpoint`, `depthLimit`, `stepLimit`. `breaks` lists what was hit whichever stop is reported, so a breakpoint on the instruction that ends a line is not lost. `left` and `decision` are met before an instruction, not after one. They are looked at only when the instruction before it stopped nothing, and `left` comes first. Under `stopAtBeats: false`, a `breakpoint`, `depthLimit` or `stepLimit` stop after an instruction that finished a line leaves the story `ready`, since it stands between two lines.

The rest of the result:

| Field | Holds |
| --- | --- |
| `standing` | where the story stands now, as `standing()` gives it |
| `steps` | how many instructions the run executed |
| `diagnostics` | the errors and warnings the run raised, in order, each with its `message` and the `address` of the instruction that raised it, when one did. An error ends the story, so the stop is `ended` with `"error"` |
| `breaks` | the breakpoints and watches the last instruction hit: `{ kind: "address", address }` for each breakpoint, in the order their instructions ran, and then `{ kind: "write", watch }` for each watch, in the order of the watch list. Empty unless the run asked for them |
| `conditions` | each decision condition the run evaluated, in order: its `site` and the `value` it took, natural or forced. Only a jump marked a decision is listed |
| `executed` | every address the run executed, in order |
| `instructionStarts` | two lists, `executed` and `diagnostics`, with one entry each for every instruction of the story's own code the run executed, in order. The first is the index in the result's `executed` where the instruction's own address stands; the addresses after it, up to the next entry, are what a library function it called ran in the script it called back. A step at which the story runs out executes no address, and its entry is where the next address would stand. The second is how many of the result's `diagnostics` were raised before the instruction, so what the instruction raised runs from there to the next entry. Both are empty unless the run asked for `executed` |
| `beatAddresses` | the addresses the run executed, each listed once its line is settled. An instruction the story runs after a line end, while it finds out whether the next line joins it, is held back until that is known: when the next line joins, it is listed with the beat it joined, and when it does not, with the beat that follows, by the run that settles it. What is held back is part of the story, so a snapshot holds it |
| `draws` | how many times the run drew from the story's random generator |
| `ambientReads` | how many times the run read something the story does not hold, so that running the same story again could answer differently: the host's time, clock or local time zone, and the identity `tostring` prints for a table or a function. The identity `textTracked` writes for a table is the one exception: it is not counted, as its section says. |

A run on a `stopped` story returns `ended` and executes nothing. A run on a `choosing` story returns the menu again, or `chose` when a menu verdict is now waiting at its site. Both answer so whatever limits the run was given, since no instruction is executed.

#### `choose(index)`

Takes the choice at `index` of the menu showing, begins a new turn and leaves the story `ready`. The next run goes on in the choice's body. When the start of the menu's beat is kept, its record on the beat history gains the choice's address in `decisions`.

- **Fails:** `noMenu`, when the story is not `choosing`; `noSuchChoice`, with `choices`, how many the menu holds.

#### `end()`

Stops the story where it stands. The call stack and any menu are dropped and the status is `stopped`; globals, counts, snapshots and the beat history stay, and a closure that a global holds keeps the variables it captured. The story is no longer untouched. The engine calls it when it gives up on a story itself, for example after a step budget is spent, and keeps the ending it then shows.

#### `hasFunction(name)`

Whether `name` is the qualified name of a function or scene that `call` can run.

#### `call(name, args)`

Runs the function or scene `name` to its return, on top of whatever the story is doing, and returns what it returned. Each argument is copied in, and one past its parameters is dropped unless it takes a `...`. Text and display tables the call writes are discarded, and the story's own line and position are as they were. A call runs to its end: it takes no limit, and the host's `progress` is how a caller notices one that runs long. The function called counts no visit, and neither does a metamethod that runs during the call, whether an operator, an index or a library function triggers it; a metamethod that a run triggers counts one. Any other script function that the function calls, itself or through a library function that is given one, as `table.sort` is given a comparator, counts its visit as in a run. The threads and the tunnels of a scene run to their end as part of the call, and an end statement in it ends the call and not the story.

- **Returns:** `values`, a copy of every value returned; `diagnostics`, the warnings raised; `conditions`, `draws` and `ambientReads`, as for a run. A reference to a scene or label returned as a value of its own comes back as text, `-> ` followed by its qualified name, where one inside a returned table is left out as the copy rules say. A function value that names nothing the program defines, as one a save or an update carried after its function was removed, is no such reference: it is a function, and comes back as one.
- **Fails:** `unknownFunction`; `paused`, when the story is inside a line; `raised`, with `diagnostics`, the warnings and last the error, and with `conditions`, `draws` and `ambientReads`, what the call did before the error.
- **After `raised`:** the story is `stopped`, as after an error in a run, with no menu, and `previous` is what it was before the call. What the call wrote stays written.

#### `standing()`

Where the story stands.

| Field | Holds |
| --- | --- |
| `status` | `stopped`, `ready`, `paused` or `choosing` |
| `untouched` | whether the declarations have just run, by `createVm`, `sibling`, `reset` or a `setProgram` that ran them again, and the story has not been started, run, called, ended, restored, loaded or written to since. `setHostField`, the host's own write, is not such a write, nor is the seed `reseed` gives, and a story whose declarations `setProgram` carried is not untouched |
| `at` | the instruction the next run executes first, or `null` when the story is `stopped` or `choosing` or stands at the end of a body |
| `previous` | the instruction executed last, or `null` when the story has executed none since it was last placed or stopped |
| `restsAfter` | when the story stands at the start of a statement that follows another in the same body, the address of that earlier statement; otherwise `null` |
| `callDepth` | how many frames are on the current thread's call stack |

#### `stack()`

The address at which each frame of each thread resumes, thread by thread and outermost frame first, followed by `standing().at` when there is one. The engine uses it to name the scenes a story is inside.

#### `counts()`

What the VM has counted since it was constructed.

| Field | Holds |
| --- | --- |
| `draws` | how many times the script drew from the story's random generator |
| `ambientReads` | how many times the script read something the story does not hold, as a run's `ambientReads` counts it |

The counts cover everything the script ran on this VM: the declarations, runs, calls and tracked reads. They only grow: `reset`, `setProgram`, a restore and a load keep them, and a sibling counts its own. A caller that reads them before and after a stretch of operations learns whether anything in between could answer differently when it runs again.

## Values operations

Declared in `VmValues.ts`.

#### `global(name)`

Reads a global.

- **Returns:** `value`, a copy.
- **Fails:** `unknownGlobal`.

#### `setGlobal(name, value)`

Assigns a global the value, copied in. The write is one the story could have made: snapshots, the write summary and the changed set all see it.

- **Fails:** `unknownGlobal`, when the program declares no global of that name; `constant`.

#### `setHostField(path, value)`

Writes one field of a table in which the host publishes its own state to the script, as the engine does with `game.loading` and `game.ending`. `path`, a `HostFieldPath`, is a global's name followed by one or more field names; every name but the last is read as a table's own field, and the last names the field written. The value is copied in, and a `null` value removes the field.

The write is the host's and not the story's. No snapshot records it, so restoring a snapshot does not undo it, the write summary does not count it, and a frozen table takes it. The changed set does record the table, so a layout bound to it refreshes.

The current VM differs. It copies a table into a snapshot or a save whole, so a snapshot or save it takes holds a host field's value as it stood. On the VM that wrote the field, the adapter writes the host's live value back after every restore and after every save checked, written or refused, so none of them undoes it there. A `loadSave` or `loadSaveValues` that succeeds replaces the story's tables, and the loaded tables hold the value the save held until the host writes the field again. The difference is one the exemption list of I-3011 carries: the current VM cannot tell the host's field from the story's when it copies a table without a change to how it copies snapshots, which the adapter does not make.

- **Fails:** `unknownGlobal`; `notTable`, with `depth`, how many names of the path led to a table before one did not.

#### `defines()`

Every define a global holds or lists, as plain data. A define has `type`, the name of the type it is an instance of, or `null` for a type's own table; `name`; `within`, the names of the defines whose tables list it, a set, which holds its type, unless the script set the type's entry for the define to something else, and never a define that only holds it in a field; and `levels`, its own fields first and then the fields of each table it inherits from, nearest first. When its parents lead to another type than its own, its own type's levels come last. A level is a copy of that table's fields, leaving out a type's entries for its own defines, and each table, in a block too, where a nearer level has a list or a table that is not a block under the same name, since that one takes its place. A block that a define writes in part is in its level with the fields that it writes. So is a block for a define that a farther level holds, whose `$type` and `$name` the reader keeps; where the property keeps the define it started with, the block's level names that define itself. A field that holds a define is in the copy, by the define's `$type` and `$name`. The engine lists a define under each name in `within` and merges the levels, because how they merge depends on the engine's schema.

#### `defineOf(table)`

Names the define a table belongs to: the define the table is, when the table is one, or else the nearest define the table inherits its fields from, as an instance made with `new` inherits from the define it was made from. The walk through `__index` goes no further than a script's field read does, so a define the script cannot reach is not named. `table` is a table's id, as a `ValueRef` holds it, or a path to the table. A path, a `GlobalPath`, is a global's name followed by any number of field names, each read as a table's own field, and the table is the value it reaches.

- **Returns:** `type` and `name`, as `defines()` gives them for that define.
- **Fails:** `unknownGlobal`; `notTable`, with `depth`, how many names of the path led to a table before one did not; `staleTable`, for a stale id; `notDefined`, when the value the path reaches is not a table, or the table inherits from no define.

#### `entries(table)`

A table's own entries, in the order `next` visits them. Each is its `key`, a number or a string, and its `value` as a `ValueRef`. An entry with a key of another kind is left out. Nothing is tracked as read.

- **Returns:** the entries, or `null` for a stale id.

#### `holdRef(ref)`

Keeps the table or function a `ValueRef` names for the caller, so its id stays good across runs even when nothing in the story reaches it. Holds are counted: each is ended by one `releaseRef`. Holding a `value` does nothing and answers `true`.

- **Returns:** `true`, or `false` for a stale id.

#### `releaseRef(ref)`

Ends one hold. Releasing what is not held, or a stale id, does nothing.

## Snapshots and history

Declared in `VmSnapshots.ts`.

#### `capture(kind)`

Captures the story as it stands, in any status, and returns the snapshot's id. A `keyframe` holds the whole story. A `delta` holds what changed since the snapshot the story was last captured as or restored to, and needs that snapshot. Once that snapshot is let go, a delta holds what changed since the newest one behind it that is still kept, and needs that one. When there is none, or the chain of deltas behind it has reached the VM's limit, a request for a delta captures a keyframe. `snapshotNeeds` tells which was captured: a keyframe needs nothing.

#### `captureBeat(kind)`

Captures the beat the story is in. While the story is `paused` or `choosing` in a beat whose start is kept (see [`run`](#runoptions)), that is the state the beat began in, so restoring it runs the beat again. Otherwise it is the story as it stands. When nothing has changed since the snapshot it last returned, it returns that id again. `keyframe` asks for the same state as a keyframe and returns a new id when the snapshot held was a delta.

A snapshot it returns right after `choose` remembers the menu's snapshot and the choice taken, when the story recorded history. This document calls such a snapshot one after a choice, and `snapshotNeeds` tells one by naming the menu's snapshot. Which snapshots are ones after a choice in other situations is for [the corpus](#what-the-corpus-settles).

#### `canRestore(snapshot, placement?)`

Whether `restore` with the same arguments would succeed now. `false` for a stale id.

#### `restore(snapshot, placement?)`

Puts the story back as the snapshot holds it, in the status it was captured in. Tables are restored in place, so a table id the snapshot's story held still names its table. `placement` is `"translated"` by default: a position the program no longer holds as it was when captured is placed by its saved form. `"exact"` restores only when every position is still held as captured. What a restore into another version of the program keeps besides the story's values and positions is for [the corpus](#what-the-corpus-settles).

- **Fails:** `staleSnapshot`; `unplaced`, with `flow`, the flow of the position that has no place, when the VM can name it.

#### `loadSnapshot(snapshot)`

Loads a snapshot as the save of it would load, without writing the save: the story stands as the snapshot holds it, and the beat history is replaced by the snapshot's own beat.

- **Fails:** `staleSnapshot`; `unloadable`, when the snapshot is one after a choice, was captured under another version of the program, or holds a position the program no longer holds.

#### `releaseSnapshot(snapshot)`

Tells the VM the caller no longer needs the snapshot. The VM frees a snapshot when no beat record and no other snapshot needs it, and from then on its id is stale. Releasing a stale id does nothing.

#### `snapshotNeeds(snapshot)`

The snapshots this one cannot be restored or saved without: the keyframe and deltas it builds on, and the menu's snapshot when it is a snapshot after a choice. A caller that drops snapshots to save memory keeps the ones another still needs.

- **Returns:** their ids, or `null` for a stale id.

#### `snapshotsSize(snapshots, within?)`

An estimate, in bytes, of what the listed snapshots hold together, counting once what several of them share. The figure is comparable only with other answers of the same VM.

`within` is for a caller that only asks whether the snapshots fit in that many bytes, again and again while it adds to the end of the list. An answer up to `within` may then be above the estimate, never below it, and an answer over `within` is the estimate itself. That lets the VM count only what was added or changed since the last such question. A VM may ignore `within`.

- **Returns:** the estimate, or `null` when one of the ids is stale.

#### `history()`

The beat history, oldest first, the newest `rewindBeats` records of it: the points a rewind can return to. Under `history: "record"` it gains the point the story is first run from, the point each line ends at, and the point right after each choice; a line that ends in a menu adds none, since the start of its beat stands for the menu. A record is `snapshot`, which restores the story to the point; `waited`, whether the record was made at a line end, where the story rested, as against a point a beat only began from, such as the one right after a choice; `rewindFloor` and `decisionsFixed`, the two rewind flags a save keeps; and `decisions`, the addresses of the choices taken from the menu of the beat that began there, in the order taken. No operation sets the two rewind flags: a record has them when the save it was loaded from held them. Which points become records, and which record is newest, when the story is restored, loaded, written to between beats or run without history, is for [the corpus](#what-the-corpus-settles).

## Saves

Declared in `VmSaves.ts`. A save is text. Saves are compared by what they load, not byte for byte.

#### `toSave(gameVersion)`

Writes a save of the story: the newest `saveHistory` records of the beat history, each with its positions in the saved form. While the story is `paused` or `choosing`, the save holds the beat it is in from that beat's start. After a choice is taken, the save holds the menu's beat with the choice taken, which `loadSave` takes again, so that a program whose menu no longer offers the choice finds that out at the menu. How long after the choice that holds, and what a save holds when the menu's beat had no start kept, are for [the corpus](#what-the-corpus-settles).

- **Returns:** `save`, and `watched`, for [watches that follow captured variables](#debug), in the order of the watch list.
- **Fails:** `noBeatStart`, when the story is `paused` or `choosing` in a beat whose start is not kept, as after a run that skipped history (see [`run`](#runoptions)); `outOfMemory`, when there is no memory for the text.

#### `toSaveAt(snapshot, gameVersion, history)`

Writes a save of the beat a snapshot holds and leaves the story as it stands. `history` is `"beat"` for that beat alone, `"history"` for the beat history up to it, or `"reached"` for that beat alone without the choices made from it after the snapshot was taken. A `"reached"` save's decisions are empty, or exactly the choice taken when the snapshot was taken after one, and nothing the story does after the snapshot changes them. Its flags are those of the beat's record as it is now, and they can change after the snapshot: a snapshot taken by `capture`, or after a run that skipped history, stands for no record, and has no flag set, until a later `run` starts from it and makes it the snapshot of the newest record, whose flags it then has. The snapshot that stands for a choice is the one `captureBeat` takes right after it; when a `capture` was taken at that same point first, `captureBeat` returns that snapshot and it stands for the choice from then on. `"beat"` and `"history"`, in contrast, write the decisions of the beat's record as it is now, so they keep a choice made from that beat later. For a snapshot after a choice, the save holds the menu's beat with the choice taken, which `loadSave` takes again.

- **Returns:** `save`.
- **Fails:** `staleSnapshot`; `unrestorable`, when the snapshot cannot be restored in the program the VM holds; `outOfMemory`, when there is no memory for the text.

#### `canSaveAt(snapshot)`

Whether `toSaveAt` would succeed for the snapshot now, where there is memory for the text.

#### `parseSave(save)`

Reads a save's header and leaves the story alone.

- **Returns:** `header`: `format`, `engine`, `engineVersion` and `gameVersion`.
- **Fails:** `unreadable`, when the text is not a save this VM reads; `newerFormat`, with `format`. Each carries a `message` a player can be shown. It places nothing, so it cannot fail as `unplaced`.

#### `checkSave(save)`

Whether `loadSave` would accept the save, without changing the story.

- **Fails:** `unreadable`, `newerFormat` and `unplaced`, each as `loadSave` fails with it.

#### `loadSave(save, options?)`

Replaces the story with a beat of the save: the newest one whose every position the program can place exactly, or failing that the newest it can place at all. The beat history becomes the save's beats up to that one, leaving out any the program cannot place, so nothing after the loaded beat is kept. When the loaded beat is the save's newest and the save recorded a choice taken after it, the VM runs the story to that menu and takes the choice again. That run takes the condition verdicts waiting at the sites it meets, and a menu verdict goes on waiting. A choice recorded after a newer beat than the one loaded is not replayed. Which beat an edited program places a save at is recorded case by case by [the corpus](#what-the-corpus-settles).

- **Returns:** `report`: `header`; `beats`, how many beats the save holds, and `beat`, which of them was loaded; `exact`; `warnings`, in the order raised; and `chosen`, `"taken"` when a recorded choice was taken again, `"unplaced"` when it could not be placed or its menu no longer offers it, and `null` otherwise. And `chose`, the menu the load ran to and the choice it took again, as a `chose` stop carries them (`site`, `caption`, `choices` and `index`), or `null` when it took none; a caller that records the menus a story passed records this one. And `diagnostics`, what the story raised while it ran to the menu. When the choice is not taken, whether the menu no longer offers it or the story raised an error on the way, the story stands at the loaded beat as if the save had recorded no choice.
- **Fails:** `unreadable`; `newerFormat`; `unplaced`, with `flow`, when no beat of the save can be placed. Each carries a `message`.

## Save values and starting values

Declared in `VmSaveValues.ts`. These operations name a value by the key the editor uses for it:

| Key | Names | Takes |
| --- | --- | --- |
| `seed` | the story's random seed | a whole number |
| `store:<name>` | a declared global that is not a constant; a define instance is named `<Type>.<name>` | any literal |
| `store:<name><accessor>` | one field the declarations give the table that store holds: `<accessor>` is `.<key>` for a key that is a name and not a reserved word, and `[<key>]` for any other key, written as `formatLiteral` writes it (`store:bag.hp`, `store:bag[7]`, `store:bag["23"]`, `store:bag["a.b"]`, `store:bag["end"]`); a table key has none, and an item of the table's list, keys 1 to n, which its [literal](#literal) writes without keys, is no field | any literal; nil removes the field |
| `visits:<flow>` | how many times the scene, branch or label of that qualified name was visited | a whole number, 0 or more |
| `place:<index>:<line>:<uri>` | the visit count of a once-only option or an alternator: the one at position `index`, counted from 0 in column order, among those on line `line` of the script `uri` | a whole number, 0 or more |
| `form:<saved form>` | the same kind of count, named by its saved form, which survives edits to the script | a whole number, 0 or more |
| `local:<frame>:<name>` | the local `name` of frame `frame` of the current thread, the outermost being 0 | any literal |

A field's key keeps its kind, so `store:bag[23]` and `store:bag["23"]` name different fields in a VM that holds both. The current VM holds a key whose text is the text it gives a number as that number, as [Literal](#literal) describes, so it lists and takes such a field by the number's form (`store:bag[23]`), and a string key whose text is no number's (`"007"`) by the string's.

#### `saveValues()`

Lists what the story holds.

- **Returns:** `values`: the `seed`; a `store:` value for every store that has a literal form, with one for each field the declarations give a table store and each stored field of a define instance; a `visits:` value for every scene, branch and label; and a `place:` value for every once-only option and alternator visited at least once. And `frames`, the frames of the current thread, outermost first. A frame is `flow`, the flow it stands in; `address`, where it stands or resumes; `scopes`, outermost first, each a list of locals with `name` and `value`, the value absent when the local holds something with no literal form; `scopeFlows`, the flow whose parameters each scope after the first holds; and `links`, each local that is bound by reference to a local of another frame, with that `frame` and `scope`. And how far the run has come: `draw`, the last random draw, 0 when nothing was drawn since the seed was set; `turn`, the turn index, -1 before the first turn begins; and `visitedAt`, the turn index of the last visit of each count above 0, under the count's key in `values`.

A table store's keys are those its declarations give it, so replacing the table a store holds changes none of its keys.

After `loadSaveValues`, `frames` are the frames the save wrote, each with an `address` of `null`.

#### `applySaveValues(changes)`

Applies each change, a key with its new value, checked against the story as the changes before it left it. A `seed` restarts the generator's sequence from the new seed. A count raised from zero is marked as visited on the current turn. A local bound by reference writes through to the variable it refers to.

- **Returns:** `skipped`: each change that was not applied, in the order given, with `reason` `"unknownKey"`, when the key names nothing in this story, a `store:` field among them when the declarations do not give the store that field or the store holds no table, or `"wrongType"`, when the value is not of the kind the key takes. The other changes are applied.

#### `loadSaveValues(save)`

Loads only what the newest beat of a save holds by value: globals, tables, counts, the seed, the last random draw and the turn index. It places no position, so a save that `loadSave` refuses as `unplaced` can still be listed and edited. The story is `stopped`, and the save's frames are kept for `saveValues` and for `local:` changes until the story is next started, reset, restored or loaded.

- **Fails:** `unreadable`; `newerFormat`.

#### `savedKey(key)`

The `form:` key that names the same count as a `place:` key, or `null` when the key names no count.

#### `placeSavedKey(key)`

The `place:` key that the count named by a `form:` key has in the program the VM holds, or `null` when the form has no place in it. Two `form:` keys name the same count when they give the same answer.

## Saved positions

Declared in `VmSavedPositions.ts`. A saved form is text that names a place in the source rather than in the compiled code, so that it can be found again in a later version of the program. All four operations read only the program.

#### `savedInstruction(address)`

The saved form of one instruction, or `null` when the program holds none at the address. It is compact, and it places only while the instruction's statement is unchanged and where it was.

#### `placeSavedInstruction(saved)`

The address the saved instruction has in the program the VM holds, or `null`.

#### `placedInstructions(addresses)`

The addresses, in their order, that `placeSavedInstruction(savedInstruction(address))` would give back unchanged in the program the VM holds; the others are left out. It reads the program's positions and builds no saved form, so it costs a lookup per address.

#### `savedStatement(address)`

The saved form of the statement an address is in, with enough of its neighbourhood to find the statement after edits around it, as a save's positions are found.

#### `placeSavedStatement(saved)`

The address of that statement in the program the VM holds, or `null` when it cannot be placed.

## Debug

Declared in `VmDebug.ts`. A debugged run is an ordinary `run` that asks for `breakpoints`, `watches` or both, usually with `steps: 1` while stepping. Where a breakpoint goes is a question for the program root; the VM takes addresses.

A breakpoint and a watch are reported after an instruction of the story's own code has run.

- A breakpoint is hit when that instruction, or one a library function executed for it, is at a breakpoint's address.
- A watch is hit when the instruction assigned the variable the watch follows, unless the variable holds after the instruction the very table or function it held before it. Assigning a nil, boolean, number or string is a hit whatever the value, one equal to the value before included. Changing a table's fields assigns nothing to the variable and is no hit. An assignment the script makes inside a library function counts for the instruction that called the function, and what more is seen of it there is for [the corpus](#what-the-corpus-settles).

#### `setWatches(watches)`

Replaces the watches. A watch is `name` with a `scope`: `null` for a global, or a frame's `scope` label for a local of that flow. A watch is named, in `breaks` and in `watched`, by its place in this list.

A watch follows one variable: the global, or the local of that name in the innermost scope of the innermost frame with that label. The VM looks for it when the watch is set, and a run that checks watches looks again when it begins and after every instruction of the story's own code, because scopes open and close as the story runs. A watch set before its local exists therefore follows the local from the instruction that declares it, so the next instruction that assigns it is a hit and the declaration is not one. A watch keeps the variable it already follows for as long as that variable is in scope, and an assignment made to a variable before the watch came to follow it is no hit.

A watch may follow a captured variable, one that outlived the frame that declared it, which no frame holds and only closures reach. `toSave` lists each such watch in `watched`, as `watch`, `savedAs` (the number the save gave the variable) and `lineage` (a number the VM gives the variable and passes on, drawn at random so that a variable in another session does not share it). Handing an entry back in `loadSave`'s `options.watched` makes the watch follow the loaded variable, provided the watch still follows a variable of that lineage when the save is loaded. Otherwise the entry is ignored and the watch is found afresh.

#### `threads()`

The story's threads, oldest first, each with its `id` and whether it is the `current` one.

#### `frames(thread)`

The frames of a thread, outermost first. A frame is `kind`, `"function"`, `"tunnel"` or `"call"` for a function run by `call`; `name`, the label to show; `scope`, the qualified label that `Watch.scope` matches; and `address`, where the frame stands: the instruction executed last for the innermost frame of the current thread, the call it waits on for an outer frame, and where it resumes for the innermost frame of another thread, or `null` when the frame has no such place.

- **Returns:** the frames, or `null` when there is no such thread.

#### `variables(scope)`

The variables of `{ kind: "globals" }`, every global, or of `{ kind: "frame", thread, frame }`, the locals of one frame, where `frame` is its place in `frames(thread)`. Locals are listed innermost scope first and each name once. Names the compiler made are left out, and a local bound by reference shows the value it refers to. Each variable is its `name` and its `value` as a `ValueRef`; `entries` opens a table.

- **Returns:** the variables, or `null` when there is no such frame.

#### `functionName(fn)`

The name to show for a function value, written as the author writes a reference to it. A closure is named by the function it runs.

- A reference to a scene, branch or label is `-> ` followed by its qualified name, as `call` returns one.
- A function of the program is its qualified name, such as `helper`, or `outer.inner` for a function or `local function` declared inside another, unless a part of that name holds a `$`: only a name the compiler generated does (see [Generated names](binary-program.md#generated-names)), as for a function written inline or declared as a table's field (`function t.m()`), and such a function has no name here. A field's function stays without one though `tostring` shows it by the field (`function: outer.m`), because an author writes no reference as `outer.m`, and two functions of one field name would be one name.
- A function a `run` file declares is qualified by the file's name in place of the wrapper the compiler makes for the file, so `greet` in `helper.sdm` is `helper.greet`, as `tostring` of the function gives it.
- A library function is the name the library gives it, such as `math.floor` or `tostring`. A string method reached through a string, as `("x").sub`, is the string library's, `string.sub`.
- A function value that names nothing the program defines, as one a save or an update carried after its function, scene, branch, label or `run` file was removed, has no name. Neither has a closure whose function is no longer a function of the program.

- **Returns:** the name, or `null` for a function with no name and for a stale id.

#### `setVariable(scope, name, value)`

Assigns a global, or the innermost local of that name in a frame.

- **Fails:** `noSuchFrame`; `unknownVariable`; `constant`; `boundElsewhere`, when the local is bound by reference to a variable declared in another frame, which is where to change it.

#### `setEntry(table, key, value)`

Writes one entry of a table. A nil value removes it. The write is seen as `setGlobal`'s is.

- **Fails:** `staleTable`; `frozen`; `nanKey`, when `key` is NaN, which no table holds.

## Search

Declared in `VmSearch.ts`. The route planner and the game's route replay force decisions by handing the VM a script of verdicts.

- Every verdict is keyed by the address of its decision site, and a site's verdicts are consumed in the order given.
- A condition verdict is `{ kind: "condition", site, value }`. When the story evaluates the condition at a site with a verdict waiting, the condition takes the verdict's value. This holds wherever the condition is evaluated, the declarations included: a `reset`, a `start` whose preset runs them again and a program update that runs them again consume the verdicts waiting at their sites, and the `conditions` they return carry the forced values.
- A menu verdict is `{ kind: "choice", site, choice }`, where `site` is the menu's site and `choice` is the address of the choice to take. Whenever a menu is showing and a verdict is waiting at its site, the VM consumes the verdict and takes the choice with that address as `choose` would, the first in the menu's order when several share it, and the run stops with `chose`. When the menu shows no choice with that address, the verdict is consumed all the same and the menu waits.
- A run with `decisions: "pause"` stops before a decision site that has no condition verdict waiting, and takes every other decision without stopping.
- A search runs with `stopAtBeats: false`: it goes on past every finished line, and the line's text, tags and display tables are not copied out. A run stops at a menu, a decision, a breakpoint, a limit or an ending as it would with beats.
- A decision site met inside a library function, in the script it calls back, cannot pause the run, which stops only between instructions of the story's own code. What becomes of its condition and of a verdict waiting for it is for [the corpus](#what-the-corpus-settles).

The script is not part of the story. A snapshot and a save do not hold it, and restoring does not move its cursors.

#### `setDecisions(verdicts)`

Replaces the script and sets every cursor to zero. An empty list clears it.

#### `extendDecisions(verdicts)`

Adds verdicts after the ones waiting. A caller that pauses at a decision, decides it and goes on adds the verdict it decided.

#### `decisionCursors()`

How far the script has been consumed since it was set: `taken`, how many verdicts in all; `conditions`, each site that has had a condition verdict consumed, with how many; and `choices`, the same for menu verdicts.

#### `snapshotDigest(snapshot, options)`

A digest of the story a snapshot holds. Two snapshots of one VM with equal digests hold stories that no run can tell apart: the same positions, stacks, output, counts and random generator, and the same values, a number compared exactly, so that negative zero is not zero. A search drops a state whose digest it has seen, so a digest that is equal for two stories that differ loses a route. A digest means nothing in another VM or another session and is not for storing.

- `counts`: `"all"`, the default, or `"ahead"`, which lets the VM leave out the visits and turns that no instruction the story can still come to reads. Two stories whose digests are then equal differ at most in those counts: every run of them goes the same way, and only a caller that reads the counts itself can tell them apart. A VM may keep a count it cannot rule out, up to keeping them all, which costs a search time and no route.
- `within`: with `"ahead"`, the scene the search's runs stay within, as `within` of `run`. What another scene reads after a jump out of this one is then not ahead.
- **Returns:** the digest, or `null` for a stale id.

## Write tracking

Declared in `VmWriteTracking.ts`. There is one tracker. Two callers that want it at once agree between themselves who holds it.

#### `trackWrites(tracking)`

`"on"` begins an empty summary; when tracking is already on it changes nothing. `"off"` stops and discards the summary.

#### `takeWriteSummary()`

Returns what the story did since tracking began or the summary was last taken, in runs and calls alike, and begins an empty one. While tracking is off it is empty.

| Field | Holds |
| --- | --- |
| `globals` | the names of the globals assigned, each once |
| `tables` | the ids of the tables written |
| `captures` | how many captured variables were written |
| `visits` | the visit counters counted, in order, one entry for each visit. A number names one counter of the program the VM holds |
| `calls` | how many calls the story made, to script functions and to library functions other than operators and text builtins |
| `random` | whether the state of the random generator changed, by a draw or by a new seed |

## Reactive

Declared in `VmReactive.ts`.

#### `trackChanges(tracking)`

`"on"` makes the VM record every global assigned and every table written in the changed set, and makes tracked calls record what they read. `"off"` stops both and empties the changed set.

#### `callTracked(name, args, options?)`

Runs a function as `call` does, with two differences. Tables and functions cross by id: an `Argument` may pass one the VM holds, and one returned comes back as its id, not as a copy. And the result says what the call read.

- **Returns:** `values`, each a `ValueRef`; `reads`, the names of the globals and the ids of the tables the call read, empty while change tracking is off; `diagnostics`, `conditions`, `draws` and `ambientReads`, as `call`. A reference to a scene or label returned as a value of its own comes back as text, as `call` gives it.
- **Fails:** `unknownFunction`, `paused` and `raised`, each as `call` fails with it; and `staleArgument`, with the `index` of the first argument whose id is stale. Nothing has run then. A `raised` failure carries `reads` as well, what the call read before the error, so a caller evaluates the binding again when one of them changes.
- **`options.trapped`:** `true` for a call whose error does not end the story. Left out or `false`, an error leaves the story `stopped`, as after `call`.

A trapped call that raises nothing answers exactly as it would without the option. It takes no limit either. When the script raises an error the script does not catch itself:

- The call fails with `raised`, with `reads`, `conditions`, `draws` and `ambientReads`, what the call did before the error. `diagnostics` holds the warnings raised before it and not the error, so the caller learns that the call raised and not the message. A caller that wants the message makes the call again without the option.
- The story stands where it stood: `standing` gives the same `status`, `at`, `previous`, `restsAfter` and `callDepth`, the beat is the one it was, and a story that had ended keeps its ending. The next `run` goes on as if the call had not been made.
- What the call wrote before the error stays written: a global it assigned and a table it wrote keep their new values and are in the changed set, and the draws it made from the story's random sequence are made. Nothing the script does is undone, as after an error `pcall` catches.

A trapped call takes a function. For the name of a scene, which `callTracked` runs without the option, it fails with `unknownFunction`, and nothing has run.

`reads.globals` follows what each read resolves to while the script runs, so every global whose assignment could change the result is listed:

- A name that resolves to a parameter, a local, a loop variable or a captured local lists nothing, whether or not a global has the same name. The rule is applied to each read, not to the name: a function that reads the global `hp` and then declares a local `hp` lists `hp` for the first read only, and `local hp = hp` lists it.
- Any other name lists itself, a name no global has yet included, since a later assignment can make that global. A function's or a library's name used as a value is such a name, and so is the name a call finds its function through when that name is a variable.
- A path lists its first name when that is a global: `bag.coins` lists `bag`. When a global holds the whole path as its own name, the path is listed as that name.
- A read through `_G`, as `_G.hp`, `_G[key]` or `rawget(_G, key)`, lists the global it names and not `_G`, whatever local has that name.
- A call of a library function the VM looks for in a global of the library's name first, as `math.floor` in `math`, lists that name.
- An assignment lists nothing by itself.

`reads.tables` lists every table whose contents or metatable the call looked at, however the script looked, so every table whose change could change the result is listed:

- An index (`t.key`, `t[k]`), a path, `#t`, `rawlen`, `rawget` and `next` list the table, whether or not they find a value.
- A loop lists the table it goes over once it takes a step, with or without `pairs` or `ipairs`. A loop over `instances` or `iinstances` lists the type and every type it inherits from, and `props` lists the table and every table it inherits from.
- `unpack`, a library function that reads a table, as `table.concat`, `table.find`, `table.clone` and `table.remove`, and a built-in method, as `items:len()`, list the tables they read. `table.move` lists its source. `sortby` lists the rows as well, whose keys it compares.
- A lookup that goes on through `__index` lists each table it reaches and the metatable that led there. `getmetatable`, `tostring` and an operator or a call that looks for a metamethod list the table and its metatable. `new` lists the type and every type it inherits from, with their metatables.
- A use that needs only which table it is lists nothing: passing it, storing it, returning it, comparing it with `nil`, or `type(t)`.
- A write lists nothing by itself: an assignment to a field, `rawset`, `setmetatable`, and the library functions that only write, as `table.insert`, `table.sort` and `table.clear`.

A caller that evaluates several bindings for one element makes one tracked call for each and joins their reads.

#### `textTracked(value)`

Writes a value as text the way the story writes an interpolated `{value}`, which is the way Luau's `tostring` writes it: `nil`, `true` or `false`, a number in Luau's form, a string as itself, a function as `function: ` and its name, a table with a `__tostring` metamethod as the string or number the metamethod returns, and any other table as its identity. An identity is `table: 0x` and a number in lowercase hexadecimal, padded with zeros to eight digits. The VM numbers a table when it first writes that table's identity, whether for the script or for `textTracked`, from 1 in the order it does so, and the table keeps its number, so the first is `table: 0x00000001` in every VM. `value` is an `Argument`, so a table or function a tracked call returned passes by id. A `__tostring` metamethod runs as script, inside the operation, and its reads are tracked as a tracked call's are, so a layout that shows a table writes it again when something its metamethod read changes. A scalar is written without running the script: it reads nothing and never fails.

- **Returns:** `text`; `reads`, `diagnostics`, `conditions`, `draws` and `ambientReads`, as `callTracked`. The identity of a table is not counted as an ambient read, so a layout that shows a table keeps its beat-only display; a later display may keep an identity that a rebuilt story would number differently. Running `__tostring` counts no visit, and neither does a metamethod that `__tostring` triggers, as in a tracked call.
- **Fails:** `paused`, as `call` fails with it, for a table or a function; `staleArgument`, with `index` 0, when the value's id is stale, and nothing has run then; and `raised`, with `reads`, when the metamethod raises or returns neither a string nor a number, which raises `'__tostring' must return a string`. The VM raises that error after the metamethod has returned, and `attempt to call a number value` (or the type it is) before a `__tostring` that cannot be called runs, so in both the diagnostic's `address` is `null`. When a script instruction writes the table instead, inside the metamethod or in a run or call, the `address` is that instruction's.

#### `takeChanges()`

Returns the changed set, the names of the globals assigned and the ids of the tables written since it was last taken, and empties it.

A table is written when its contents, its metatable or its frozen state is set: by an assignment to a field, by `rawset`, `setmetatable` or `table.freeze`, by a library function that writes a table, as `table.insert`, `table.remove`, `table.sort`, `table.move` into its destination and `table.clear`, by a declaration the script runs, or by the caller through `setEntry`, `setHostField` or `applySaveValues`. A write counts whether or not the value it sets is a new one. Reading a table never puts it in the set, and neither does showing a line, though the VM joins the line's parts in the table it is shown from.

#### `restoreChanges(changes)`

Adds a set back, so that a caller who took the changed set for its own purpose leaves it for the caller who refreshes from it.

## Host

Declared in `Host.ts`. A VM is constructed with a host and reaches its environment through nothing else, so a story given a fixed host, a seed and the same operations gives the same results on any machine.

| Function | Gives |
| --- | --- |
| `log(level, text, at, warnedBefore)` | nothing: a line the script printed. `level` is `"info"`, which is what the `print` builtin writes, and `at` is the address of the instruction that called it, or `null` when there is none. `warnedBefore` is the warnings the operation has raised since its last `log`, in order, so a host can place the line among them. The result of the operation lists them again: all that its `log` calls were given are the first warnings of its `diagnostics` |
| `unixTime()` | seconds since the Unix epoch, for `os.time`, `os.date` and a seed that was not given |
| `clock()` | seconds on a clock that never goes back, for `os.clock` |
| `localOffset(unixTime)` | seconds east of UTC in effect at that time, for `os.date` in local time |
| `toggleConsole(open)` | nothing: the script asks for the player's console to open, `true`, which is what `debug.console.open` calls, or to close, `false`, which is what `debug.console.close` calls. The host decides whether to act on it |
| `progress(at)` | nothing: it is how the host hears that the VM is still running. The VM calls it once in every 1,024 instructions it executes, whichever operation is running them, with the address of the instruction it is at, or `null` when there is none. A host that reads its own clock there can tell when one operation has run for long, and where |

The VM calls the host only while the script runs, in the operations [Rules](#rules) lists. A host function returns its answer and calls nothing on the VM.

## An example

A caller plays a story to its end like this.

```ts
const created = createVm(program, host, { saveHistory: 16 });
if (!created.ok) {
  throw new Error(created.failure.message);
}
const vm = created.vm;
for (;;) {
  const { stop, diagnostics } = vm.run({ steps: 100_000 });
  diagnostics.forEach((diagnostic) => report(diagnostic.severity, diagnostic.message, diagnostic.address));
  if (stop.kind === "beat") {
    show(stop.beat);
  } else if (stop.kind === "choices") {
    vm.choose(await pick(stop.caption, stop.choices));
  } else if (stop.kind === "ended") {
    finish(stop.ending, stop.last);
    break;
  } else if (stop.kind === "stepLimit") {
    vm.end();
    finish("error", null);
    break;
  }
}
```

## The adapter over the current VM

`packages/sparkdown/src/ts-vm/storyVm` implements `Vm` over `ProgramStory` until I-3032 replaces it. `createPackedStoryVm` is its `CreateVm`: it loads the packed program into a `ProgramRoot` and checks that every library function its instructions name exists, and `setProgram` does the same with an update. The corpus runner plays every case through these two (`corpus/README.md`). To decide whether the declarations carry, the adapter compares the two roots: their generations, their declarations, their constants' names and the code of every function, statement by statement in order.

The adapter also takes its program by reference: `createStoryVm(root, host, options, builtins)` constructs a VM over a `ProgramRoot`, whose declarations read the built-in definitions of a second root, `builtins`, when the caller gives one, and `setProgramRoot(root)` replaces the program, decides and answers as `setProgram` does. The game, the compiler's declaration run and the definition resolver reach these two only through a `ProgramVmBackend` (`packages/sparkdown/src/program/ProgramVmBackend.ts`), which creates a `Vm` from a root and applies the next root to it. Each takes the backend as an optional argument, and the adapter's is the default.

Every caller outside `packages/sparkdown/src/ts-vm` reaches the VM only through `Vm`, and `packages/sparkdown/test/vmBoundary.test.ts` fails when product source other than `ProgramVmBackend.ts` names a module of that directory. For the tests of its internals the adapter lends `story`, the `ProgramStory` it holds, and `programSnapshotOf(snapshot)`, the `ProgramSnapshot` behind a snapshot id; neither is part of `Vm`. While a `Vm` operation runs, the adapter sets aside an `onError` handler such a test left on the story, so the operation's result carries the script's errors, and outside its operations the story hands its errors to that handler.

Each adapter VM holds a `VmContext` (`ts-vm/VmContext.ts`): its host, its counts of draws and ambient reads, and the identities that `tostring` prints for a table and that a table takes as a key. Every `ProgramStory` the VM builds, a replaced program's included, shares it, so what the script prints, its clock, its local-time reads, `progress` and the seed that construction, `reset` and a replaced program take from `unixTime` all reach that host, and the numbers of printed identities go on from the last one the VM gave. A `ProgramStory` built without a context, as the benches build one, gets the process host of `program/processHost.ts`, the one file in the VM's directories that reads the machine; `test/vm/vmHost.test.ts` scans for any other.

A snapshot captured while the story is `paused` restores into the same line, so the next run goes on with that line instead of beginning another.

## Decisions

### How a forced decision names a choice

**Decision:** by the address of the choice's `Choice` instruction, a number. `Choice.address` carries it in every menu, a menu verdict carries it as `choice`, and a beat record's `decisions` hold it. When several choices of one menu share an address, which a choice raised twice in one beat does, a verdict takes the first in the menu's order. The `choices` stop gives the menu's site, so a caller keys a menu verdict by the site the VM itself reports.

**Reason:** the address is already what identifies a choice. `ProgramStory` writes it into `sourcePath` as a decimal string (`ProgramStory.ts:2079`), and the beat history and the save reader turn the string back into the number (`ProgramStory.ts:1135`, `ProgramStory.ts:789-791`). A site that comes back with the menu spares the caller working it out: the planner reads it from the previous address (`planRoute.ts:1235`) while the VM matches on the instruction it last ran (`ProgramStory.ts:1830-1833`).

**Alternative:** the string, which carries nothing the number does not. The choice's index in the menu, which changes when a condition hides a choice above it. The address with a count of its occurrences in the menu, which tells apart two choices the planner does not tell apart today.

### How a table is copied out

**Decision:** the rules under [Value](#value). A table whose keys are 1 to n is a list. Any other is a map of its string, number and boolean keys, with a string key kept over a number key of the same text. A table inside itself, a function and a flow reference are left out of a map and are `null` in a list. A copy holds own entries only.

**Reason:** it is what the engine's one table reader does where that reader is defined (`buildContextFromStory.ts:96-118` treats keys `"1"` to `"n"` as a list and skips closures), completed where it is not: that reader recurses without end on a table that contains itself and passes a flow reference through as a VM object. Leaving out what cannot be copied keeps every other field of the table usable, where refusing the copy would lose a whole global to one function-valued field. A copy that followed `__index` would make an instance of a define carry its type's fields, which `defines` returns level by level so that the engine can merge them.

**Alternative:** refusing to copy a table that contains itself, which makes reading a global fail for an ordinary tree with parent links. A depth limit, which cuts honest deep data and still copies a cycle to that depth. A list of key and value pairs for every table, which keeps every key exactly and makes every reader in the engine walk pairs to read a field; `Literal` is that exact form, kept for the values a person edits.

### What a run's result carries in place of the hooks

**Decision:** `onExecute` and `executedLog` become `executed`; `beatLog` becomes `beatAddresses`; `onEvaluateCondition` becomes `conditions`, each with its site; `onError` becomes `diagnostics`; and `onMakeChoice` becomes the `chose` stop, which carries the menu and the choice taken when a verdict took it, since a caller that calls `choose` already knows what it chose. The two address lists are filled only when the run asks for them. What stops a run, and what it records, is said in the options of that run and is not a mode set on the VM.

**Reason:** no hook reads the VM when it fires. The game's record what they are given (`Game.ts:1276-1288`), and during a search the planner replaces them with ones that record nothing (`planRoute.ts:773-775`) and saves and restores each mode it changes (`planRoute.ts:738-746`, `planRoute.ts:1091-1096`). The game sets the step limit, the two logs and the write watch before every continue and clears them after (`Game.ts:3807-3839`). Each of those is an argument of one run, so passing it with the run removes the saving and restoring and lets the planner and the game share a VM without one's settings reaching the other's runs.

**Alternative:** setters for breakpoints, the decision pause and the logs, as the hooks are fields today, which leaves the planner clearing and restoring the game's settings around a search. A result that always lists every executed address, which a shipped game pays for and never reads. A callback through the host for each instruction, which costs a crossing per instruction.

### A run says where each instruction of the story starts

**Decision:** a run that fills `executed` also fills `instructionStarts`, which divides `executed` and `diagnostics` by the instructions of the story's own code. It holds plain numbers.

**Reason:** a caller that runs a whole line in one call still needs to know what belongs to the last instruction: the game reports that instruction's error before its warnings, and names the line the story stood on before it. The addresses alone do not say. A library function that calls the script back runs as part of one instruction, so `executed` lists what the script ran inside it beside what the story ran, and a recursive function that calls `table.sort` lists the address after the call before the outer call has returned. A function called through a variable may be the script's own, whose instructions are the story's, or the library's, whose callback is not, and both list the same addresses. The VM knows the division without work, since a run can stop at each one.

**Alternative:** the caller dividing the list itself by following calls and returns through the program, which repeats the VM's rules in the engine, cannot tell the two calls through a variable apart, and would have to be right for every VM. Running one instruction at a time, which costs a call into the VM for each. An operation or an option of its own, which the lists do not need, since every caller that asks for `executed` can use them.

### How a restored ending reaches a resumed game

**Decision:** the engine keeps the ending it shows, and the surface has no ending setter. The VM reports an ending once, in the `ended` stop of the run that ends the story. A snapshot and a save hold where the story stands, which for an ended story is nowhere, and no ending, so a story restored or loaded already stopped reports `ended` with an `ending` of `null`. The engine writes the ending beside the snapshot id in its checkpoint body and beside the save in its save data, as `SaveData.ending` holds it today, and reads it from there after `restore` and `loadSave`. A caller that hands such a story to another, as the game hands one to the planner's look-ahead, passes the ending with it as data.

**Reason:** the ending the engine shows is not always one the VM produced. The engine ends a story itself when a step budget is spent or the call stack passes its depth limit (`Game.ts:3701-3710`, `Game.ts:2177-2190`), and it already stores the ending in its own save data: both writes after a load take the value from there and never from the VM's save (`Game.ts:3382`, `Game.ts:3494`). The VM keeps only what it can observe.

**Alternative:** an ending held in every snapshot and save, which changes the save format for a value the engine already stores and still cannot hold an ending the engine declared. An ending setter, which makes the VM a place to keep a value it never reads.

### The corpus settles the unusual cases

**Decision:** this document states the contract a caller depends on. In the five areas that [What the corpus settles](#what-the-corpus-settles) names, it states the main rule and leaves the unusual situations to the recorded cases of I-3024 to I-3026. The maintainer decided it in I-3070 for the first four, and checkpoint decision a1fac874 on I-3012 applies that answer to the fifth, what a start, a preset and a first run count.

**Reason:** in those areas what the VM does at the edges is the product of several mechanisms at once, so prose that states all of it is as long as the code and wrong wherever the two differ. A recorded case is taken from the VM itself and cannot drift from it, and I-3011 already judges any VM by replaying the corpus.

**Alternative:** stating every unusual situation in prose. Leaving the unusual situations out with no reference named for them, which gives the Rust VM nothing to be held to there.

### A capture is a snapshot, and what the story raises is a diagnostic

**Decision:** on this surface a capture of the story is a snapshot, and an error or a warning the story raised is a diagnostic. The maintainer decided both in the coordinator's session of I-3011, in the words "Yes rename it." for snapshot and "Yes Diagnostic." for diagnostic, which checkpoint decision 812a9896 on I-3012 records.

**Reason:** image is the engine's word for a picture it shows, and a capture of the story is not one. Diagnostic is the word the compile side has for an error or a warning with a place in the source (`SparkProgram.diagnostics`), which is what the story raises. The current VM names its captures snapshots too, under its own names such as `ProgramSnapshot` and `programSnapshotDigest`, and the keys of a save keep their text. [Mapping](#mapping) names each of them beside the operation that replaces it, and the adapter of I-3013 carries one to the other.

**Alternative:** image for a capture, which gives image two meanings wherever the engine and the VM meet.

### Failures are values

**Decision:** an operation that declines returns `{ ok: false, failure }`, a lookup that finds nothing returns `null`, and only a re-entrant call throws.

**Reason:** a refused save, a snapshot with no place and an unknown flow are outcomes a caller handles, and a return type makes it handle them. A recorded corpus step holds what the step returned, so a failure has to be something a step can return. It is also the shape of the Rust API, where each fallible call returns a result with its own error type.

**Alternative:** throwing a typed error, as `SaveRefused` is thrown today, which the game catches without telling it from any other error (`Game.ts:3467-3469`).

### A constructed story stands at its beginning

**Decision:** construction, `reset` and `setProgram` leave the story at its beginning, `ready`, with no turn begun. `start` moves it, always with an empty call stack, and begins a turn.

**Reason:** the script reads how many turns have begun, so it can tell the two apart, and callers do both today. The game runs a constructed story from where it stands when it has no start address (`Game.ts:2644-2652`), and the planner and a preview from an address start it (`planRoute.ts:1481`, `Game.ts:4129-4144`). With the story left at its beginning, a caller says which it means by calling `start` or not.

**Alternative:** a constructed story `stopped` until `start` places it, with a flag on `start` for whether a turn begins, which makes every caller state what two of them care about.

### A limit pauses, and `end` stops

**Decision:** `stepLimit` and `depthLimit` leave the story `paused`, and the next run goes on. A caller that treats a spent budget as the end of the story calls `end`. A run pauses only between instructions of the story's own code, and `callbackSteps` ends a story whose library function never returns from the script.

**Reason:** stepping in the debugger and searching in turns both need to stop and go on. Whether a budget means a runaway story is the engine's judgement, with its own message and its own ending. A library function that has called a comparator cannot be left half run and picked up later: in the current VM the comparator runs inside the instruction that called `table.sort` (`ProgramStory.ts:1241-1310`), and a VM that could pause there would have to keep every library function's progress. So the place a run stops is the same in every VM, and a recorded run stops where a replayed one does. Today the game gives each instruction its whole remaining budget and ends the story when one overruns it (`Game.ts:3816-3854`), which is what `callbackSteps` keeps.

**Alternative:** a limit that ends the story, which would leave stepping without a way to run one instruction. A pause wherever the count is reached, which no VM whose library functions are ordinary functions can honour. A fixed limit of the VM's own on one call back as the guard, which a caller can neither raise for a callback that is long and finite nor rely on where the script can catch the error it raises.

### A long operation is noticed through the host

**Decision:** the VM calls `Host.progress` once in every 1,024 instructions, in every operation that runs the script, with the address it is at. `call`, `callTracked` and the declarations take no limit.

**Reason:** a function of the host belongs to one VM, so a worker running several stories hears each from its own host, with no listener shared by the worker that has to find its story by object identity or be switched off around a compile. A binding that runs for a second and returns still completes, which a step limit on a call could not allow, since a call cannot be picked up where it stopped. What to do about one that never returns is decided outside the VM, by whoever owns the thread it runs on: the web player's watchdog declares a hang after three seconds of busy notices (`WorkerWatchdog.ts:7-29`), and the worker's count of busy time starts again whenever a route replay has passed another step of its route (`watchExecution.ts`), so a long replay that moves is not taken for a loop.

**Alternative:** limits on calls and on the declarations, with the caller reading its clock between slices, which cannot tell a long call from a runaway one and ends both.

### A tracked call passes tables and functions by id

**Decision:** `callTracked` takes `Argument`s and returns `ValueRef`s, in both of which a table or a function is its id, and `entries` reads a table by id. `call` copies. An id is good while the story reaches what it names, from the operation that returned it until the script next runs, and for as long as the caller holds it with `holdRef`.

**Reason:** a `for` region of a layout keeps each item of the table it loops over, passes it to the bindings inside the loop and matches items across refreshes by which table each is (`refreshForRegion` in `ReactiveTreeReconciler.ts`). A copy would make every refresh rebuild every iteration, and a handler that changes its item would change a copy. The item can as well be a function, and the table can be one the binding has just built, which nothing in the story reaches. A VM that reclaims what the story no longer reaches needs to be told what a caller still keeps, which a JavaScript reference says today without being asked. A copy is still what a reader with no such need wants, and it is the form a recorded corpus step can hold, since an id means nothing in another VM.

**Alternative:** copies everywhere, with the loop redesigned to address items by path. A table reference inside `Value`, which a map with the same keys could not be told from. An id that keeps its table until the caller releases it, which leaks every table a caller forgets. An id kept until the next `run`, which spares a caller the hold before a second call and lets a layout that refreshes many times on one beat pile up every list its bindings built.

### A trapped call does not end the story

**Decision:** `callTracked` takes an option, `trapped`, with which an error the call raises is an answer and the story goes on from where it stands. It is off unless a caller asks for it.

**Reason:** a layout reads some bindings of elements that are not on the page. An element with `#clear={card.brief}` inside `if card then` loses its text at a line where the value is true, whether or not the element shows at that line, as one with a written `#clear` does. While `card` is nil the element is hidden and its expression raises, which the author has guarded against and which is no error of theirs. Without the option that read would end the story with nothing on screen to say why. A binding of an element that shows still ends the story, so the option belongs to the call and not to the VM.

**Alternative:** a snapshot before the call and a restore after a failure, which costs a capture for each such read, whether or not it raises, makes every table id stale at a restore, and undoes writes the caller has already seen in the changed set. Reading only what shows, which gives a hidden element with a live `#clear` another rule than one with a written mark. Compiling each such expression inside `pcall`, which puts the choice in the program, where the same expression is read both ways.

### The host's own fields are written apart from the story's

**Decision:** `setHostField` writes a field outside snapshots, write tracking and the frozen check, and nothing else writes a field by path.

**Reason:** the one such write today is the engine's own state under `game.loading` and `game.ending` (`GameScreens.ts`), which the builtins promise is kept out of checkpoints (`builtins.sd:122-137`). A restore must not bring back a loading bar, and a script that froze the table must not stop the engine reporting an ending. The story's writes have their own operations: `setGlobal`, `setEntry`, `applySaveValues`.

**Alternative:** one tracked field write for both, which puts the engine's state into every snapshot taken while a load runs.

### A watch is hit by an assignment

**Decision:** a watch is hit when an instruction of the story's own code assigned its variable, except when the variable holds the same table or function afterwards as before. An equal number, string or boolean assigned is a hit.

**Reason:** it is what the debugger does today wherever a VM can tell: the game notes each write and then compares what the variable holds with what it held, by the identity of the value (`Game.ts:624-630`, `Game.ts:1801-1816`), so `score = score + 0` stops and a callback that swaps a table out and back does not. A VM whose numbers are not objects cannot tell a number put back from an equal one assigned, so every assignment of one is a hit.

**Alternative:** comparing values, which stops stopping on an assignment that leaves an equal value, as the debugger does today. Reporting every assignment, which stops on a table swapped out and back inside one instruction, where the debugger does not today.

### Values a person edits are literals

**Decision:** save values, starting values, entry arguments and the values the debugger writes are `Literal`s. Everything else is a `Value`.

**Reason:** a `Value` map has string keys only, so it cannot say whether a key was the number 5 or the string `"5"`, and a save edited through it would come back changed. The engine already holds these values in this form.

**Alternative:** the editor's text, which puts a parser and a printer of literal syntax in every VM. A `Value` with exact keys, which is no longer the plain map the rest of the engine reads.

### Save values keep the editor's keys

**Decision:** the VM resolves `store:`, `visits:`, `place:`, `form:`, `local:` and `seed` keys itself, as I-3011 settles, and `savedKey` and `placeSavedKey` turn a `place:` key into a `form:` key and back, so no count id crosses.

**Reason:** which globals are stores, how a define instance is named and where a define keeps a stored field are the VM's knowledge, and a `form:` key is the VM's saved form.

**Alternative:** naming a value by a global's name, a count id and a frame, with the keys resolved outside. It keeps the format of a `place:` key out of the VM, and it sends the VM's store listing, define naming and count ids across the surface instead.

### Declaration diagnostics come back from the operation that ran the declarations

**Decision:** `createVm`, `sibling`, `reset`, `start` with a preset and `setProgram` each return the diagnostics the declarations raised, with the declaration and the global each belongs to.

**Reason:** the compiler runs the declarations to report an initializer's error at its line. Today it learns the place through a callback and the message from an exception thrown out of the constructor (`ChunkStore.ts:1212-1227`).

**Alternative:** a query for the last run's diagnostics, which leaves them to go stale.

### A printed line carries the warnings raised before it

**Decision:** `log` is given the warnings the operation has raised since its last `log`, and the result of the operation lists every warning, those included.

**Reason:** the host hears a printed line while the operation runs and a warning only from its result, so without them a console lists each warning after every line the same operation printed. Naming them in `log` keeps the order and still delivers a line at once, which is what an author needs when the story never returns.

**Alternative:** listing the printed lines in the result beside the diagnostics, which loses them all when the operation does not end.

### The by-reference program stays outside the interface

**Decision:** the surface takes the packed program and the packed update. Until I-3032 switches VMs the editor hands the adapter its program root by reference, as I-3011 decides, through a `ProgramVmBackend` whose functions the adapter offers beside this interface and that go when the adapter does.

**Reason:** a reference to a compile-side object is not plain data and cannot cross to the Rust VM.

**Alternative:** a program parameter of a type both a root and bytes satisfy, which puts a type parameter on every use of `Vm`.

### An instance names its define

**Decision:** `defineOf` names the define a table belongs to, and the engine lists an instance's store fields in the order the define that `defineOf` names gives them in `defines()`. Checkpoint decision 9a013628 on I-3017 adds the operation, following the fallback of maintainer request I-3189. It also takes a table's id, with which the engine tells that a live layout value is a picture a define declares (I-4767).

**Reason:** which define an instance was made from is the VM's knowledge. Worked out outside the VM, from the field names a VM accepts and the globals a declaration reads, it comes out wrong whenever two defines declare the same fields in different orders and the instance comes from a function call or a conditional.

**Alternative:** an operation that returns an instance's store fields in order, which puts the engine's schema for stored fields into every VM. Working the define out outside the VM, as above.

### A function value is shown by name

**Decision:** `functionName` names a function value as the author writes a reference to it, and the debugger shows a function value, and holds it in the evaluation context, by that name. Maintainer request I-3263 chose this for I-3018.

**Reason:** a function value crosses as an id, so without this read a paused author would see only that a variable holds a function, where `store where = -> start` showed `-> start` before the debugger moved onto the surface. A VM knows the names of its own functions, and which ones the compiler generated is in the program's names.

**Alternative:** showing every function value as `function`, which keeps the surface as it was and loses what the author wrote.

### A search hands the VM only the verdicts its snapshot has not taken

**Decision:** the planner takes a menu's site from the `choices` stop and keys the menu's verdicts by it, so the site a route records is the site the VM matches. A search node holds only the verdicts still to be taken after its snapshot: a node forked at a decision holds that decision's verdict, and a node resumed from a checkpoint holds none, since the game's resume point stands after every verdict its route took before it. Both planners, the faithful one and the fallback, hand the VM the node's verdicts with `setDecisions` after restoring its snapshot. A Luau condition never pauses a search: the compiler sets `JUMP_DECISION` on the jump of an `if` or `elseif` branch and of a loop's test (`ConditionalSingleBranch.ts`, and `emitTest` in `BinaryProgramWriter.ts`) and `JUMP_LUAU` on a Luau conditional's jump (`TernaryExpression.ts`), and no jump carries both.

**Reason:** a snapshot taken mid-route holds a story that has already taken the verdicts before it. Handing those verdicts again puts them back in the queue of their sites, so a site the route meets a second time takes the first visit's verdict and the search follows a branch it never chose. `routeFallbackOwnVerdicts.test.ts` meets one site twice with different verdicts and checks that each visit runs its own branch.

**Alternative:** handing every verdict of the route and skipping the ones taken by the cursors a snapshot held, which needs the script to be part of the story when it is not.

### A search goes on past finished lines

**Decision:** a run with `stopAtBeats: false` does not stop when a line finishes, and the route planner's search runs pass it. The game's playback keeps the default, and so does `runAhead`, which reads each beat to tell whether a player would see it. A search run executes at most 16,385 instructions, so the planner checks its step budget and its clock between runs at least that often, and a run's `executed` list stays that short, however large the budget.

**Reason:** a `beat` stop builds the line's runs and tags and a copy of each display table, and a search reads none of them. Stopping at every line, a search of the benchmark fixture's 6061-step route made 759 runs and took about twice the time it took before the planner ran on this surface; going on past lines, it makes 3 runs and takes the time it took before.

**Alternative:** building a beat only when the caller reads it. A display table cannot be copied late: `display(t)` can hand over a table the script goes on writing, and the next run clears the line's output, so a late copy would read other values.

### A search departs only conditions outside functions

**Decision:** functions are monolithic and deterministic to the route search. Both planners take a condition's own value when it stands inside a function body (`followsNaturally` in `planRoute.ts`), with no fork, no snapshot and no deferred alternative, and depart only conditions in scene, branch and choice-option code (`if`, `elseif` and loop tests, and the Luau expression and alternator decisions the next two decisions name). A function body is a function flow or a block the program flags `BLOCK_FUNCTION`, which covers a local function, an anonymous function and a function literal stored at the top level (`ProgramRoot.functionAt`). A condition with no value of its own, or one at a site a pinned option gates, still forks both ways. Each search run passes the game's call-depth limit (`callDepthLimit`, by default `CALL_DEPTH_LIMIT`, the limit the game's playback stops at), and a `depthLimit` stop ends that lineage as a dead end. A line that only forcing a condition inside a function would reach has no route, and the preview reports it unroutable.

**Reason:** no line a route can target lies inside a function, and a function reaches the scene only through values that scene conditions read, which the search can still depart. Departing a recursive function's base-case guard sent the function into recursion without end, and every level then forked a snapshot whose capture and digest grow with the call stack, so one click spent the whole search budget, about 25 to 29 s. `recursiveRouteSearch.test.ts` checks that such a line fails at once as exhausted, that a route through an 800-deep natural call chain is still found with no departure, and that a line needing a forced condition inside a function is unroutable. Across every addressable line of Raffles & Bunny no route was lost and no departure count changed.

**Alternative:** charging each fork its call depth against the step budget, which bounds the time but cuts a deep natural chain short, so its route came back with two departures in place of none. Making snapshot capture and digest share unchanged stack frames, which needs the runtime to track writes into frames below the top, reference parameters and upvalues included.

### A Luau expression in story scope is a decision

**Decision:** the test of each arm of a Luau `if ... then ... else` expression, and each `and` and `or`, is a decision site when it stands in scene, branch or choice-option code and is not part of an `if`, `elseif` or loop condition. The compiler marks such a site (`JUMP_LUAU | JUMP_DECISION` on the arm's `JumpIfFalse`, `KEEP_DECISION` on the `JumpIfKeep`), leaving a site inside a condition to that condition's own decision. The VM treats a marked site as a decision only outside a function body (`ProgramRoot.inFunction`), so inside a function it pauses for nothing, records nothing and takes no verdict, and the expression runs as Luau runs it. At a decision the condition's value is its Luau truthiness, and a verdict replaces it: a forced `if` arm takes or skips its value, and a forced `and` or `or` evaluates its right operand or keeps its left one. When a verdict keeps a left operand whose truthiness disagrees, the kept value is `false` for an `and` and `true` for an `or`.

**Reason:** a line gated only by the value such an expression picks, as a branch jumped to through a variable it chose, could not be routed, since the search took only the value the story computed and then retried from the top of the line's branch, losing what the scene did before the jump. Forcing an `if` statement was already allowed in story scope, and the expression is the same choice written as a value, so both are decisions. A site inside a condition adds no route the condition's own decision does not already give, and forking it as well would multiply the forks of every compound condition, including the `and`/`or` the compiler writes for each numeric `for` loop's test. `routeForcesStoryTernaries.test.ts` checks that both planners route such a line from the scene's top with one departure, and that the same expression inside a function is not forced.

**Alternative:** marking every `and`, `or` and `if` expression, which made each pass of a story-scope numeric `for` loop stop at three decisions in place of one and cut the passes a search's budget runs. Deciding the function rule in the compiler, which would need the emitter to know every form a function body takes, where the program root already answers it for each sequence, as the planners' `followsNaturally` reads it.

### The arms of an alternator are decisions

**Decision:** a `queue`, `cycle`, `chain` or `shuffle` in scene, branch or choice-option code is a run of decisions, one for the test of each arm but the last (`JUMP_DECISION` on the arm's `JumpIfFalse`, `Sequence.ts`), as a `match` or a `plural` is one for each arm that has a value. The last arm of a `cycle`, a `chain` or a `shuffle` has no test, so a search that turns down every other arm takes it and none can skip them all. A `queue` tests every arm, and what follows its last test is the visit that shows nothing. An alternator that is part of an `if`, `elseif` or loop condition marks no test, and one in a function body is not departed, like every condition there. The alternator's `Visit` runs before its tests, so a forced arm leaves the count as the game would. Each arm's test holds where its alternator is written (the jump's `aux`, read by `alternatorSiteOf`), and `routeDecisions` reads the tests of one visit as one entry that names the arm.

**Reason:** a line in a later arm had no route from its scene's top, so its preview left out everything the scene set before the alternator, while the same line in a `match` had one. The entry has to say where the alternator is because the rows of a chunk's line table place an alternator inside a line only as the whole line, and two can stand on one line. The last arm has no test to put an entry at, so the arm is read from the tests before it. `routeForcesAlternatorArms.test.ts` checks both planners and the entries.

**Alternative:** a row of the line table for each alternator, which would move where a breakpoint or a preview may stop, since a stop reads the rows of its chunk. Keeping a test on the last arm, which lets a search skip a `cycle` that the game never skips and leaves the arm's number on the stack.

### Open points other slices settle

- How a string that is not UTF-8 crosses, and how a table key in a save tells the number 1 from the string `"1"`: I-3032.
- The layout of the packed program and of an update: I-3015, in `docs/engine/binary-program.md`.

## Mapping

Each table takes one list of the inventory in I-3011 in that list's order. A row's second cell says where the member goes in one of three ways. It names what serves the member, and the first name it gives is one the declarations hold. In any of the three, a qualified name such as `RunResult.executed` is one the declarations hold, member by member, unless it names a function of the script's own library. Or it begins "Program root", which means a lookup on the compile side's program root, taken by the caller from the compiled program and never from the VM. Or it begins "No counterpart:" and gives the reason.

### Story members used outside the VM

| Member | Goes to |
| --- | --- |
| `root` | Program root. |
| `state` | No counterpart: each member reached through it is listed under [Reached through `state`](#reached-through-state). |
| `variablesState` | No counterpart: each member reached through it is listed under [Reached through `variablesState`](#reached-through-variablesstate). |
| `canContinue` | `standing().status`, and the `stop` of each run. |
| `Continue` | `run`. |
| `ContinueAsync` | `run` with `steps`. |
| `asyncContinueComplete` | The `stop`: a `stepLimit`, `depthLimit`, `breakpoint`, `decision` or `left` stop leaves a line unfinished, and the status is then `paused`. |
| `CancelAsyncContinue` | No counterpart: nothing is in progress between two operations, and the operations that replace the story abandon a paused line. |
| `continueShowedSomething` | The `stop`: a `beat` with text or a display table, or `choices`. |
| `ResetState` | `reset`. |
| `stateIsPristine` | `Standing.untouched`, and `reseed` and `start` with a preset, which keep an untouched story's declared values. The current VM clears its flag on a write only when a global is assigned, so a field written into a table of an untouched story survives a preset start there. On the surface every write of the story's ends `untouched`, and the adapter holds that flag itself. |
| `stepCount` | `RunResult.steps`. |
| `stepLimit` | `RunOptions.steps` and `RunOptions.callbackSteps`, and the `stepLimit` stop in place of `StepLimitExceeded`. |
| `currentStyledText` | `Beat.parts`. The styled text wrote each tag and directive as codes in its text, and `Beat.parts` holds each as a part of its own. |
| `currentParts` | `Beat.parts`. |
| `currentDisplayInstructions` | `Beat.display`. |
| `currentChoices` | `choices` of a `choices` or `chose` stop. |
| `processEscapes` | `VmOptions.processEscapes`. |
| `collapseWhitespace` | `VmOptions.collapseWhitespace`. |
| `ChooseChoiceIndex` | `choose`. |
| `ChooseChoice` | `choose` with the choice's index, or a menu verdict. |
| `ChoosePathString` | `start` with a `flow` target. |
| `ChooseAddress` | `start` with an `address` target. |
| `currentAddress` | `Standing.at`. |
| `previousAddress` | `Standing.previous`. |
| `stackAddresses` | `stack`, and `RunOptions.within` for the planner's check that a search stays in its scene. |
| `flowName` | `Frame.scope` and `Frame.name` for a frame; elsewhere the program root's `labelOf`. |
| `debugFrames` | `frames`. |
| `HasFunction` | `hasFunction`. |
| `EvaluateFunction` | `call`, or `callTracked` where a table must cross by id. |
| `onError` | `diagnostics` of a run, a call, `loadSave` and each operation that runs the declarations. The UI module's own use of the hook to report an error of its own is the engine's to replace with a reporter of its own. |
| `onExecute` | `RunResult.executed`. |
| `executedLog` | `RunResult.executed`, and `RunOptions.breakpoints` for the scan the game makes of it. |
| `beatLog` | `RunResult.beatAddresses`. |
| `onMakeChoice` | The `chose` stop for a choice a verdict took, and `SaveLoaded.chose` for one a load took again. A caller knows a choice it made with `choose`. |
| `onEvaluateCondition` | `RunResult.conditions`, `CallRecord.conditions` for a call, and `Declared.conditions` for the declarations. |
| `simulator` | `setDecisions`, `extendDecisions`. |
| `pauseBeforeEvaluatingConditions` | `RunOptions.decisions`. |
| `pausedBeforeCondition` | `site` of a `decision` stop. |
| `pausedConditionValue` | `value` of a `decision` stop. |
| `keepBeatSnapshots` | `RunOptions.history`. |
| `history` | `history`. The VM keeps it across `setProgram`. |
| `snapshots` | No counterpart: the VM owns its snapshots and gives out their ids, and keeps them across `setProgram`. |
| `capture` | `capture`. |
| `captureBeat` | `captureBeat`. |
| `canRestore` | `canRestore`. |
| `restore` | `restore`. |
| `saveOfSnapshot` | `toSaveAt`. |
| `toSave` | `toSave`. |
| `loadSave` | `loadSave`. |
| `checkSave` | `checkSave`. |

### Further story members used outside the VM

| Member | Goes to |
| --- | --- |
| `ContinueMaximally` | `run`, repeated while the stop is a `beat`. |
| `ChooseStart` | `start` with the `beginning` target. |
| `resetSeed` | The `seed` of `reset`, or of a start preset. |
| `ending` | `ending` of an `ended` stop. Its three writes have no counterpart: the engine keeps the ending it shows. |
| `endedAt` | `address` of an `ended` stop. |
| `endsTunnelAtBase` | `RunOptions.tunnelAtBase`. |
| `tunnelEndedAt` | `tunnelReturn` and `address` of an `ended` stop. |
| `startsAwayFromStoryStart` | Program root: whether the flow is a branch, or a scene other than the program's beginning. |
| `loadProgramSnapshot` | `loadSnapshot`. |
| `loadSaveValues` | `loadSaveValues`, then `saveValues`. |
| `editedSave` | A `sibling` that calls `loadSave`, `applySaveValues` and `toSave`. |
| `declarationsCarried` | `declarations` of `setProgram`'s answer. |
| `declarationsFor` | No counterpart: `setProgram` decides inside the VM whether the declarations carry. |
| `callsMade` | `WriteSummary.calls`. |
| `currentErrors` | `diagnostics`. |
| `currentWarnings` | `diagnostics`. |
| constructor option `snapshots` | No counterpart: `setProgram` keeps the VM's snapshots. |
| constructor option `history` | No counterpart: `setProgram` keeps the beat history. |
| constructor option `saveHistory` | `VmOptions.saveHistory`. |
| constructor option `rewindBeats` | `VmOptions.rewindBeats`. |
| constructor option `declarations` | No counterpart: `setProgram` carries the declarations. |
| constructor option `reactiveDeps` | `trackChanges`. |

### Story members with no caller outside the VM

None is on the surface, as I-3011 settles.

| Member | Goes to |
| --- | --- |
| `ResetErrors` | No counterpart: diagnostics belong to the result of the operation that raised them. |
| `currentText` | The plain text of `Beat.parts` (`plainText`), for the tests and benches that read it. |
| `currentTags` | `Beat.tags`, for the tests and benches that read it. |
| `CallLuauFunction` | No counterpart: the standard library calls it inside the VM. |
| `CallLuauFunctionProtected` | No counterpart: the standard library calls it inside the VM. |
| `Error` | No counterpart: it raises an error inside the VM. |
| `ErrorFrom` | No counterpart: it raises an error inside the VM. |
| `Warning` | No counterpart: it raises a warning inside the VM. |
| `AddError` | No counterpart: it records a diagnostic inside the VM. |
| `CallStackTrace` | No counterpart: `debug.traceback` reads it inside the VM. |
| `CallFrameCount` | No counterpart: `debug.info` reads it inside the VM. |
| `CallFramePath` | No counterpart: `debug.info` reads it inside the VM. |
| `CallFrameName` | No counterpart: `debug.info` reads it inside the VM. |
| `FunctionLabel` | No counterpart: the VM uses it to word its own errors. |
| `errorMessageFormatter` | No counterpart: the VM uses it to word its own errors. |
| `errorCalledByBuiltin` | No counterpart: the VM uses it to word its own errors. |

### Reached through `state`

| Member | Goes to |
| --- | --- |
| `variablesState` | No counterpart: see the next table. |
| `callStack` | `threads`, `frames`, `variables`. |
| `ForceEnd` | `end`. |
| `callstackDepth` | `Standing.callDepth`, and `RunOptions.callDepth` for the limit. |
| `visitLog` | `WriteSummary.visits`. |
| `storySeed` | The `seed` of `reset` or `reseed` to set it, the `seed` value of `saveValues` to read it, and `WriteSummary.random` where it is compared to see whether the generator changed. |
| `previousRandom` | `WriteSummary.random` where it is compared to see whether the generator changed, and `draws` of a run and a call. |
| `visitsMade` | The length of `WriteSummary.visits`. |
| `cellsRead` | `LoadOptions.watched`. |
| `cellsWritten` | `watched` of `toSave`'s answer. |
| `beatSnapshot` | `Standing.status`: a save or a beat capture gives the beat's start while the story is `paused` or `choosing` in a beat whose start is kept. |
| `position` | `Standing.at`, and the program root's `sceneAt` for the scene. |
| `LoadJson` | No counterpart: `restore` puts a search's story back. |
| `toJson` | No counterpart: `capture` with `snapshotDigest` gives a search its state and its key. |
| `ResetErrors` | No counterpart: diagnostics belong to the result of the operation that raised them. |
| `generatedChoices` | `raised` of a `decision` stop. |

### Reached through `variablesState`

| Member | Goes to |
| --- | --- |
| `beginReactiveRead` | `callTracked`. |
| `endReactiveRead` | `reads` of `callTracked`'s answer. |
| `takeReactiveChanges` | `takeChanges`. |
| `restoreReactiveChanges` | `restoreChanges`. |
| `recordReactiveTableChange` | No counterpart: `setHostField` and `setEntry` record the tables they write. |
| `reactiveDepsEnabled` | `trackChanges`. |
| `TakeWrites` | `takeWriteSummary`. |
| `trackWrites` | `trackWrites`. Whether another caller holds the tracker is the engine's to know. |
| `writeWatch` | `setWatches`, `RunOptions.watches`, and `breaks` of the result. |
| `WriteBarrier` | No counterpart: every write of the story's that the surface offers passes it inside the VM, and `setHostField`, the host's own write, is the one that does not. |
| `GetVariableWithName` | `global`; `variables` in the debugger; `defines` for the defines context. |
| `GetGlobalVariableValue` | `global`, or `variables` for the globals. |
| `GlobalVariableExistsWithName` | `global`, which fails with `unknownGlobal`. |
| `SetGlobal` | `setGlobal`; `setVariable` in the debugger; a `store:` change in `applySaveValues` and a start preset. |
| `ValueAtVariablePointer` | No counterpart: `variables` shows a local bound by reference as the value it refers to. |
| `BindingOf` | `setWatches`: the VM finds the variable a watch follows. |
| `BindingThrough` | `setWatches`: the VM finds the variable a watch follows. |
| `globalEntries` | `variables` for the globals. |
| `callStack` | `threads`, `frames`, `variables`. |
| `_globalVariables` | `variables` for the globals; `defines` for the defines context. |

### Reached on the call stack

| Member | Goes to |
| --- | --- |
| `currentThread` | `ThreadInfo.current`. |
| `currentElementIndex` | The last frame of `frames` for the current thread. |
| `ThreadWithIndex` | `frames`. |
| `_threads` | `threads`. |
| `Thread.threadIndex` | `ThreadInfo.id`. |
| `Thread.callstack` | `frames`. |
| `Element.temporaryScopes` | `variables` with a `frame` scope; `setVariable`; `frames` of `saveValues`. |

### Lookups called on `story.root`

| Member | Goes to |
| --- | --- |
| `branchAt` | Program root. |
| `sceneAt` | Program root. |
| `sceneOf` | Program root, by way of `sceneAt` for an address the VM gave. |
| `position` | Program root. |
| `addressAt` | Program root. |
| `labelOf` | Program root. |
| `optionEntriesOn` | Program root. |
| `optionAt` | Program root. |
| `declarations` | Program root. |
| `locationOf` | Program root. |
| `durableAddress` | `savedInstruction`. |
| `placeDurableAddress` | `placeSavedInstruction`. |
| `placedAddresses` | `placedInstructions`. |
| `statementSave` | `savedStatement`. |
| `placesStatement` | `placeSavedStatement`. |
| `countOfFormKey` | `placeSavedKey`. |
| `countFormKey` | `savedKey`. |
| `globalsDeclaredBy` | Program root: it reads a declaration's code and no story. |
| `carryStoreListing` | No counterpart: the store targets, the keys `saveValues`, `applySaveValues` and a preset resolve, are the VM's own, kept across `setProgram` when the declarations carry. |

### VM classes imported outside the VM

| Class | Goes to |
| --- | --- |
| `NullValue` | `Value` and `Literal`, as `null`. |
| `ObjectValue` | A list or map in a `Value`; a `TableId` where the table itself is meant; `setHostField` and `setEntry` for writes. |
| `VariablePointerValue` | No counterpart: `variables` resolves a reference, and a watch that follows a captured variable is carried by `watched`. |
| `InkObject` | `Value`. |
| `PushPopType` | `Frame.kind`. |
| `StepLimitExceeded` | The `stepLimit` stop, and the error that ends a story whose library function passes `callbackSteps`. |
| `ErrorType` | `Diagnostic.severity`. |
| `CallStack` | `threads`, `frames`. |
| `VariableBinding` | No counterpart: the VM finds the variable a watch follows. |
| `WriteWatch` | `setWatches`. |
| `AbstractValue` | `Value`, or `ValueRef` from a tracked call. |
| `BoolValue` | `Value`, as a boolean. |
| `StringValue` | `Value`, as a string. |
| `IntValue` | `Value`, as a number. |
| `FloatValue` | `Value`, as a number. |
| `ObjectValue[]` received by `InterpreterModule.ts` | `Beat.display`. |
| fields of `ProgramSnapshot` read to size a checkpoint | `snapshotsSize`, `snapshotNeeds`. |

### What the VM asks of its environment

| Use | Goes to |
| --- | --- |
| `console.log` (`StdLib.ts:2589`) | `Host.log`. |
| `Date.now` (`StdLib.ts:4437`, `StdLib.ts:4493`) | `Host.unixTime`. |
| `performance.now` (`StdLib.ts:4427-4429`) | `Host.clock`. |
| local-time `Date` methods (`StdLib.ts:816-835`) | `Host.localOffset`. |
| the clock as the first seed (`ProgramStoryState.ts:396`) | `Host.unixTime`, when `reset` is given no seed. |
| the process-wide counter behind `tostring(table)` (`StdLib.ts:116-126`) | No counterpart: the counter is the VM's own, and reading it is counted in `ambientReads`. |
| the process-wide counter behind a table used as a key (`evaluation.ts:132-147`) | No counterpart: the counter is the VM's own. |
| `Math.random` as a fallback draw (`MethodDispatch.ts:511`) | No counterpart: every draw comes from the story's generator and is counted in `draws`. |

### Module-level state and functions

| Name | Goes to |
| --- | --- |
| `ambientReads` | `ambientReads` of a run and a call, and `counts` for everything the VM ran. |
| `storyDraws` | `draws` of a run and a call, and `counts` for everything the VM ran. |
| `executionWatch.listener` | `Host.progress`. |
| `programSnapshotDigest` | `snapshotDigest`. |
| `applyStartValues` | The preset of `start`. |
| `applySaveValueChanges` | `applySaveValues`. |
| `buildDefinesContext` | `defines`, merged by the engine. |

### Also in use, and not named in the inventory

| Name | Goes to |
| --- | --- |
| `readStoryValues`, `savedFrameValues` | `saveValues`. |
| `formKeyedValues`, `lineKeyedValues` | `savedKey` and `placeSavedKey`, applied to each key. |
| `startPlanOf`, `bindStartArguments`, `valueOfLiteral` | The preset and the `args` of `start`; `setVariable` and `setEntry` take the literal itself. |
| `startingValueListing` | The engine's rows, built from the program root and from `saveValues`, `defines` and `defineOf` of a sibling that has run nothing. |
| `startingValueTargets` | No counterpart: the VM's own record of which store, visit and place keys name a value it can read and write, the keys `saveValues` lists and `applySaveValues` and a preset resolve. An instance's fields are those of the define `defineOf` names for it. |
| `JsonSerialisation.defineSerializationInfo`, as the starting value listing read an instance's stored fields | `defineOf`, with that define's levels from `defines`. |
| `StartingValueSource.lineText` | No counterpart: the names an editor shows for a row come from the source, which the engine holds. |
| `onDeclarationIssue` | `diagnostics` of the operations that run the declarations. |
| `SaveRefused` | `SaveFailure`. |
| `ProgramChoice.sourcePath` | `Choice.address`. |
| `RaisedError` | `Diagnostic`. |
| `ProgramSnapshot.afterChoice.menu` | `canSaveAt`, `snapshotNeeds`. |
| `ProgramSnapshot.positional.position` | `Standing.restsAfter`, read after `restore`. |
| `ProgramSnapshots.pristineTable`, `pristineCell` | `snapshotsSize`. |
| `ObjectValue.isFrozen` | The `frozen` failure of `setEntry`. |
| `setBeatFlags` | No counterpart: only tests call it, and nothing else sets a beat's two rewind flags. A save keeps them, so a story that needs a flagged beat loads a save that holds one, and `history` reads them. |
| `Simulator.saveSnapshot`, `RouteSimulator.decisionsTaken` | `decisionCursors`. |
| `Simulator.willForceChoice`, `willForceCondition` | No counterpart: the VM takes a verdict that is waiting and stops where none is. |
| `state.SetCount`, `state.currentTurnIndex` | `applySaveValues` and the preset of `start`. |
