# The story VM's surface

One `Vm` over a program is the only way anything outside the story VM reaches it. This document specifies that surface: what each operation does, what it returns, each way it can fail and when it may be called. It is the design of record for I-3012, the first slice of I-3011.

The declarations are in `packages/sparkdown/src/vm`, one file per group of this document, and they import nothing from `src/program` or `src/runtime`. The adapter over `ProgramStory` (I-3013) implements them first, and the wasm layer of the Rust VM (I-3032) exports the same typings, so replacing one implementation with the other changes no caller. `packages/sparkdown/test/vm/vmSurface.test.ts` holds this document to the declarations: every operation of `Vm` has an entry here, and every entry names an operation that exists.

[Decisions](#decisions) records each point this document settles, with its reason and the alternative it was chosen over. [Mapping](#mapping) takes every member of the current VM that code outside it uses to an operation here, a lookup on the compile side's program root, or the reason it has no counterpart.

## Terms

- Program: a compiled story. On this surface it is the packed program of `docs/engine/binary-program.md`, and an update is the packed form of what one compile changed.
- Address: a `ProgramAddress`, the chunk id times 2^21 plus an offset in the chunk. It names one instruction. Where a line of source runs, and what line an address is on, are questions for the compile side's program root, not for the VM.
- Story: what a VM holds for its program: where it stands, its call stack, globals, tables, visit counts, random seed and the output of the line it is writing.
- Line and beat: a line is what the story writes up to a line end. A beat is what one finished line shows: its text, styled text, tags and display tables.
- Menu: the choices showing while the story waits for one to be taken.
- Decision site: a conditional jump or a choice that the compiler marked as a decision. Its address names it.
- Image: a capture of the story, whole (a keyframe) or as what changed since the image before it (a delta). An image id names one.
- Issue: an error or a warning the story raised. Failure: the reason the VM declined an operation.
- Host: the four functions a VM is given for everything it asks of its environment.

## Rules

1. Plain data goes in and comes out: nil, boolean, number, string, list and map. No VM object crosses, and a table is a copy unless the operation says it is named by its id.
2. Ids are numbers: addresses, image ids, table ids. A stale id is refused or answered with `null`. It never names something else, because an id is not given to a second image or table.
3. The VM calls nothing back except its host. What the caller learns about a run comes back in the run's result.
4. An error in the script is an issue in a result. It is never a thrown exception.

Every operation follows three conventions for its answer:

- An operation that can decline returns either a success whose `ok` is `true`, carrying whatever it produced, or `{ ok: false, failure }`, where `failure.kind` says why and the other fields of `failure` say what. A declined operation changes nothing unless its entry says otherwise.
- A lookup that can find nothing returns `null`.
- Nothing throws, with one exception: a host function that calls the VM that is calling it. A VM is not re-entrant, and that call throws.

Names follow one pattern. A reader is named for what it answers (`global`, `frames`, `history`), a writer begins with `set`, and a yes-or-no question begins with `can` or `has`.

Every operation is synchronous, so outside a host function no run or call is ever in progress, and any operation may be called. What the story is doing decides which operations decline, and `standing().status` says what it is doing:

| Status | The story | What runs next |
| --- | --- | --- |
| `stopped` | stands nowhere: it was never started, it ended, or `end` stopped it | `start`, a restore or a load |
| `ready` | stands between two lines | `run` |
| `paused` | stands inside a line, where a limit, a breakpoint, a decision or the edge of a search's scene stopped a run | `run`, which goes on with the line |
| `choosing` | shows a menu | `choose`, or a menu verdict |

`start`, `reset`, `restore`, `loadImage`, `loadSave`, `loadSaveValues`, `setProgram` and `end` may be called in any status. They abandon a paused line and a showing menu.

A VM holds more than its story. The table says what each operation that replaces the story does to the rest:

| | Beat history | Images | Table ids | Decision script | Watches | Write tracking | Changed set |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `reset` | emptied | kept | stale | kept | kept | off | emptied |
| `start` | kept | kept | kept | kept | kept | kept | kept |
| `start` with a preset | emptied | kept | stale | kept | kept | off | emptied |
| `restore` | cut back to the image's beat | kept | kept, for tables the image holds | kept | kept | kept | kept |
| `loadImage` | replaced by the image's beat | kept | kept, for tables the image holds | kept | kept | kept | kept |
| `loadSave` | replaced by the save's beats | kept | stale | kept | kept | kept | kept |
| `setProgram` | kept | kept | kept when the declarations carry, else stale | kept | kept | off | emptied |

The changed set and the write summary record what the story and the caller write. They are not told what a restore, a load or a reset changed, so a caller that shows values reads them again after one.

## Values

### Value

A `Value` is `null` for nil, a boolean, a number, a string, a list of values, or a map from string keys to values. A whole number and a decimal are one kind of number. A string is text, a JavaScript string here. How a VM whose strings are bytes carries a string that is not UTF-8 is the point I-3032 settles with its values, and it keeps `string` as the type here.

A value copied out of the VM follows these rules:

- Nil, a boolean, a number and a string copy as themselves.
- A table with at least one entry, whose keys are exactly the whole numbers from 1 to n, copies as a list of n values.
- Any other table, the empty table included, copies as a map. An entry is kept when its key is a string, a number or a boolean. A number or boolean key becomes the text `tostring` gives it. When two keys give the same text, the string key's entry is kept.
- A copy holds a table's own entries. Its metatable, and what `__index` would supply, are not copied.
- A table met again inside its own copy is not copied a second time. Nor is anything with no plain form: a function, or a reference to a scene or label. Such a value is `null` where it is an element of a list, is left out where it is an entry of a map, and is nil on its own.
- A table reached twice without containing itself is copied at each place.

A value copied in becomes: nil, a boolean, a number or a string as it is; for a list, a table with keys 1 to n; for a map, a table with its string keys. A `null` element of a list, and a `null` entry of a map, make no entry.

### ValueRef and Argument

A `ValueRef` is how a value crosses when a table must stay the table it is. It is one of `{ kind: "value", value }` for nil, a boolean, a number or a string; `{ kind: "table", table }` for a table, named by its `TableId`; and `{ kind: "function" }` for anything with no plain form.

A `TableId` names one table for as long as the story holds it. It goes stale when the story's tables are replaced (the table of ids above) or when nothing in the story reaches the table any more.

An `Argument` is a `ValueRef` whose `value` may be any `Value`: a list or map given that way is copied in as a new table, a `table` passes the table itself, and a `function` passes nil. Every `ValueRef` is an `Argument`, so what a tracked call returned can be handed to the next call unchanged.

### Literal

A `Literal` is a value a person reads and edits: a save's values, starting values, a value typed into the debugger. It is nil, a boolean, a number, a string, or a `LiteralTable`, whose `entries` are in order and each either `{ value }`, which takes the next whole-number key from 1, or `{ key, value }` with a key of any kind but nil. A table read out has `partial` set when it holds entries with no literal form, which are left out; a literal written in ignores `partial`.

Unlike a `Value`, a literal keeps a number key apart from a string key and keeps the order of its entries, so reading a table and writing it back changes nothing. It has the shape of `Literal` in `packages/sparkdown/src/program/startingValueLiterals.ts`, whose `parseLiteral` and `formatLiteral` turn it from and into the text an editor shows. That text is not the VM's concern.

## Program

Declared in `VmProgram.ts`.

#### `createVm(program, host, options?)`

Constructs a VM. It is the `CreateVm` function each implementation exports, not an operation of `Vm`. It reads and checks the packed program, links every library function the program names, and runs the declarations, which give the globals their first values.

- **Returns:** `vm`, and `issues`, what the declarations raised.
- **Fails:** `malformed`, when the bytes are not a packed program this VM reads; `unknownFunction`, when the program names a library function the VM does not have. Each carries a `message`.
- **Afterwards:** the story is `stopped`. `start` begins it.

`options`, each with its default:

| Option | Default | Sets |
| --- | --- | --- |
| `rewindBeats` | 128 | how many beats the beat history keeps |
| `saveHistory` | 16 | how many of the newest beats a save holds |
| `processEscapes` | `true` | whether a backslash escape in the story's text is replaced by the character it stands for |
| `collapseWhitespace` | `true` | whether runs of spaces and tabs in a line are collapsed |
| `declarationSteps` | no limit | the most instructions one run of the declarations may execute; when they are spent the run stops and an error issue says so |

A declaration issue is an `Issue` with two more fields: `declaration`, the address of the declaration that was running, and `global`, how many of that declaration's globals had been declared when the issue was raised. With them the compiler reports the issue at the initializer's own line.

#### `setProgram(update)`

Replaces the program with its next version. `update` is the packed update that turns the program the VM holds into the new one.

- **Does:** leaves the story as `reset` leaves it, with one difference. When the declarations carry, every global keeps the value it has and the declarations do not run. They carry when the update changes no declaration and no constant, the declarations last ran without an issue, and no constant's table has been written since.
- **Keeps:** the images and the beat history. A position in either that the new program no longer holds as it was is placed by its saved form when it is restored.
- **Returns:** `declarations`, `"carried"` or `"rerun"`, and `issues`, what the declarations raised when they ran again.
- **Fails:** `malformed` and `unknownFunction`, as `createVm`; `wrongBase`, when the update was not made from the program this VM holds.

#### `sibling(host, options?)`

Constructs another VM over the program this one holds, as `createVm` would from the same packed program, without reading the program again. The two share nothing else: an image id or a table id of one is stale in the other.

- **Returns:** `vm` and `issues`, as `createVm`. It cannot fail, because the program is already linked.

Editing a save uses a sibling: it loads the save, applies the changes and writes the save back, and the VM the game plays on is untouched.

## Running

Declared in `VmRunning.ts`.

#### `reset(seed?)`

Returns the story to what construction gives: the declarations run again, every visit count is zero and the story is `stopped`. `seed` is a whole number that seeds the story's random generator. Without it the VM takes a seed from `host.unixTime()`.

- **Returns:** `issues`, what the declarations raised.

#### `start(target, preset?)`

Places the story at a target with an empty call stack and leaves it `ready`. This is the one way to begin running, and no operation moves the story while keeping its call stack. Entering the target counts as a visit to it, as a jump there from the story would.

`target` is one of:

- `{ kind: "beginning" }`: the scene named `start`. A program that has none leaves the story `stopped`.
- `{ kind: "flow", name, args? }`: the scene, branch, label or function with that qualified name, entered with `args` as its arguments.
- `{ kind: "address", address, args? }`: the instruction at `address`. `args`, when given, are bound in order to the parameters of the innermost scene or branch the address stands in.

Without `preset`, the globals, counts and seed stay as they are. With one, the story is first reset as `reset(preset.seed)` does, then `preset.values` are applied as `applySaveValues` applies them, then the story is placed. A `seed` or `local:` key among those values is skipped.

- **Returns:** `issues`, what the declarations raised when a preset reset the story, and `skipped`, the preset values that were not applied.
- **Fails:** `unknownFlow`, `unknownAddress`.

#### `run(options?)`

Runs the story until it stops, and says why.

`options`, each with its default:

| Option | Default | Effect |
| --- | --- | --- |
| `steps` | no limit | the run stops with `stepLimit` once it has executed this many instructions |
| `callDepth` | no limit | the run stops with `depthLimit` once an instruction leaves the call stack deeper than this |
| `history` | `"record"` | `"record"` keeps the start of each beat, which `captureBeat` and `toSave` give while the story is inside it, and adds each beat the run ends to the beat history; `"skip"` does neither |
| `tunnelAtBase` | `"error"` | what a tunnel return does when no caller is left on the stack: `"error"` raises an error, `"end"` ends the story, as a story started in the middle of a tunnel's body needs |
| `recordExecuted` | `false` | fills `executed` |
| `recordBeatAddresses` | `false` | fills `beatAddresses` |
| `breakpoints` | none | the run stops once it has executed an instruction at one of these addresses |
| `watches` | `"ignore"` | `"check"` stops the run once an instruction has written a watched variable; see [Debug](#debug) |
| `decisions` | `"take"` | `"pause"` stops the run with `decision` before a decision site that has no condition verdict waiting; see [Search](#search) |
| `within` | none | the name of a scene; the run stops with `left` before an instruction that stands in another scene, while no frame and no waiting thread on the call stack stands in the named one and the flow the instruction is in is not a function |

A limit is a whole number of 1 or more. A run given a smaller one stops at once with that limit as its stop.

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
| `decision` | is `paused` before a decision site | `site`; `on`, `"jump"` or `"choice"`; `value`, what the site's condition holds now, or `null` for a choice with no condition; `raised`, the addresses of the choices raised so far in this beat, hidden default choices included |
| `left` | is `paused` before an instruction outside `within` | `scene`, the scene it stands in |

An `ended` stop carries `ending`: `"fin"` when the story reached an end statement, `"out"` when it ran out of story, `"error"` when it raised an error, and `null` when this VM did not see the story end, because it was never started, `end` stopped it, or it was restored or loaded already stopped. `last` is the beat written since the last line end, or `null`. `address` is the end statement for `"fin"`, the instruction executed last for `"out"`, and `null` otherwise. `tunnelReturn` is `true` when the story ended at a tunnel return under `tunnelAtBase: "end"`.

A `beat` is `text`, the line as plain text; `styledText`, the line with its style and tag codes; `tags`; and `display`, a copy of each table the line's `display` calls wrote, in order. A caller that shows beats passes over one with no text and no display table. A `Choice` is its `index` in the menu, `address` (the address of its `Choice` instruction, which is what identifies it), `text`, `styledText` and `tags`. A menu's `site` is the address of the instruction the story executed last before the menu showed, or `TOP_LEVEL_START` when it has executed none since it was placed. A menu verdict for the menu carries that site.

When the instruction that trips a limit or a breakpoint also ends a line, shows a menu or ends the story, the stop is that beat, menu or ending, and `breaks` still lists what was hit.

The rest of the result:

| Field | Holds |
| --- | --- |
| `standing` | where the story stands now, as `standing()` gives it |
| `steps` | how many instructions the run executed |
| `issues` | the errors and warnings the run raised, in order, each with its `message` and the `address` of the instruction that raised it, when one did. An error ends the story, so the stop is `ended` with `"error"` |
| `breaks` | the breakpoints and watches the last instruction hit: `{ kind: "address", address }` or `{ kind: "write", watch }`. Empty unless the run asked for them |
| `conditions` | each decision condition the run evaluated, in order: its `site` and the `value` it took, natural or forced. A choice's condition is listed whether or not it is marked a decision, a jump's only when it is |
| `executed` | every address the run executed, in order |
| `beatAddresses` | the addresses the run executed, each listed once its line is settled. An instruction the story runs after a line end, while it finds out whether the next line joins it, is held back and listed with the beat that follows, in whichever run settles it |
| `draws` | how many times the run drew from the story's random generator |
| `clockReads` | how many times the run read the host's time |

A run on a `stopped` story returns `ended` and executes nothing. A run on a `choosing` story returns the menu again, or `chose` when a menu verdict is now waiting at its site.

#### `choose(index)`

Takes the choice at `index` of the menu showing and leaves the story `ready`. The next run goes on in the choice's body. The beat record of the menu's beat gains the choice's address.

- **Fails:** `noMenu`, when the story is not `choosing`; `noSuchChoice`, with `choices`, how many the menu holds.

#### `end()`

Stops the story where it stands. The call stack and any menu are dropped and the status is `stopped`; globals, counts, images and the beat history stay. The engine calls it when it gives up on a story itself, for example after a step budget is spent, and keeps the ending it then shows.

#### `hasFunction(name)`

Whether `name` is the qualified name of a function or scene that `call` can run.

#### `call(name, args, limits?)`

Runs the function or scene `name` to its return, on top of whatever the story is doing, and returns what it returned. Each argument is copied in. Text and display tables the call writes are discarded, and the story's own line and position are as they were. `limits` are `steps` and `callDepth`, as for `run`.

- **Returns:** `values`, a copy of every value returned; `issues`, the warnings raised; `draws` and `clockReads`, as for a run.
- **Fails:** `unknownFunction`; `paused`, when the story is inside a line; `raised`, with `issues`, the warnings and last the error; `stepLimit`; `depthLimit`.
- **After `raised`, `stepLimit` or `depthLimit`:** the story is `stopped`, as after an error in a run, and what the call wrote stays written.

#### `standing()`

Where the story stands.

| Field | Holds |
| --- | --- |
| `status` | `stopped`, `ready`, `paused` or `choosing` |
| `at` | the instruction the next run executes first, or `null` when the story is `stopped` or `choosing` or stands at the end of a body |
| `previous` | the instruction executed last, or `null` when the story has executed none since it was last placed or stopped |
| `restsAfter` | when the story stands at the start of a statement that follows another in the same body, the address of that earlier statement; otherwise `null` |
| `callDepth` | how many frames are on the current thread's call stack |

#### `stack()`

The address at which each frame of each thread resumes, thread by thread and outermost frame first, followed by `standing().at` when there is one. The engine uses it to name the scenes a story is inside.

## Values operations

Declared in `VmValues.ts`.

#### `global(name)`

Reads a global.

- **Returns:** `value`, a copy.
- **Fails:** `unknownGlobal`.

#### `setGlobal(name, value)`

Assigns a global the value, copied in. The write is one the story could have made: images, the write summary and the changed set all see it.

- **Fails:** `unknownGlobal`, when the program declares no global of that name; `constant`.

#### `setField(path, value)`

Writes one field of a table reached from a global. `path` is the global's name followed by one or more field names; every name but the last is read as a table's own field, and the last names the field written. A `null` value removes the field. The write is seen as `setGlobal`'s is.

- **Fails:** `unknownGlobal`; `notTable`, with `depth`, how many names of the path led to a table before one did not; `frozen`.

#### `defines()`

Every define the program declares, as plain data. A define has `type`, the name of the type it is an instance of, or `null` for a type's own table; `name`; and `levels`, its own fields first and then the fields of each table it inherits from, nearest first. A level is a copy of that table's fields, leaving out the fields that hold another define. The engine merges the levels, because how they merge depends on the engine's schema.

#### `entries(table)`

The entries of a table, in the order a `for` loop over it visits them. Each is its `key`, a number or a string, and its `value` as a `ValueRef`. An entry with a key of another kind is left out. Nothing is tracked as read.

- **Returns:** the entries, or `null` for a stale id.

## Images and history

Declared in `VmImages.ts`.

#### `capture(kind)`

Captures the story as it stands, in any status, and returns the image's id. A `keyframe` holds the whole story. A `delta` holds what changed since the image captured before it, and needs that image.

#### `captureBeat(kind)`

Captures the beat the story is in. While the story is `paused` or `choosing` after a run that recorded history, that is the state the beat began in, so restoring it runs the beat again. Otherwise it is the story as it stands. When nothing has changed since the image it last returned, it returns that id again. An image captured right after `choose` remembers the menu's image and the choice taken. `keyframe` asks for the same state as a keyframe and returns a new id when the image held was a delta.

#### `canRestore(image, placement?)`

Whether `restore` with the same arguments would succeed now. `false` for a stale id.

#### `restore(image, placement?)`

Puts the story back as the image holds it, in the status it was captured in. Tables are restored in place, so a table id the image's story held still names its table. `placement` is `"translated"` by default: a position the program no longer holds as it was when captured is placed by its saved form. `"exact"` restores only when every position is still held as captured.

- **Fails:** `staleImage`; `unplaced`, with `flow`, the flow of the position that has no place, when the VM can name it.

#### `loadImage(image)`

Loads an image as the save of it would load, without writing the save: the story stands as the image holds it, and the beat history is replaced by the image's own beat.

- **Fails:** `staleImage`; `unloadable`, when the image was captured right after a choice, under another version of the program, or holds a position the program no longer holds.

#### `release(image)`

Tells the VM the caller no longer needs the image. The VM frees an image when no beat record and no later image needs it, and from then on its id is stale. Releasing a stale id does nothing.

#### `imageNeeds(image)`

The images this one cannot be restored or saved without: the keyframe and deltas it builds on, and the menu's image when it was captured right after a choice. A caller that drops images to save memory keeps the ones another still needs.

- **Returns:** their ids, or `null` for a stale id.

#### `imagesSize(images)`

An estimate, in bytes, of what the listed images hold together, counting once what several of them share. A stale id adds nothing. The figure is comparable only with other answers of the same VM.

#### `history()`

The beat history, oldest first: one record for each beat the story passed in a run that recorded history, the newest `rewindBeats` of them. A record is `image`, the beat's image; `waited`, whether the beat waited for the player; `rewindFloor` and `decisionsFixed`, the two rewind flags a save keeps; and `decisions`, the addresses of the choices taken at the beat.

## Saves

Declared in `VmSaves.ts`. A save is text. Saves are compared by what they load, not byte for byte.

#### `toSave(gameVersion)`

Writes a save of the story: the newest `saveHistory` beats, each with its positions in the saved form. While the story is `paused` or `choosing`, the save holds the beat it is in from that beat's start.

- **Returns:** `save`, and `watched`, for [watches that follow captured variables](#debug).
- **Fails:** `noBeatStart`, when the story is `paused` or `choosing` after a run that skipped history.

#### `toSaveAt(image, gameVersion, history)`

Writes a save of the beat an image holds and leaves the story as it stands. `history` is `"beat"` for that beat alone or `"history"` for the beat history up to it. For an image captured right after a choice, the save holds the menu's beat with the choice taken.

- **Returns:** `save`.
- **Fails:** `staleImage`; `unrestorable`, when the image cannot be restored in the program the VM holds.

#### `canSaveAt(image)`

Whether `toSaveAt` would succeed for the image now.

#### `parseSave(save)`

Reads a save's header and leaves the story alone.

- **Returns:** `header`: `format`, `engine`, `engineVersion` and `gameVersion`.
- **Fails:** `unreadable`, when the text is not a save this VM reads; `newerFormat`, with `format`. Each carries a `message` a player can be shown.

#### `checkSave(save)`

Whether `loadSave` would accept the save, without changing the story.

- **Fails:** as `loadSave`.

#### `loadSave(save, options?)`

Replaces the story with a beat of the save: the newest one whose every position the program can place exactly, or failing that the newest it can place at all. The beat history becomes the save's beats. When the save recorded a choice taken after its last beat, the VM raises the menu and takes the choice again.

- **Returns:** `report`: `header`; `beats`, how many beats the save holds, and `beat`, which of them was loaded; `exact`; `warnings`; and `chosen`, `"taken"` when a recorded choice was taken again, `"unplaced"` when its menu no longer offers it, and `null` when the save recorded none.
- **Fails:** `unreadable`; `newerFormat`; `unplaced`, with `flow`, when no beat of the save can be placed. Each carries a `message`.

## Save values and starting values

Declared in `VmSaveValues.ts`. These operations name a value by the key the editor uses for it:

| Key | Names | Takes |
| --- | --- | --- |
| `seed` | the story's random seed | a whole number |
| `store:<name>` | a declared global that is not a constant; a define instance is named `<Type>.<name>` | any literal |
| `store:<name>.<field>` | one field of the table that store holds | any literal; nil removes the field |
| `visits:<flow>` | how many times the scene, branch or label of that qualified name was visited | a whole number, 0 or more |
| `place:<index>:<line>:<uri>` | the visit count of a once-only option or an alternator: the one at position `index`, counted from 0 in column order, among those on line `line` of the script `uri` | a whole number, 0 or more |
| `form:<saved form>` | the same kind of count, named by its saved form, which survives edits to the script | a whole number, 0 or more |
| `local:<frame>:<name>` | the local `name` of frame `frame` of the current thread, the outermost being 0 | any literal |

#### `saveValues()`

Lists what the story holds.

- **Returns:** `values`: the `seed`; a `store:` value for every store that has a literal form, with one for each field of a table store and each stored field of a define instance; a `visits:` value for every scene, branch and label; and a `place:` value for every once-only option and alternator visited at least once. And `frames`, the frames of the current thread, outermost first. A frame is `flow`, the flow it stands in; `address`, where it stands or resumes; `scopes`, outermost first, each a list of locals with `name` and `value`, the value absent when the local holds something with no literal form; `scopeFlows`, the flow whose parameters each scope after the first holds; and `links`, each local that is bound by reference to a local of another frame, with that `frame` and `scope`.

After `loadSaveValues`, `frames` are the frames the save wrote, each with an `address` of `null`.

#### `applySaveValues(changes)`

Applies each change, a key with its new value. A `seed` restarts the generator's sequence from the new seed. A count raised from zero is marked as visited on the current turn. A local bound by reference writes through to the variable it refers to.

- **Returns:** `skipped`: each change that was not applied, with `reason` `"unknownKey"`, when the key names nothing in this story, or `"wrongType"`, when the value is not of the kind the key takes. The other changes are applied.

#### `loadSaveValues(save)`

Loads only what the newest beat of a save holds by value: globals, tables, counts and the seed. It places no position, so a save that `loadSave` refuses as `unplaced` can still be listed and edited. The story is `stopped`, and the save's frames are kept for `saveValues` and for `local:` changes until the story is next started, reset, restored or loaded.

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

#### `savedStatement(address)`

The saved form of the statement an address is in, with enough of its neighbourhood to find the statement after edits around it, as a save's positions are found.

#### `placeSavedStatement(saved)`

The address of that statement in the program the VM holds, or `null` when it cannot be placed.

## Debug

Declared in `VmDebug.ts`. A debugged run is an ordinary `run` that asks for `breakpoints`, `watches` or both, usually with `steps: 1` while stepping. Where a breakpoint goes is a question for the program root; the VM takes addresses.

A breakpoint and a watch are reported after the instruction has run: the run stops once it has executed an instruction at a breakpoint's address, or once an instruction has assigned a watched variable a value other than the one it held. For a table that means another table, since changing a table's fields assigns nothing to the variable.

#### `setWatches(watches)`

Replaces the watches. A watch is `name` with a `scope`: `null` for a global, or a frame's `scope` label for a local of that flow. A watch is named, in `breaks` and in `watched`, by its place in this list.

A watch follows one variable. The VM finds it when the watch is set and again at the start of every run that checks watches: the global, or the local of that name in the innermost scope of the innermost frame with that label, keeping the variable it already follows for as long as that variable is in scope.

A watch may follow a captured variable, one that outlived the frame that declared it, which no frame holds and only closures reach. `toSave` lists each such watch in `watched`, as `watch`, `savedAs` (the number the save gave the variable) and `lineage` (a number the VM gives the variable and passes on). Handing an entry back in `loadSave`'s `options.watched` makes the watch follow the loaded variable, provided the watch still follows a variable of that lineage when the save is loaded. Otherwise the entry is ignored and the watch is found afresh.

#### `threads()`

The story's threads, oldest first, each with its `id` and whether it is the `current` one.

#### `frames(thread)`

The frames of a thread, outermost first. A frame is `kind`, `"function"`, `"tunnel"` or `"call"` for a function run by `call`; `name`, the label to show; `scope`, the qualified label that `Watch.scope` matches; and `address`, where the frame stands: the instruction executed last for the innermost frame of the current thread, the call it waits on for an outer frame, and where it resumes for the innermost frame of another thread.

- **Returns:** the frames, or `null` when there is no such thread.

#### `variables(scope)`

The variables of `{ kind: "globals" }`, every global, or of `{ kind: "frame", thread, frame }`, the locals of one frame, where `frame` is its place in `frames(thread)`. Locals are listed innermost scope first and each name once. Names the compiler made are left out, and a local bound by reference shows the value it refers to. Each variable is its `name` and its `value` as a `ValueRef`; `entries` opens a table.

- **Returns:** the variables, or `null` when there is no such frame.

#### `setVariable(scope, name, value)`

Assigns a global, or the innermost local of that name in a frame.

- **Fails:** `noSuchFrame`; `unknownVariable`; `constant`; `boundElsewhere`, when the local is bound by reference to a variable declared in another frame, which is where to change it.

#### `setEntry(table, key, value)`

Writes one entry of a table. A nil value removes it. The write is seen as `setGlobal`'s is.

- **Fails:** `staleTable`; `frozen`.

## Search

Declared in `VmSearch.ts`. The route planner and the game's route replay force decisions by handing the VM a script of verdicts.

- Every verdict is keyed by the address of its decision site, and a site's verdicts are consumed in the order given.
- A condition verdict is `{ kind: "condition", site, value }`. When the story evaluates the condition at a site with a verdict waiting, the condition takes the verdict's value.
- A menu verdict is `{ kind: "choice", site, choice }`, where `site` is the menu's site and `choice` is the address of the choice to take. Whenever a menu is showing and a verdict is waiting at its site, the VM consumes the verdict and takes the choice with that address, the first in the menu's order when several share it, and the run stops with `chose`. When the menu shows no choice with that address, the verdict is consumed all the same and the menu waits.
- A run with `decisions: "pause"` stops before a decision site that has no condition verdict waiting, and takes every other decision without stopping.

The script is not part of the story. An image and a save do not hold it, and restoring does not move its cursors.

#### `setDecisions(verdicts)`

Replaces the script and sets every cursor to zero. An empty list clears it.

#### `extendDecisions(verdicts)`

Adds verdicts after the ones waiting. A caller that pauses at a decision, decides it and goes on adds the verdict it decided.

#### `decisionCursors()`

How far the script has been consumed since it was set: `taken`, how many verdicts in all; `conditions`, each site that has had a condition verdict consumed, with how many; and `choices`, the same for menu verdicts.

#### `imageDigest(image)`

A digest of the story an image holds. Two images of one VM with equal digests hold equal stories. A digest means nothing in another VM or another session and is not for storing.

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
| `visits` | the visit counters counted, in order, one entry for each visit. A number names one counter of the program, and names the same one in every version of the program of the same generation |
| `calls` | how many calls the story made, to script functions and to library functions other than operators and text builtins |

## Reactive

Declared in `VmReactive.ts`.

#### `trackChanges(tracking)`

`"on"` makes the VM record every global assigned and every table written in the changed set, and makes tracked calls record what they read. `"off"` stops both and empties the changed set.

#### `callTracked(name, args, limits?)`

Runs a function as `call` does, with two differences. Tables cross by id: an `Argument` may pass a table the story holds, and a table returned comes back as its id, not as a copy. And the result says what the call read.

- **Returns:** `values`, each a `ValueRef`; `reads`, the names of the globals and the ids of the tables the call read, empty while change tracking is off; `issues`, `draws` and `clockReads`, as `call`.
- **Fails:** as `call`; and `staleTable`, with the `table`, when an argument names a table the story no longer holds.

A caller that evaluates several bindings for one element makes one tracked call for each and joins their reads.

#### `takeChanges()`

Returns the changed set, the names of the globals assigned and the ids of the tables written since it was last taken, and empties it.

#### `restoreChanges(changes)`

Adds a set back, so that a caller who took the changed set for its own purpose leaves it for the caller who refreshes from it.

## Host

Declared in `Host.ts`. A VM is constructed with a host and reaches its environment through nothing else, so a story given a fixed host, a seed and the same operations gives the same results on any machine.

| Function | Gives |
| --- | --- |
| `log(level, text)` | a line the script logged. `level` is `"info"`, which is what the `log` builtin writes |
| `unixTime()` | seconds since the Unix epoch, for `os.time`, `os.date` and a seed that was not given |
| `clock()` | seconds on a clock that never goes back, for `os.clock` |
| `localOffset(unixTime)` | seconds east of UTC in effect at that time, for `os.date` in local time |

The VM calls the host only while one of its operations is running the script. A host function returns its answer and calls nothing on the VM.

## An example

A caller plays a story to its end like this.

```ts
const created = createVm(program, host, { saveHistory: 16 });
if (!created.ok) {
  throw new Error(created.failure.message);
}
const vm = created.vm;
vm.start({ kind: "beginning" });
for (;;) {
  const { stop, issues } = vm.run({ steps: 100_000 });
  issues.forEach((issue) => report(issue.severity, issue.message, issue.address));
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

**Decision:** `onExecute` and `executedLog` become `executed`; `beatLog` becomes `beatAddresses`; `onEvaluateCondition` becomes `conditions`, each with its site; `onError` becomes `issues`; and `onMakeChoice` becomes the `chose` stop, which carries the menu and the choice taken when a verdict took it, since a caller that calls `choose` already knows what it chose. The two address lists are filled only when the run asks for them. What stops a run, and what it records, is said in the options of that run and is not a mode set on the VM.

**Reason:** no hook reads the VM when it fires. The game's record what they are given (`Game.ts:1276-1288`), and during a search the planner replaces them with ones that record nothing (`planRoute.ts:773-775`) and saves and restores each mode it changes (`planRoute.ts:738-746`, `planRoute.ts:1091-1096`). The game sets the step limit, the two logs and the write watch before every continue and clears them after (`Game.ts:3807-3839`). Each of those is an argument of one run, so passing it with the run removes the saving and restoring and lets the planner and the game share a VM without one's settings reaching the other's runs.

**Alternative:** setters for breakpoints, the decision pause and the logs, as the hooks are fields today, which leaves the planner clearing and restoring the game's settings around a search. A result that always lists every executed address, which a shipped game pays for and never reads. A callback through the host for each instruction, which costs a crossing per instruction.

### How a restored ending reaches a resumed game

**Decision:** the engine keeps the ending it shows, and the surface has no ending setter. The VM reports an ending once, in the `ended` stop of the run that ends the story. An image and a save hold where the story stands, which for an ended story is nowhere, and no ending, so a story restored or loaded already stopped reports `ended` with an `ending` of `null`. The engine writes the ending beside the image id in its checkpoint body and beside the save in its save data, as `SaveData.ending` holds it today, and reads it from there after `restore` and `loadSave`. A caller that hands such a story to another, as the game hands one to the planner's look-ahead, passes the ending with it as data.

**Reason:** the ending the engine shows is not always one the VM produced. The engine ends a story itself when a step budget is spent or the call stack passes its depth limit (`Game.ts:3701-3710`, `Game.ts:2177-2190`), and it already stores the ending in its own save data: both writes after a load take the value from there and never from the VM's save (`Game.ts:3382`, `Game.ts:3494`). The VM keeps only what it can observe.

**Alternative:** an ending held in every image and save, which changes the save format for a value the engine already stores and still cannot hold an ending the engine declared. An ending setter, which makes the VM a place to keep a value it never reads.

### Failures are values

**Decision:** an operation that declines returns `{ ok: false, failure }`, a lookup that finds nothing returns `null`, and only a re-entrant call throws.

**Reason:** a refused save, an image with no place and an unknown flow are outcomes a caller handles, and a return type makes it handle them. A recorded corpus step holds what the step returned, so a failure has to be something a step can return. It is also the shape of the Rust API, where each fallible call returns a result with its own error type.

**Alternative:** throwing a typed error, as `SaveRefused` is thrown today, which the game catches without telling it from any other error (`Game.ts:3467-3469`).

### A story is started explicitly

**Decision:** construction, `reset` and `setProgram` leave the story `stopped`, and `start` places it.

**Reason:** it leaves one way to begin. A story that could also run from the state construction left would begin by a second path with its own bookkeeping.

**Alternative:** a constructed story standing at its beginning, ready to run.

### A limit pauses, and `end` stops

**Decision:** `stepLimit` and `depthLimit` leave the story `paused`, and the next run goes on. A caller that treats a spent budget as the end of the story calls `end`.

**Reason:** stepping in the debugger and searching in turns both need to stop and go on. Whether a budget means a runaway story is the engine's judgement, with its own message and its own ending.

**Alternative:** a limit that ends the story, which is what the game does with one today and would leave stepping without a way to run one instruction.

### Every operation that runs the script can be bounded

**Decision:** `run`, `call` and `callTracked` take a step limit and a call depth limit, and `declarationSteps` bounds the declarations. The VM calls nothing while it runs, so a caller that wants to notice a long stretch runs in slices and reads its own clock between them.

**Reason:** it replaces `executionWatch.listener`, which every story in a worker calls every 1,024 steps and which finds its story by object identity. A bounded slice gives the caller the same chance to act, and gives it to each caller for its own VM only.

**Alternative:** a progress function on the host, which is a call back from inside a run.

### A tracked call passes tables by id

**Decision:** `callTracked` takes `Argument`s and returns `ValueRef`s, in both of which a table is its id, and `entries` reads a table by id. `call` copies.

**Reason:** a `for` region of a layout keeps each item of the table it loops over, passes it to the bindings inside the loop and matches items across refreshes by which table each is (`UIModule.ts:5348-5370`). A copy would make every refresh rebuild every iteration, and a handler that changes its item would change a copy. A copy is still what a reader with no such need wants, and it is the form a recorded corpus step can hold, since an id means nothing in another VM.

**Alternative:** copies everywhere, with the loop redesigned to address items by path. A table reference inside `Value`, which a map with the same keys could not be told from.

### Values a person edits are literals

**Decision:** save values, starting values, entry arguments and the values the debugger writes are `Literal`s. Everything else is a `Value`.

**Reason:** a `Value` map has string keys only, so it cannot say whether a key was the number 5 or the string `"5"`, and a save edited through it would come back changed. The engine already holds these values in this form.

**Alternative:** the editor's text, which puts a parser and a printer of literal syntax in every VM. A `Value` with exact keys, which is no longer the plain map the rest of the engine reads.

### Save values keep the editor's keys

**Decision:** the VM resolves `store:`, `visits:`, `place:`, `form:`, `local:` and `seed` keys itself, as I-3011 settles, and `savedKey` and `placeSavedKey` turn a `place:` key into a `form:` key and back, so no count id crosses.

**Reason:** which globals are stores, how a define instance is named and where a define keeps a stored field are the VM's knowledge, and a `form:` key is the VM's saved form.

**Alternative:** naming a value by a global's name, a count id and a frame, with the keys resolved outside. It keeps the format of a `place:` key out of the VM, and it sends the VM's store listing, define naming and count ids across the surface instead.

### Declaration issues come back from the operation that ran the declarations

**Decision:** `createVm`, `sibling`, `reset`, `start` with a preset and `setProgram` each return the issues the declarations raised, with the declaration and the global each belongs to.

**Reason:** the compiler runs the declarations to report an initializer's error at its line. Today it learns the place through a callback and the message from an exception thrown out of the constructor (`ChunkStore.ts:1212-1227`).

**Alternative:** a query for the last run's issues, which leaves them to go stale.

### The by-reference program stays outside the interface

**Decision:** the surface takes the packed program and the packed update. Until I-3032 switches VMs the editor hands the adapter its program root by reference, as I-3011 decides, through functions the adapter offers beside this interface and that go when the adapter does.

**Reason:** a reference to a compile-side object is not plain data and cannot cross to the Rust VM.

**Alternative:** a program parameter of a type both a root and bytes satisfy, which puts a type parameter on every use of `Vm`.

### Open points other slices settle

- Whether a menu's site as the planner reads it always equals the one the VM uses, whether a Luau condition can carry the decision flag, and whether the fallback planner replays earlier verdicts after restoring an image taken mid-route: I-3020, recorded here.
- How a string that is not UTF-8 crosses, and how a table key in a save tells the number 1 from the string `"1"`: I-3032.
- The layout of the packed program and of an update: I-3015, in `docs/engine/binary-program.md`.

## Mapping

Each table takes one list of the inventory in I-3011 in that list's order. "Program root" means a lookup on the compile side's program root, which the caller takes from the compiled program and never from the VM.

### Members of `StoryEngine` used outside the VM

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
| `stateIsPristine` | No counterpart: a caller resets when it needs a fresh story, and how cheaply an untouched VM resets is the VM's concern. |
| `stepCount` | `RunResult.steps`. |
| `stepLimit` | `RunOptions.steps`, and the `stepLimit` stop in place of `StepLimitExceeded`. |
| `currentStyledText` | `Beat.styledText`. |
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
| `onError` | `issues` of a run, a call and each operation that runs the declarations. The UI module's own use of the hook to report an error of its own is the engine's to replace with a reporter of its own. |
| `onExecute` | `RunResult.executed`. |
| `executedLog` | `RunResult.executed`, and `RunOptions.breakpoints` for the scan the game makes of it. |
| `beatLog` | `RunResult.beatAddresses`. |
| `onMakeChoice` | The `chose` stop for a choice a verdict took. A caller knows a choice it made with `choose`. |
| `onEvaluateCondition` | `RunResult.conditions`. |
| `simulator` | `setDecisions`, `extendDecisions`. |
| `pauseBeforeEvaluatingConditions` | `RunOptions.decisions`. |
| `pausedBeforeCondition` | `site` of a `decision` stop. |
| `pausedConditionValue` | `value` of a `decision` stop. |
| `keepBeatImages` | `RunOptions.history`. |
| `history` | `history`. The VM keeps it across `setProgram`. |
| `images` | No counterpart: the VM owns its images and gives out their ids, and keeps them across `setProgram`. |
| `capture` | `capture`. |
| `captureBeat` | `captureBeat`. |
| `canRestore` | `canRestore`. |
| `restore` | `restore`. |
| `saveOfImage` | `toSaveAt`. |
| `toSave` | `toSave`. |
| `loadSave` | `loadSave`. |
| `checkSave` | `checkSave`. |

### Members used outside the VM that `StoryEngine` does not declare

| Member | Goes to |
| --- | --- |
| `ContinueMaximally` | `run`, repeated while the stop is a `beat`. |
| `ChooseStart` | `start` with the `beginning` target. |
| `resetSeed` | The `seed` of `reset`, or of a start preset. |
| `ending` | `ending` of an `ended` stop. Its three writes have no counterpart: the engine keeps the ending it shows. |
| `endedAt` | `address` of an `ended` stop. |
| `endsTunnelAtBase` | `RunOptions.tunnelAtBase`. |
| `tunnelEndedAt` | `tunnelReturn` and `address` of an `ended` stop. |
| `startsAwayFromStoryStart` | Program root: whether the flow is a branch, or a scene other than `start`. |
| `pausedJumpValue` | `on` and `value` of a `decision` stop: the value when `on` is `"jump"`. |
| `loadImage` | `loadImage`. |
| `loadSaveValues` | `loadSaveValues`, then `saveValues`. |
| `editedSave` | A `sibling` that calls `loadSave`, `applySaveValues` and `toSave`. |
| `declarationsCarried` | `declarations` of `setProgram`'s answer. |
| `declarationsFor` | No counterpart: `setProgram` decides inside the VM whether the declarations carry. |
| `callsMade` | `WriteSummary.calls`. |
| `currentErrors` | `issues`. |
| `currentWarnings` | `issues`. |
| constructor option `images` | No counterpart: `setProgram` keeps the VM's images. |
| constructor option `history` | No counterpart: `setProgram` keeps the beat history. |
| constructor option `saveHistory` | `VmOptions.saveHistory`. |
| constructor option `rewindBeats` | `VmOptions.rewindBeats`. |
| constructor option `declarations` | No counterpart: `setProgram` carries the declarations. |
| constructor option `reactiveDeps` | `trackChanges`. |

### Members of `StoryEngine` with no caller outside the VM

None is on the surface, as I-3011 settles.

| Member | Goes to |
| --- | --- |
| `ResetErrors` | No counterpart: issues belong to the result of the operation that raised them. |
| `currentText` | `Beat.text`, for the tests and benches that read it. |
| `currentTags` | `Beat.tags`, for the tests and benches that read it. |
| `CallLuauFunction` | No counterpart: the standard library calls it inside the VM. |
| `CallLuauFunctionProtected` | No counterpart: the standard library calls it inside the VM. |
| `Error` | No counterpart: it raises an error inside the VM. |
| `ErrorFrom` | No counterpart: it raises an error inside the VM. |
| `Warning` | No counterpart: it raises a warning inside the VM. |
| `AddError` | No counterpart: it records an issue inside the VM. |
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
| `storySeed` | The `seed` of `reset` to set it, the `seed` value of `saveValues` to read it, and `draws` where it is read to see whether the story drew. |
| `previousRandom` | `draws` of a run and a call. |
| `visitsMade` | The length of `WriteSummary.visits`. |
| `cellsRead` | `LoadOptions.watched`. |
| `cellsWritten` | `watched` of `toSave`'s answer. |
| `beatImage` | `Standing.status`: a save or a beat capture gives the beat's start while the story is `paused` or `choosing`. |
| `position` | `Standing.at`, and the program root's `sceneAt` for the scene. |
| `LoadJson` | No counterpart: no product code calls it, and images and saves restore a story. |
| `toJson` | No counterpart: no product code calls it, and images and saves capture a story. |
| `ResetErrors` | No counterpart: issues belong to the result of the operation that raised them. |
| `generatedChoices` | `raised` of a `decision` stop. |

### Reached through `variablesState`

| Member | Goes to |
| --- | --- |
| `beginReactiveRead` | `callTracked`. |
| `endReactiveRead` | `reads` of `callTracked`'s answer. |
| `takeReactiveChanges` | `takeChanges`. |
| `restoreReactiveChanges` | `restoreChanges`. |
| `recordReactiveTableChange` | No counterpart: `setField` and `setEntry` record the tables they write. |
| `reactiveDepsEnabled` | `trackChanges`. |
| `TakeWrites` | `takeWriteSummary`. |
| `trackWrites` | `trackWrites`. Whether another caller holds the tracker is the engine's to know. |
| `writeWatch` | `setWatches`, `RunOptions.watches`, and `breaks` of the result. |
| `WriteBarrier` | No counterpart: every write the surface offers passes it inside the VM. |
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
| `statementSave` | `savedStatement`. |
| `placesStatement` | `placeSavedStatement`. |
| `countOfFormKey` | `placeSavedKey`. |
| `countFormKey` | `savedKey`. |
| `globalsDeclaredBy` | Program root: it reads a declaration's code and no story. |
| `carryStoreListing` | No counterpart: the store listing is the VM's own, kept across `setProgram`. |

### VM classes imported outside the VM

| Class | Goes to |
| --- | --- |
| `NullValue` | `null` in a `Value` or a `Literal`. |
| `ObjectValue` | A list or map in a `Value`; a `TableId` where the table itself is meant; `setField` and `setEntry` for writes. |
| `VariablePointerValue` | No counterpart: `variables` resolves a reference, and a watch that follows a captured variable is carried by `watched`. |
| `InkObject` | `Value`. |
| `PushPopType` | `Frame.kind`. |
| `StepLimitExceeded` | The `stepLimit` stop, and the `stepLimit` failure of a call. |
| `ErrorType` | `Issue.severity`. |
| `CallStack` | `threads`, `frames`. |
| `VariableBinding` | No counterpart: the VM finds the variable a watch follows. |
| `WriteWatch` | `setWatches`. |
| `AbstractValue` | `Value`, or `ValueRef` from a tracked call. |
| `BoolValue` | A boolean. |
| `StringValue` | A string. |
| `IntValue` | A number. |
| `FloatValue` | A number. |
| `ObjectValue[]` received by `InterpreterModule.ts` | `Beat.display`. |
| fields of `ProgramImage` read by `imageParts.ts` | `imagesSize`, `imageNeeds`. |

### What the VM asks of its environment

| Use | Goes to |
| --- | --- |
| `console.log` | `Host.log`. |
| `Date.now` | `Host.unixTime`. |
| `performance.now` | `Host.clock`. |
| local-time `Date` methods | `Host.localOffset`. |
| the clock as the first seed | `Host.unixTime`, when `reset` is given no seed. |
| the process-wide counter behind `tostring(table)` and behind a table used as a key | No counterpart: the counter is the VM's own. |
| `Math.random` as a fallback draw | No counterpart: every draw comes from the story's generator and is counted in `draws`. |

### Module-level state and functions

| Name | Goes to |
| --- | --- |
| `ambientReads` | `clockReads` of a run and a call. |
| `storyDraws` | `draws` of a run and a call. |
| `executionWatch.listener` | No counterpart: a caller bounds its runs and calls with `steps` and reads its own clock between them. |
| `imageDigest` | `imageDigest`. |
| `startStoryAt` | `start` with a preset. |
| `applyStartValues` | The preset of `start`. |
| `applySaveValueChanges` | `applySaveValues`. |
| `buildDefinesContext` | `defines`, merged by the engine. |

### Also in use, and not named in the inventory

| Name | Goes to |
| --- | --- |
| `readStoryValues`, `savedFrameValues` | `saveValues`. |
| `formKeyedValues`, `lineKeyedValues` | `savedKey` and `placeSavedKey`, applied to each key. |
| `startPlanOf`, `bindStartArguments`, `valueOfLiteral` | The preset and the `args` of `start`; `setVariable` and `setEntry` take the literal itself. |
| `startingValueListing`, `startingValueTargets` | The engine's, built from the program root and from `saveValues` of a sibling that has run nothing. |
| `StartingValueSource.lineText` | No counterpart: the names an editor shows for a row come from the source, which the engine holds. |
| `onDeclarationIssue` | `issues` of the operations that run the declarations. |
| `SaveRefused` | `SaveFailure`. |
| `ProgramChoice.sourcePath` | `Choice.address`. |
| `RaisedError` | `Issue`. |
| `image.afterChoice.menu` | `canSaveAt`, `imageNeeds`. |
| `image.positional.position` | `Standing.restsAfter`, read after `restore`. |
| `ProgramImages.pristineTable`, `pristineCell` | `imagesSize`. |
| `ObjectValue.isFrozen` | The `frozen` failure of `setField` and `setEntry`. |
| `Simulator.saveSnapshot`, `RouteSimulator.decisionsTaken` | `decisionCursors`. |
| `Simulator.willForceChoice`, `willForceCondition` | No counterpart: the VM takes a verdict that is waiting and stops where none is. |
| `state.SetCount`, `state.currentTurnIndex` | `applySaveValues` and the preset of `start`. |
