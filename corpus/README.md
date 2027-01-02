# The VM corpus

The corpus states what a story VM does as data. Each case is a story, a list of operations to perform on it, and what each operation returns. A VM is right when it replays every case and returns what the case expects.

The operations are those of the VM's surface, which `docs/engine/vm-surface.md` specifies. This document specifies the files: where a case is, what each file holds, how a runner performs a step and how it compares what the VM returned. A runner in any language can be written from this document, the surface's specification, `docs/engine/binary-program.md` for the packed programs, and the schemas under `schema/`.

## Layout

```
corpus/
  README.md
  schema/                      the JSON Schema of the marks, the steps, a record, an exemption, a line of unrecorded.jsonl and a line of vm-ties.jsonl, and value.schema.json, the values they share
  cases/<area>.jsonl           the cases of one area
  exemptions/<area>.jsonl      the cases of an area that the TypeScript VM does not pass
  unrecorded.jsonl             the tests of the covered folders that have no case, and why
  vm-ties.jsonl                the test files tied to the TypeScript VM, and what becomes of each
  build/                       packed programs, written by the pack step and not checked in
```

An area groups cases about one subject, and a case's name says what it shows. Both are lowercase words and numbers joined by hyphens. A case is named everywhere by `<area>/<name>`. `cases/` holds one plain file for each area, named by the area followed by `.jsonl`, and nothing else: a reader refuses a folder, a link or junction, or any other file there, and the harness refuses to write through a link.

Every area's file, every exemption list, `unrecorded.jsonl`, `vm-ties.jsonl` and every JSON file under `build/` is UTF-8 text with no byte order mark, whose lines are separated by line feeds alone, with no carriage return anywhere. Each area's file, each exemption list, `unrecorded.jsonl` and `vm-ties.jsonl` hold one JSON object on each line, have no blank line, and end their last line with a line feed. The `.bin` files under `build/` are bytes.

The format's own JSON files are the areas' files, the exemption lists, `unrecorded.jsonl`, `vm-ties.jsonl` and the positions files. In them, no object writes the same key twice, and every string and key holds well-formed text, with no lone UTF-16 surrogate written as an escape. A reader takes every number as the IEEE double nearest to its numeral, and checks a field that must be a whole number against that double, so a numeral too long for a double reads as its rounded value.

## A case

A case is a run of lines of its area's file. Its first line names it, and the lines after it, up to the next case's first line or the end of the file, hold the rest of it. Each line is one object, and its keys say which kind of line it is:

| Line | Keys | Holds | Schema |
| --- | --- | --- | --- |
| the case | `case`, `marks` | `case`, the case's name, and `marks`, its marks | `schema/case.schema.json`, for `marks` |
| a file | `file`, `text` | one file of the project: `file`, its path, and `text`, its text | |
| an edit's file | `edit`, `file`, `text` | one file of an edit to the project: `edit`, the edit's name, `file`, the path of the project file it replaces, and `text`, its new text | |
| a stored save | `save`, `text` | `save`, the save's name, and `text`, the text of a save written before the case, which a step loads by that name | |
| a step | `step`, `expected` | `step`, one step, and `expected`, its expected record | `schema/record.schema.json`, for `expected` |

A case's lines come in that order: the case's own line, then its files in the order of their paths, then its edits' files in the order of their edits' names and then of their paths, then its stored saves in the order of their names, then its steps in the order they are performed. Names and paths are ordered in UTF-16 code units, and none appears twice. The case's own line begins with the characters `{"case":`, which no other kind of line begins with, so a reader finds each case without reading the others. An area's file lists its cases in the order of their names, each once, and its first line is the first line of a case. The steps of a case, in their order, form a JSON array that `schema/steps.schema.json` checks.

The harness writes every line as `JSON.stringify` writes the object with its keys in the order the table gives, so a case written again from what was read is written as the same lines. A change to one case changes only its own lines, and a case added to an area adds only its own.

A case holds as many records as steps. Steps and records are numbered from 1: record 3 is the record on the line of the third step, and has that step's `op`.

The project holds `main.sd`, which is the script the story is compiled from, and any other file beside it or in a folder below. A file's path is its folder names and file name joined by `/`. Each part is portable: letters, digits, `.`, `_` and `-`, neither beginning nor ending with `.`, and not a name Windows keeps for a device (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`, in any letters, with or without an extension). So a path has no backslash and no colon, which a [position](#positions) uses to end the path. No path lies inside another file's path. No two paths of a case are the same when letter case is ignored, and every folder is spelled the same way in every path that passes through it (so `Assets/a.sd` and `assets/b.sd` cannot both be there), since a file system that ignores case would hold them as one. A project file is the story's own text, so only the text rules above apply to its text, even when its name ends in `.json`. An edit's name is a name as areas' are. Every edit is the edit of some `setProgram` step, and every file of an edit replaces a file the project holds. A stored save's name is a name as areas' are, and each stored save is loaded by some `loadSave` or `loadSaveValues` step. A stored save is input to the case, as a project file is, so only the text rules above apply to its text. Every position in a record names a file the project holds.

The schemas check the shape of the marks, the steps and each record. The rules of this document that relate a case's lines, files, steps and records to one another, and the rules on encoding and line ends, are no schema's to check. A reader checks them all and refuses a case that breaks any of them, as well as one the schemas refuse.

### Marks

The marks are one object.

| Field | Holds |
| --- | --- |
| `area` | the area the case is filed under, the same as its file's |
| `layer` | `"story"` for a case whose records were recorded from the TypeScript VM, or `"luau"` for a case whose records state what Luau does |
| `tolerance` | absent, or `"one-ulp"` for a case whose story numbers are compared with the tolerance [Comparing](#comparing) gives |
| `recordedFrom` | absent, or the test the case was recorded from: `file`, the test file's path in the repository, and `test`, the test's full name |

### The project and its program

A VM runs a case's packed program, which the pack step compiles from the project. `build/<area>/<name>/program.bin` is that program, in the form `docs/engine/binary-program.md` specifies. A project file at `<path>` is compiled under the URI `inmemory:///<path>`.

The pack step is `node packages/sparkdown/scripts/packCorpus.mjs`, run from this repository's root. Given a repository's root as its one argument, it packs that repository's `corpus/` instead. It writes `build/` afresh, with these files for each case:

| File | Holds |
| --- | --- |
| `program.bin` | the packed program of the project |
| `program.positions.json` | the [position](#positions) of every address of that program |
| `update-<n>.bin` | for step `<n>`, a `setProgram` step, the packed update that turns the program before the step into the program after it |
| `update-<n>.positions.json` | the position of every address of the program after step `<n>` |
| `program-<n>.bin` | the packed program after step `<n>`, whole: what `update-<n>.bin` makes of the program before the step is this program |

`setProgram(update)` takes the packed update alone, and the VM decides from it whether the declarations carry, as `docs/engine/vm-surface.md` describes. The step's record holds the answer it must give, so a case whose edit changes a function a declaration calls expects `"rerun"`.

## Running a case

A runner performs the steps in order on one VM and compares each record.

1. For each step, call the operation the step names with the step's fields as its arguments, as [Steps](#steps) gives them.
2. Write what the operation returned as a record, as [Records](#records) gives it.
3. Compare that record with the expected record of the same number, as [Comparing](#comparing) gives it. Where they differ the case fails, and the runner names the case, the number of the step and the field.

An operation that declines does not fail a case. Its record says that it declined and why, and that record is compared like any other.

The VM is constructed with a host that gives the same answers on every machine: `unixTime()` returns 1779148800, midnight UTC on 19 May 2026, `clock()` returns 0, `localOffset(unixTime)` returns the step's `localOffset`, or 0 where it has none, `log` keeps each line for the step's record, and `toggleConsole` and `progress` do nothing. A VM that derives an unseeded story's seed from `unixTime` as the TypeScript VM does (`VmContext.freshSeed`) starts such a story with seed 76.

A step that produces something only its own VM can read gives it a name in the field `as`, and a later step refers to it by that name. The text of a save is such a thing: the record of the step that wrote it leaves the text out, and the runner keeps the text under the name. No two `toSave` and `toSaveAt` steps of a case take the same name, even when the first declined.

A save is named by the `as` of the `toSave` or `toSaveAt` step that wrote it or by the name of a stored save. A `loadSave` or `loadSaveValues` step names a stored save, or the save of an earlier `toSave` or `toSaveAt` step whose record is a success. No `toSave` or `toSaveAt` step takes the name of a stored save.

A snapshot is named the same way, because its id belongs to one VM. The record of a `capture` or `captureBeat` step holds `snapshot`, the snapshot's name: the name an earlier record gave the snapshot the VM returned, or else the step's `as`. A `history` step names each snapshot its record lists that no earlier record named `<as>-<n>`, where `<n>` is the beat's place in the list counted from 1. A later step names a snapshot by a name an earlier record gave it, so two names never stand for one snapshot. No two `capture`, `captureBeat` and `history` steps of a case take the same `as`, and no name a record gives is a name an earlier record gave another snapshot.

A `form:` key is the VM's saved form of a count, so a case names it too: a `savedKey` step keeps the key the VM returned under its `as`, its record says whether there was one, and a later change or `placeSavedKey` step names the key by that name, which an earlier `savedKey` step whose record is `"found": true` gave. A change names a key either as `key`, the key's text, or as `form`, such a name. No two `savedKey` steps of a case take the same `as`, even when the first found no key.

Tables and functions are named the same way, because their ids belong to one VM. A `variables` or `callTracked` step names, under its `as`, each table and function its record holds that no earlier record named: the first such is `<as>-1`, the next `<as>-2`, and so on, in the order the record lists them. A table or function an earlier record named keeps that name. A record writes a table as `{ "kind": "table", "table": <name> }` and a function as `{ "kind": "function", "function": <name> }`, and a `callTracked` or `textTracked` step passes either back by the same form. No two `variables` and `callTracked` steps of a case take the same `as`. A set of tables (the `tables` of a write summary, of the `reads` of a tracked call or a tracked text, and of a changed set) lists the names earlier records gave, sorted, and counts the tables no record named in `otherTables`; a table that a tracked call reads and first names among its own `values` counts in its `otherTables`.

A digest belongs to one VM too, and a case compares digests only with each other. The record of a `snapshotDigest` step holds `digest`: `null` for a stale snapshot, the name an earlier record gave an equal digest, or else the step's `as`. So two records hold the same name exactly when the VM gave the two snapshots equal digests. No two `snapshotDigest` steps of a case take the same `as`.

A changed set is kept by the runner: a `takeChanges` step keeps the set the VM returned under its `as`, and a `restoreChanges` step hands that same set back, so tables no record named are restored as well. No two `takeChanges` steps of a case take the same `as`. A `takeChanges` step with a `table` names a table that nothing else can name, one the story no longer reaches: the set has to hold exactly one table that no earlier record named, which takes that name, and the step's record lists it under it. A later step passes or writes the table by the name.

A thread is named by its place in the list the latest `threads` step returned, counted from 0, because a thread's id belongs to one VM. A `frames` step and a frame scope name a thread so, and a case plays a `threads` step before either. A place past the end of that list names no thread.

### Addresses in steps

A step names an address as a position, which can be the position of several instructions. A breakpoint and the target of a start stand for the first of them: the lowest address that the positions file of the program gives that position. A verdict's `site` and `choice` stand for the address an earlier record of the case wrote as that position in a decision field, the latest one to do so: the `site` of a menu, a `decision` stop or a condition, a choice's `address`, an entry of a `decision` stop's `raised`, or the `site` of a decision cursor. A search learns its sites from what the VM returns, and a case does too, so a verdict names only a position some earlier record gave such an address. A `setProgram` step changes the addresses, so a verdict after one names only a position that a record after it gave. A menu site written `start` stands for `TOP_LEVEL_START`.

## Steps

A step is one object. `op` is the name of the operation as the surface's specification spells it, and the other fields are the operation's arguments by name. The first step of every case is `createVm`, and no later step is.

| `op` | Fields | The runner calls |
| --- | --- | --- |
| `createVm` | `options`, optional: any of `rewindBeats`, `saveHistory`, `processEscapes` and `collapseWhitespace`; and `localOffset`, optional, a whole number of seconds, which the host then gives for its local time | `createVm(program, host, options)` with the case's packed program and the host above |
| `setProgram` | `edit`, the name of an edit of the case | `setProgram(update)` with the packed update of this step |
| `sibling` | none | `sibling(host)` with the host above. The steps after it run on the VM it makes, which knows none of the names that earlier records gave a snapshot, a table, a function, a digest, a set of changes or a decision. A save and a `form:` key are text, so their names stay |
| `reset` | `seed`, optional, a whole number | `reset(seed)` |
| `reseed` | `seed`, a whole number | `reseed(seed)` |
| `start` | `target`: `{ "kind": "beginning" }`, `{ "kind": "flow", "name": ..., "args": [...] }` or `{ "kind": "address", "address": ..., "args": [...] }` with the address a position, `args` optional in both; and `preset`, optional: `seed`, a whole number, and `values`, a list of [changes](#save-values) | `start(target, preset)` |
| `run` | `options`, optional: any of `steps`, `callbackSteps`, `callDepth`, `history`, `tunnelAtBase`, `recordExecuted`, `recordBeatAddresses`, `breakpoints` (a list of positions), `watches`, `decisions` and `stopAtBeats` | `run(options)`, with each breakpoint's address |
| `choose` | `index` | `choose(index)` |
| `call` | `name`, and `args`, a list of [values](#values) | `call(name, args)` |
| `standing` | none | `standing()` |
| `stack` | none | `stack()` |
| `end` | none | `end()` |
| `global` | `name` | `global(name)` |
| `setGlobal` | `name`, and `value`, a [value](#values) | `setGlobal(name, value)` |
| `defineOf` | `path`, a global's name and then names of fields, or `table`, a table's name | `defineOf(path)`, or `defineOf(table)` with that table's id |
| `toSave` | `gameVersion`, and `as`, the name the save takes | `toSave(gameVersion)` |
| `toSaveAt` | `snapshot`, a snapshot's name; `gameVersion`; `history`, `"beat"`, `"history"` or `"reached"`; and `as`, the name the save takes | `toSaveAt(snapshot, gameVersion, history)` |
| `canSaveAt` | `snapshot` | `canSaveAt(snapshot)` |
| `loadSave` | `save`, the name of a stored save or of a save an earlier `toSave` or `toSaveAt` step wrote; and `watched`, optional, `true` to hand back what the `toSave` step that wrote the save returned of the watches | `loadSave(save, options)` with that save's text, and with the `watched` list of that `toSave` step, or an empty list for any other save, where the step sets `watched` |
| `capture` | `kind`, `"keyframe"` or `"delta"`, and `as`, the name the snapshot takes | `capture(kind)` |
| `captureBeat` | `kind` and `as`, as `capture` | `captureBeat(kind)` |
| `canRestore` | `snapshot` and `placement`, as `restore` | `canRestore(snapshot, placement)` |
| `restore` | `snapshot`, a snapshot's name, and `placement`, optional: `"translated"` or `"exact"` | `restore(snapshot, placement)` |
| `loadSnapshot` | `snapshot` | `loadSnapshot(snapshot)` |
| `releaseSnapshot` | `snapshot` | `releaseSnapshot(snapshot)` |
| `snapshotNeeds` | `snapshot` | `snapshotNeeds(snapshot)` |
| `snapshotsSize` | `snapshots`, a list of snapshots' names | `snapshotsSize(snapshots)` |
| `history` | `as`, the stem of the names the snapshots it lists take | `history()` |
| `saveValues` | none | `saveValues()` |
| `applySaveValues` | `changes`, a list of [changes](#save-values) | `applySaveValues(changes)` |
| `loadSaveValues` | `save`, as `loadSave` | `loadSaveValues(save)` with that save's text |
| `savedKey` | `key`, a `place:` key, and `as`, the name the `form:` key takes | `savedKey(key)` |
| `placeSavedKey` | `form`, the name of a `form:` key | `placeSavedKey(form)` with that key |
| `setWatches` | `watches`, a list of `scope` (a frame's scope label, or `null` for a global) and `name` | `setWatches(watches)` |
| `threads` | none | `threads()` |
| `frames` | `thread`, a thread's place | `frames(thread)` with that thread's id |
| `variables` | `scope`: `{ "kind": "globals" }` or `{ "kind": "frame", "thread": ..., "frame": ... }`, the thread by its place; and `as`, the stem of the names the tables and functions it lists take | `variables(scope)` |
| `setVariable` | `scope`, as `variables`; `name`; and `value`, a literal | `setVariable(scope, name, value)` |
| `setEntry` | `table`, a table's name; `key`, a number or a string, written as a [value](#values); and `value`, a literal | `setEntry(table, key, value)` |
| `setDecisions`, `extendDecisions` | `verdicts`, a list of `{ "kind": "condition", "site": ..., "value": ... }` and `{ "kind": "choice", "site": ..., "choice": ... }`, each address a position | `setDecisions(verdicts)` or `extendDecisions(verdicts)` with each verdict's addresses |
| `decisionCursors` | none | `decisionCursors()` |
| `snapshotDigest` | `snapshot`, a snapshot's name, and `as`, the name the digest takes | `snapshotDigest(snapshot)` |
| `trackWrites` | `tracking`, `"on"` or `"off"` | `trackWrites(tracking)` |
| `takeWriteSummary` | none | `takeWriteSummary()` |
| `trackChanges` | `tracking` | `trackChanges(tracking)` |
| `callTracked` | `name`; `args`, a list of `{ "kind": "value", "value": ... }` with a [value](#values), `{ "kind": "text", "text": [...] }` with a story-text value's parts, or a table or function by its name; optional `trapped`, `true` for a call whose error does not end the story; and `as`, as `variables` | `callTracked(name, args, options)` |
| `textTracked` | `value`, one argument as a `callTracked` step writes each of its `args` | `textTracked(value)` |
| `takeChanges` | `as`, the name the set takes; optional `table`, the name that the one table of the set which no earlier record named takes | `takeChanges()` |
| `restoreChanges` | `changes`, the name of a set an earlier `takeChanges` step took | `restoreChanges(changes)` with that set |

The `args` of a `start` step are literals, as the surface's `Literal`: nil, a boolean, a number, a string, or a table written `{ "entries": [...] }`, each entry `{ "value": ... }` or `{ "key": ..., "value": ... }` with a key that is not nil, and `"partial": true` beside the entries of a table the VM marked partial, one it left an entry out of because that entry has no literal form. Their numbers are written as [values](#values) write them.

The budgets of a `run` step's options are whole numbers, and the surface says what a negative one means. `steps` and `callbackSteps` count instructions of the packed program, so a case that sets either holds for the program the pack step writes from the current compiler, and a change to how the compiler lays out that program can move where the run stops.

### Save values

A change is `{ "key": ..., "value": ... }`, or `{ "form": ..., "value": ... }` for a `form:` key a `savedKey` step named, and its value is a literal, as a `start` argument is. The runner passes the VM each change with the key's text. The VM names a change it skipped by that text, and the runner writes the skipped value the way the change named its key: with `form` and the name for a change that named a `form:` key, and with `key` otherwise. The VM skips changes in the order they were given, so the runner pairs each skipped value with the first change after the one paired before it whose text is that key. For the pairing to be unambiguous, the changes of one step that resolve to the same text name it the same way: never once by `key` and once by `form`, or by two different form names.

### An edit

A `setProgram` step applies an edited source as a program update. The files of its edit are the new text of the project files at the same paths, and every other project file stays as it is.

The pack step makes the update the way an editor would. For each file of the edit, in the order of their paths, it replaces one stretch of the file's text: the text between the longest prefix the old and the new text share and the longest suffix they share after that prefix. It then compiles the project again and packs the update from the program before to the program after. Paths are ordered, and the prefix and suffix measured, in UTF-16 code units. A runner that has no compiler takes `update-<n>.bin`.

## Records

A record is one object. `op` repeats the step's `op`, and the other fields are what the operation returned, by the names the surface's specification gives them, with these changes:

- An operation that can decline returns a success or a failure. The record of a success has `"ok": true` beside what it produced. The record of a failure has `"ok": false` and `failure`, the failure as the operation returned it. An operation that cannot decline has no `ok`.
- An address is written as its [position](#positions).
- A value is written as [Values](#values) gives it.
- When the script printed during a `run`, `call`, `callTracked` or `textTracked` step, the record also holds `logged`, the lines the VM gave the host's `log`, in order: a list of [logged lines](#shared-shapes), never empty. What the declarations print while another step runs them is left out.
- What belongs to one VM or to one build of the compiler is left out, since two VMs that both play the story correctly differ in it. The table below says what each record leaves out.

A case's program and its updates are built from its own sources, so a VM accepts them. The records of `createVm` and `setProgram` are therefore always successes, and the format has no record of either declining.

| `op` | The record holds | Left out |
| --- | --- | --- |
| `createVm` | `"ok": true` and `diagnostics`, a list of [declaration diagnostics](#shared-shapes) | `vm` |
| `setProgram` | `"ok": true`, `declarations`, `"carried"` or `"rerun"`, and `diagnostics`, a list of declaration diagnostics | |
| `sibling` | `"ok": true` and `diagnostics`, a list of declaration diagnostics | `vm` |
| `reset` | `diagnostics`, a list of declaration diagnostics | |
| `reseed` | `ok` | |
| `start` | `ok`; for a start with a preset, on success `diagnostics`, a list of declaration diagnostics, and `skipped`, a list of skipped values | for a start with no preset, `diagnostics` and `skipped`, which are empty |
| `run` | `stop`, `standing`, `diagnostics`, `conditions`, `draws` and `ambientReads`; `breaks`, a list of breaks, when the step sets `breakpoints` or `"watches": "check"`; `executed`, a list of positions, and `instructionStarts`, with its two lists of indexes, `executed` and `diagnostics`, when it sets `"recordExecuted": true`; and `beatAddresses`, a list of positions, when it sets `"recordBeatAddresses": true` | `steps`, a count of instructions, which belongs to one build of the compiler; `breaks`, `executed`, `instructionStarts` and `beatAddresses` when the step does not ask for them, since they are empty then |
| `choose` | `ok` | |
| `call` | `ok`; on success `values`, a list of values, with `diagnostics`, `conditions`, `draws` and `ambientReads`; a `raised` failure holds those four as well | |
| `standing` | `status`, `untouched`, `at`, `previous`, `restsAfter` and `callDepth` | |
| `stack` | `stack`, a list of positions | |
| `global` | `ok`; on success `value` | |
| `setGlobal` | `ok` | |
| `defineOf` | `ok`; on success `type`, a name or `null`, and `name` | |
| `toSave` | `ok` | `save`, which the runner keeps under the step's name, and `watched` |
| `toSaveAt` | `ok` | `save`, which the runner keeps under the step's name |
| `canSaveAt` | `savable`, whether the VM answered that a save can be written | |
| `loadSave` | `ok`; on success `report`, with `beat`, `beats`, `exact`, `warnings` and `chosen`; `chose`, a menu with the `index` taken, or `null`; and `diagnostics` | `report.header`, which names the VM that wrote the save |
| `capture`, `captureBeat` | `snapshot`, the snapshot's name | the id |
| `canRestore` | `restorable`, whether the VM answered that it would restore the snapshot | |
| `restore` | `ok` | |
| `loadSnapshot` | `ok` | |
| `releaseSnapshot` | nothing beside `op` | |
| `snapshotNeeds` | `needs`, the names that earlier records gave the snapshots it needs, sorted, or `null` for a stale snapshot | the snapshots that no record named, since how many a VM puts between two is its own concern |
| `snapshotsSize` | `measured`, whether the VM gave an estimate, which it gives none of where one of the snapshots is stale | the estimate |
| `history` | `beats`, a list of beat records | |
| `saveValues` | `values`, a list of save values sorted by key, and `frames`, a list of saved frames | |
| `applySaveValues` | `skipped`, a list of skipped values | |
| `loadSaveValues` | `ok` | |
| `savedKey` | `found`, whether the VM returned a key | the key, which the runner keeps under the step's name |
| `placeSavedKey` | `key`, a `place:` key or `null` | |
| `end`, `setWatches`, `setDecisions`, `extendDecisions`, `trackWrites`, `trackChanges`, `restoreChanges` | nothing beside `op` | |
| `threads` | `threads`, a list with `current` for each thread | each thread's `id` |
| `frames` | `frames`, a list of frames, or `null` | |
| `variables` | `variables`, a list of variables, or `null` | |
| `setVariable`, `setEntry` | `ok` | |
| `decisionCursors` | `taken`; `conditions` and `choices`, each a list of site cursors sorted by `site` in UTF-16 code units and then by `taken` | |
| `snapshotDigest` | `digest`, a digest's name or `null` | the digest |
| `takeWriteSummary` | a set of reads; `captures`; `visits`, each counter as the save-value key that names it, `visits:<name>` for a scene, branch or label and the `place:` key for an option or an alternator; `calls`; and `random` | each counter's number, which belongs to one build of the compiler |
| `callTracked` | `ok`; on success `values`, a list of value references, and `reads`, a set of reads, with `diagnostics`, `conditions`, `draws` and `ambientReads`; a `raised` failure holds `reads` and those four as well | |
| `textTracked` | `ok`; on success `text`, a string, and `reads`, a set of reads, with `diagnostics`, `conditions`, `draws` and `ambientReads`; a `raised` failure holds `reads` and those four as well | |
| `takeChanges` | a set of reads | |

A save is compared by what it loads and never by its text: a case writes a save, loads it and goes on, and the records after the load are the comparison.

### Shared shapes

| Shape | Fields |
| --- | --- |
| beat | `parts` (a list of values, the beat's `StoryPart`s), `tags` (a list of strings) and `display` (a list of values, one for each display table) |
| choice | `index`, `address` (a position), `parts` and `tags` |
| menu | `site` (a position), `caption` (a beat or `null`) and `choices` (a list of choices) |
| standing | `status`, `untouched`, `at`, `previous` and `restsAfter` (each a position or `null`), and `callDepth` |
| diagnostic | `severity`, `message` and `address` (a position or `null`) |
| logged line | `text` and `address` (a position or `null`) |
| declaration diagnostic | a diagnostic, with `declaration` (a position) and `global` |
| condition | `site` (a position) and `value` |
| beat record | `snapshot` (a snapshot's name), `waited`, `rewindFloor`, `decisionsFixed` and `decisions` (a list of positions) |
| save value | `key` and `value` (a literal). The surface gives a save's values as a set, so a record lists them once each, sorted by key in UTF-16 code units, and a reader refuses a record listing them otherwise |
| saved frame | `flow` (a name or `null`), `address` (a position or `null`), `scopes` (a list of scopes, each a list of locals, each `name` and, where it has one, `value`, a literal), `scopeFlows` (a list of names) and `links` (a list of `name`, `frame` and `scope`) |
| skipped value | `key`, or `form` for a change that named a `form:` key, and `reason` |
| break | `{ "kind": "address", "address": <position> }` for a breakpoint, or `{ "kind": "write", "watch": <place in the watch list> }` |
| frame | `kind` (`"tunnel"`, `"function"` or `"call"`), `name`, `scope` and `address` (a position or `null`) |
| variable | `name` and `value`, a value reference |
| value reference | `{ "kind": "value", "value": <value> }`, `{ "kind": "text", "text": [<part>, ...] }` for a story-text value, its parts as [values](#values), or a table or function by its [name](#running-a-case) |
| site cursor | `site` (a position) and `taken` |
| set of reads | `globals` (names, sorted in UTF-16 code units), `tables` (names, sorted) and `otherTables` |

The `stop` of a `run` record has `kind` and the fields of that kind:

| `kind` | Fields |
| --- | --- |
| `beat` | `beat` |
| `choices` | `site`, `caption` and `choices`, the fields of a menu |
| `chose` | the fields of a menu, and `index`, the choice the verdict took |
| `ended` | `ending` (`"fin"`, `"out"`, `"error"` or `null`), `last` (a beat or `null`), `address` (a position or `null`) and `tunnelReturn` |
| `stepLimit`, `depthLimit`, `breakpoint` | none |
| `decision` | `site` (a position), `value` (a boolean or `null`) and `raised` (a list of positions) |

Every list in a record is in the order the operation returned it, and is compared in that order, apart from the lists of the sets the surface gives in no fixed order, which a record sorts as the tables above say: save values, decision cursors and the parts of a set of reads. A reader refuses a record listing any of them otherwise, or listing a save value, global or table twice.

## Positions

An address names an instruction of one compiled program, so its number changes whenever the compiler lays a program out differently. A record therefore writes an address as a position: the place in the source where the instruction's range begins, as the program's line rows give it.

A position is the text `<file>:<line>:<column>`. `<file>` is the path of the project file, which follows the path rule of [A case](#a-case), `<line>` and `<column>` are counted from 1, and the column counts UTF-16 code units. An instruction whose line row gives no range takes column 1 of its statement's line. An instruction of a file that a `run` line loads is placed in that file at its own line; one of the function the compiler wraps the file in, before or after the file's text, takes column 1 of the file's first or last line. The address `TOP_LEVEL_START` (-1), which a menu's `site` holds when the story has executed nothing since it was placed, is written `start`. Only a menu's `site` may hold `start`; every other position names a project file.

A runner turns each address the VM returns into its position before it compares. `program.positions.json` is one object: each key is an address in decimal, and each value is that address's position. Its keys are, for every chunk of the program, the address of each of its instructions (each even word offset below the length of its code) and the address at the length of its code, just past its last instruction. A frame that called out of a chunk's last instruction resumes at that address, so a saved frame other than the innermost can hold it; for a chunk with no code it is offset 0, which is where a story rests after a statement whose last instruction ends a beat. It has no key for `TOP_LEVEL_START`, which a runner writes `start` itself. After a `setProgram` step the addresses are those of the new program, which `update-<n>.positions.json` gives.

## Values

A value is nil, a boolean, a number, a string, a list or a map, as the surface's `Value`, and it is written as the JSON of the same shape with two additions:

- A number JSON cannot write is the object `{ "$number": <text> }`, where the text is `"nan"`, `"inf"`, `"-inf"` or `"-0"`, and the object has no other key. Negative zero is written only so: a bare `-0` in a case's JSON reads as negative zero in some readers and as zero in others, so a reader refuses it.
- A map key that begins with `$` is written with one more `$` before it, and read with that one taken off, so no map is mistaken for such a number. A map key written with a single leading `$` is refused.

## Comparing

Two records match when they hold the same fields and every field's value matches. A field is present only as a record's own key. Maps match by their keys, in any order. Lists match entry by entry, in order. Strings, booleans and `null` match themselves. A number, written bare or as a `$number` object, matches the same number only: negative zero does not match zero, and `nan` matches `nan`. A number never matches a value of another kind.

Where two records differ, the runner names the first difference, which the comparison finds by walking the two records together, depth first. At a map it visits every key either side holds, in the order of the keys' names in UTF-16 code units, so a key only the VM's record holds can be the first difference. At a list it visits the indexes of the longer list in order, so a missing entry is named at its index. The order the file writes its keys in changes nothing. A `$number` object is one value, so a difference that involves one is named at the field that holds it. A field is named by its path from the record, built from the keys as the file writes them, so a value map's key `$x`, written `$$x`, is named `$$x`. A key that is an ASCII identifier (an ASCII letter, `_` or `$`, then ASCII letters, digits, `_` or `$`) follows a `.`, or begins the path; any other key is written in brackets as a JSON string; and a list index is written in brackets. So `stop.choices[0].text` and `value["a.b"]` name two fields that no other path names. An exemption matches when the first difference is at its step and field, whatever differs after it.

A case marked `"tolerance": "one-ulp"` compares the story's own numbers more loosely, for results of functions such as `math.sin`, `math.exp` and `math.pow`, which two correct VMs can round differently in the last place. The story's own numbers are those in the fields named `parts`, `display`, `values` and `value`, and in everything inside them, and those in the `text` of a logged line. Every other field, a position, a count, an index or a diagnostic's message among them, is compared exactly.

- Two numbers match when they are equal or are neighbouring doubles, with no double between them. Zero matches negative zero. An infinity and `nan` match only themselves.
- Two strings match when they are equal apart from their numerals. A numeral is an optional minus sign, digits with an optional decimal point (or a decimal point and digits), and an optional exponent of `e` or `E`, an optional sign and digits. The strings must hold the same number of numerals with the same text between them, and each pair of numerals must be the same text, or must read as finite doubles that are neighbours, one apart in the order of doubles in which negative zero and zero are the same place. A numeral too large for a double, such as `1e999`, therefore matches only itself; `1` does not match `1.0` or `01`; and `-0` does not match `0`.

## Exemptions

Where the TypeScript VM differs from what a case expects, the case is on the exemption list of its area, `exemptions/<area>.jsonl`, whose file name before `.jsonl` is the name of an area. Each line is one object, which `schema/exemption.schema.json` checks, with no blank line and a line feed after the last:

| Field | Holds |
| --- | --- |
| `case` | the name of a case of the area |
| `step` | the number of the step at which the TypeScript VM first differs |
| `field` | the field of that step's record that differs first, as [Comparing](#comparing) finds and names it |
| `reason` | how the TypeScript VM differs |
| `ticket` | the ticket that tracks the difference, written `I-<number>` |

A case is listed at most once, and only a case the corpus holds is listed. Every other VM runs the cases on the list like any other. The TypeScript runner replays them as well and requires each to differ first at the step and field its line names: a case that now matches every record fails as a stale exemption, so the line comes off the list once the difference is fixed, and a case that first differs anywhere else fails too.

## Adding a case

A case is added by writing a test and recording it. The records are never typed.

1. Choose the area. It is named after the test file, so a case joins an area when its test joins that area's test file, and a new test file makes a new area. No list names the areas, so a new one needs no other edit.
2. Write the test in one of these folders of `packages/sparkdown/test/`, and pass the test's vitest context to the harness:

   | The case shows | Folder | Harness |
   | --- | --- | --- |
   | what a story plays | `runtime/` | `makeRuntimeStoryFromSource(source, context)` |
   | what an operation of the surface returns, such as a save, a snapshot, an edit or the debugger | `memory/` | `memoryStory(source, context)`, then `perform(step)` |
   | what a Luau snippet prints or raises | `luau-conformance/` | `runConformanceSource(source, context)` |

   Assert what the case is about in the test as well, so a reader of a failure sees it.
3. Record it. The harness writes only the tests that have no case, so the area's other cases stay as they are:

   ```sh
   SPARKDOWN_CORPUS_RECORD=1 node scripts/test-suite.mjs run packages/sparkdown test/luau-conformance/MathRounding.test.ts --wait 600
   ```

   In PowerShell, set `$env:SPARKDOWN_CORPUS_RECORD = "1"` before the command and remove it afterwards. The run prints why it did not record a test; the cases it wrote are new lines in the diff.
4. Read the new lines of `cases/<area>.jsonl`. A recording holds whatever the VM returned, so check that the records say what the story should do.
5. Check the [marks](#marks). The harness writes `area`, `layer` and `recordedFrom`.
   - The layer comes from the harness: `runConformanceSource` records the `"luau"` layer and the other two record `"story"`. A snippet that Luau's own compiler cannot read passes `"story"` as the third argument of `runConformanceSource`.
   - The tolerance is added by hand. When a record holds a result that two correct VMs can round differently, such as that of `math.sin`, write `"tolerance":"one-ulp"` after `"layer"` on the case's first line.
6. Add an [exemption](#exemptions) only where the TypeScript VM differs from Luau, and file the ticket for the difference first. Record with `SPARKDOWN_CORPUS_LUAU_TICKET=I-<number>` set beside `SPARKDOWN_CORPUS_RECORD`, and the harness writes the case with Luau's text and adds its line to `exemptions/<area>.jsonl`. The harness restates only a case whose whole script is a [plain Luau snippet](#cases-of-the-luau-layer). For any other script it writes what the TypeScript VM returned: run the script's Luau in the official VM, write that text over the recorded text at the step and field where the two differ, and add the line by hand. For a case that is already recorded, add the line by hand: the replay's failure names the step and the field that differ first, which are the line's `step` and `field`.
7. Replay it. Run the test file again without the recording variable. For a file of a [covered folder](#tests-with-no-case), that run also checks that each of its tests has its case or its line in `unrecorded.jsonl`. Then run the runner's checks and replay the area. With `SPARKDOWN_CORPUS_AREA` set to an area, a replay file replays that area in place of its shard:

   ```sh
   SPARKDOWN_CORPUS_AREA=math-rounding node scripts/test-suite.mjs run packages/sparkdown test/corpus/corpusRunner.test.ts test/corpus/corpusReplay01.test.ts --wait 600
   ```

8. Where the Rust VM passes the new case, add the case's name to `crates/spark-corpus/ratchet/<area>.txt`, as [The Rust runner](#the-rust-runner) describes. The Rust workflow fails on the pull request and names the case until it is there.

To change what a case expects, delete its lines and record it again.

## Recording a case

Expected records are recorded from tests and never typed. A test that drives its story through the recording harness (`packages/sparkdown/test/runtime/runtimeRecordingHarness.ts`) plays it through the surface. It passes the harness its own vitest test context, as in `makeRuntimeStoryFromFile(feature, name, context)`, `makeRuntimeStoryFromDirectory(feature, name, context)` and `makeRuntimeStoryFromSource(source, context)`. A program or compiler test does the same through the runtime harness's `makeRuntimeStoryFromSource` or through `recordedScript(source, context)` in `packages/sparkdown/test/program/programHarness.ts`, whose source is a string or a map from file URI to text. A test that runs once for each of a list of cases is written with `test.for`, whose callback takes the context after the case. In recording mode the harness writes the steps the test made and the records the surface returned:

```sh
SPARKDOWN_CORPUS_RECORD=1 node scripts/test-suite.mjs run packages/sparkdown test/runtime/Choices.test.ts
```

- The harness writes a file's cases after the last of its tests has finished. It credits each story to the test whose context made it, so a story that work left running by one test plays while another test runs is still that first test's. It writes the case of a test only when that test's final result is a pass and the test is not marked as expected to fail, retried, repeated or concurrent, a test inside a concurrent suite included, since every attempt of a retried or repeated test runs as the same test and vitest does not say which of two tests running at once a step ran under.
- Before it writes a case, the harness reads the case back from the files it is about to write and replays it, so a written case has replayed with the records it holds.
- A test that makes a story and never plays it writes no case.
- A story with a step that ran while the test that made it was not the test vitest was running, its hooks included, is not recorded. So a story another test plays after its own test has finished is not recorded.
- The area is the test file's name and the case's name is the test's title, both lowered and joined by hyphens. A name longer than 72 characters is cut and ends in a hash of the whole title. Where two tests of the file that both record a case would take the same name, each takes that name cut the same way, ending in a hash of the test's full name instead: its suites' titles and its own, joined by ` > `. The stories a test played are numbered in the order the test made them, counting only those it played: the second takes the name with `-2` after it, and so on.
- The harness only creates cases. It writes no case for a test the corpus already holds cases from, whatever names they took, and it refuses to write a case its area already holds; it reports either refusal. To record a test again, delete its cases, each from its first line to the line before the next case's, and run the recording again. The harness writes an area's file whole: it writes the new text beside the file and then moves it into the file's place, so a write that fails part way leaves the file as it was, beside a file that is not an area's, which a reader refuses until it is deleted.
- A test may also drive the surface step by step: `perform(step)` plays any step and returns its record, `edit(files)` applies an edit to the project as a `setProgram` step, and `store(name, save)` keeps a save's text as a stored save of the case for a later step to load. `packages/sparkdown/test/memory/memoryRecordingHarness.ts` makes such a story from a test's source.
- A test may bind a function of its script from outside, declared in the test's source as `external name(parameters)`. A case holds no such declaration: its source holds each one as a function that returns the constant the test's function returned, after an `if` with an `elseif` for each other list of arguments the test's function was given, each comparing the count and the values of the call's arguments. A zero is also compared by its sign, through the infinity one divided by it gives, because Luau's `==` holds `0` and `-0` equal; not-a-number is compared as a value unequal to itself. An external that is declared and never called gets an `if` no call can satisfy. The case's records hold the branch conditions those comparisons evaluate, so a script that skips, adds or reorders a call of the external, or gives it other arguments, no longer replays. The harness plays the case before it writes it, and records nothing when anything but those conditions differs from what the test's story recorded, or when the conditions did not take the branch of each call the test's function was given. A test whose external returns different values over the test, a binding made again included, or a table, is not recorded, and neither is a test whose external is given a table or a function, which no constant can be compared with, or is given or returns a string holding a lone UTF-16 surrogate, which a case's source cannot hold, or a code unit from 0x80 to 0xFF, which the TypeScript VM holds alike for a byte and the character of that code, so a case's source cannot say which one Luau compares. A string constant writes a delete character as the escape `\127`. A test that calls an external it never binds is not recorded either, because the case's function for it returns where the test's story raised.
- When one story a test played cannot be recorded, the test's other stories are not recorded either, so a test is recorded whole or not at all. The harness judges every story of a file, the check of a Luau-layer story against the official VM included, before it writes any case.
- A test whose VM returned a string with a lone UTF-16 surrogate (half of a character, which `string.sub` can cut) is not recorded, since no case can carry it.
- A test whose story read the clock or the time zone, or printed a table's identity, during any step, the creation of its VM included, is not recorded, unless its `createVm` step gives a `localOffset`: such a case is about what the host answers, and its records hold what the host above answers. The identity a `textTracked` step writes for a table is not counted as such a read, as `docs/engine/vm-surface.md` says, so a case holds it in the step's `text`. A test whose source holds a carriage return is not recorded either.
- The harness decides whether a test and its story can be recorded before the case takes its name, so a story that is not recorded never keeps another test from its name.

A case proves what the VM returned for the steps the test made. What the compiler reports for the source, its error and warning messages, stays with the test, which goes on checking it in its ordinary run.

## Tests with no case

The covered folders are of two kinds. In `packages/sparkdown/test/runtime/` and `packages/sparkdown/test/inkjs-utils/` every test has a case or a line in `unrecorded.jsonl`, and never both. In the story-test folders, `packages/sparkdown/test/program/`, `packages/sparkdown/test/compiler/`, `packages/sparkdown/test/luau-conformance/` (apart from its `typecheck/` folder, which is not covered), `packages/sparkdown/test/display-transport/` and the test files directly under `packages/sparkdown/test/`, a test that plays no story is a check of the compiler and needs neither; a test that plays one has a case or a line. A test that is skipped is not counted. After each test file of a covered folder finishes, in an ordinary run as in a recording, a hook that the package's vitest configuration loads checks the file, and fails it when:

- a test that passed played a story that cannot be recorded, or, in `runtime/` or `inkjs-utils/`, played no story through the recording harness, and has no line;
- a test that passed and records its stories has more or fewer cases recorded from it than the stories it played; the cases are counted by the test their `recordedFrom` names, whatever names they took, so a run of some of a file's tests, or one in which another test failed, judges each test the same way;
- a test that is recorded also has a line;
- a line names a test the file does not hold;
- a case recorded from the file names a test the file does not hold, or a test that passed and records no case now;
- a test file of a story-test folder plays stories outside the recording harness and `unrecorded.jsonl` lists neither the whole file nor any of its tests;
- a line lists the whole of a file beside lines for its tests, or a file whose tests record stories, or a file that plays nothing outside the recording harness, or a file in `runtime/` or `inkjs-utils/`.

A test file of a story-test folder plays stories outside the recording harness when it imports, as a value and not only as a type, a module of the VM (`src/vm/`, `src/ts-vm/`, `src/program/StatementWatch.ts` and the route planner of `src/route/`) or a test harness that makes stories of its own, such as `testStory` from `packages/sparkdown/test/engineUnderTest.ts`. An import counts whether it is a static import, a dynamic `import()` or a re-export. `packages/sparkdown/test/corpus/outsidePlays.ts` lists the modules and harnesses, and reads a file's imports with the TypeScript parser.

A test that failed is left to its own failure. A test expected to fail (`test.fails`) records no case: when it passes, each story it played is unrecordable and the test needs a line. In the story-test folders, such a test that plays no story needs none. `packages/sparkdown/test/corpus/corpusCoverageFiles.test.ts` checks the whole corpus at once: every line of `unrecorded.jsonl` names an existing test file of a covered folder, and every case's `recordedFrom` names an existing test file whose area is the case's. It also checks the stories under `packages/sparkdown/test/runtime/fixtures/`: each is the project of a case, or is named by a recorded test that plays it (a story with an `external` line, which a case writes as a function) or by a test `unrecorded.jsonl` lists. The two tests that walk the whole folder, `packedProgramRoundTrip.test.ts` and `programDiagnosticsParity.test.ts`, name no fixture, so they count for none. Through its shared recording the harness records every story made in a covered folder, of either layer, and loads the official Luau VM for its check of Luau-layer stories in every run that records one. Outside the covered folders, the shared recording records every story made in a recording run, as `packages/sparkdown/test/memory/memoryRecordingHarness.ts`'s stories are. The runtime tests' own harness records in every covered folder except in the packed-program runs of `packages/sparkdown/test/program/packedRuntimeFixtures.*.test.ts`, which play the runtime tests again and record nothing. When a test of a covered folder finishes, each story it made lets go of its VM and program and keeps only its steps and records, so a file holds one test's VMs at a time; a step asked of such a story afterwards fails.

Each line of `unrecorded.jsonl` is one object, which `schema/unrecorded.schema.json` checks, and no two lines name the same test or the same whole file:

| Field | Holds |
| --- | --- |
| `file` | the test file's path in the repository |
| `test` | the test's full name: its suites' titles and its own, joined by ` > `; a line without it lists every test of a test file of a story-test folder |
| `reason` | what keeps the test from a case: the VM internals it reads, what the format cannot carry, or that it checks the compiler |
| `fate` | what becomes of the test |

## Tests tied to the TypeScript VM

The tests build their VMs and games over one factory, `packages/sparkdown/test/vmUnderTest.ts`. `SPARKDOWN_VM_UNDER_TEST` names the VM it makes; `typescript`, the adapter over the TypeScript VM, is the default and the only one. A test of a story reads it through the surface, with the readers of `packages/sparkdown/test/vmReads.ts`, so it runs on whichever VM the factory makes.

`vm-ties.jsonl` lists every test file, a test's support included, that still reaches a module of `packages/sparkdown/src/ts-vm/`, by its own import or through a helper it uses, that binds a JavaScript function its script calls, or declares one as `external` in a script it gives the tests' own compiler, which only the TypeScript VM runs, or that has tests it runs only over the TypeScript VM, by `OVER_TYPESCRIPT_VM` of the factory. A test that expects what only the TypeScript VM gives, such as a difference from Luau, is one of those. Each line is one object, which `schema/vm-tie.schema.json` checks, and the lines are in the order of their files:

| Field | Holds |
| --- | --- |
| `file` | the file's path in the repository |
| `fate` | what becomes of the file when the TypeScript VM is deleted: `"deleted"`, when it goes with that VM; `"rewritten"`, when some or all of its tests stay and play through the surface; or `"compile-side"`, when it checks the compiler and stays, playing its programs through the surface |
| `reason` | what ties the file to that VM, and what takes the tie's place |

For a file of a covered folder, `unrecorded.jsonl` also gives the fate of each test that has no case.

`packages/sparkdown/test/vmTies.test.ts` reads every test file under `packages/` and fails when a tied file has no line, when a line names a file that is not tied, when a test outside `packages/sparkdown/test/` reads the story inside a game, and when anything but `packages/spark-engine/test/harness/gameUnderTest.ts` makes a game.

## Cases of the Luau layer

A case of the `"luau"` layer states what Luau does, so its records come from the official Luau compiler and VM and not from the TypeScript VM. That VM is built to WebAssembly from the pinned upstream Luau checkout, with the build and its pin described in `packages/sparkdown/test/luau-conformance/upstream/VENDORING.md`, and `packages/sparkdown/test/luau-conformance/officialLuauVm.ts` loads it after checking each built file against the hash its build recorded.

The area `luau-upstream` holds the upstream Luau conformance files vendored under `packages/sparkdown/test/luau-conformance/upstream/conformance/`. Each file is a case named after it, or a skip in `UPSTREAM_SKIPS` of `upstreamCorpus.ts` that names the Luau feature Sparkdown has no form of; a skipped file has no case. A case's `main.sd` declares `store result = conformance_result()`, and `conformance_result` returns what `pcall` of the file's text, as one function's body, returns after the status. Its steps are `createVm` and `global` of `result`, and it expects `"OK"`, the value each file returns when Luau runs it to its end. The file's text is the vendored file with the patches of `upstreamPatches.ts`, each of which rewrites syntax Sparkdown has no form of into syntax it reads the same way, comments out a part that needs a feature Sparkdown lacks, or changes a check of the file's name, line or call depth to what it is inside `main.sd`, with each floor division written `\` in place of Luau's `//` by `packages/sparkdown/test/luauSpelling.ts`, and with every byte that is not part of well-formed UTF-8 written as a `\xNN` escape. `UpstreamConformance.test.ts` checks that each case's files are exactly the ones the vendored file gives and that the official VM runs the text of each case, with its divisions in Luau's spelling again and a `return` of `conformance_result()` in place of the `store`, to its end and returns `"OK"`; in recording mode it writes the case of each file that has none. A file the TypeScript VM does not return `"OK"` for is on `exemptions/luau-upstream.jsonl`, first differing at step 2, field `value`.

A test records a story of the Luau layer by passing `"luau"` to `recordedStory` of `packages/sparkdown/test/corpus/recordedStory.ts`, in every run in a covered folder and in a recording run elsewhere; a test may pass its own `CaseRecorder` with an oracle instead. `runConformanceSource` of `packages/sparkdown/test/luau-conformance/conformanceTestHarness.ts` records each snippet it runs this way, and records a snippet whose test passes `"story"`, one that holds Sparkdown the official Luau compiler does not read, as a story-layer case. When that story is a plain Luau snippet, a single `main.sd` that wraps the snippet as `wrapConformanceSource` of `packages/sparkdown/test/luau-conformance/conformanceWrapper.ts` does, with no edits, it is checked against the official VM before its case is written. The snippet's printed lines, whether it ran to its end and the message of the error it raised, without the chunk name and line before it, are compared with what the TypeScript VM's records hold:

- Where they agree, the case is written as recorded.
- Where only the text differs, the case is written with Luau's text in place of the TypeScript VM's, and the case goes on its area's exemption list at the first step and field where the TypeScript VM now differs. The exemption's ticket is the one `SPARKDOWN_CORPUS_LUAU_TICKET` names, written `I-<number>`; without it, or when the exemption the case needs cannot be listed (a ticket not written `I-<number>`, or a line the list already holds for the case), the case is not recorded and nothing is written, and the report gives the difference. A printed line holding a line feed counts as the one line its print wrote. The other fields of the records stay as the TypeScript VM returned them, so a count that Luau's run would change, such as `draws` where Luau raises before it draws, is corrected by hand.
- Where the two differ in whether the snippet ran to its end, in how many lines it printed, or in whether it raised an error, no case can restate Luau's run from the TypeScript VM's records, and the case is not recorded.

A Luau-layer story that is not such a snippet is written as recorded, like a story of the `"story"` layer.

## Limits

What the TypeScript tools do not prove:

- The harness ties a step to the test vitest is running when the step runs. Work left running by an earlier test that plays a story while that story's own test runs counts as the story's test.
- The hook finds the stories a test of a story-test folder plays outside the recording harness by the file's imports, not per test. Once a file has a line for one of its tests, another test of that file that plays outside the harness has no line and is not detected.
- The link checks look at `cases/` and an area's file when a reader or the harness reaches them. A link another process puts in place of either during a read or a write is not detected.
- The harness writes an area's file by reading it, adding the case and writing it whole. Two processes recording cases of one area at once can each write the file without the other's case, so one recording run writes an area at a time.
- Numbers are read as doubles, so a reader cannot tell a whole-number field written with more digits than a double holds from the rounded value.
- The path rules aim at one file per path on Windows, macOS and Linux file systems. They do not cover every reserved name or length limit of every file system.
- The pack tests read the build folder with the TypeScript loader, the Rust runner reads each case's program and its positions from it, and the Rust reader's tests read each update and compare what it makes with the whole program beside it. The Rust runner gives its VM each update as the step says and reads the addresses of the steps after it by the positions the update left.

## The TypeScript runner

The replay files `packages/sparkdown/test/corpus/corpusReplay01.test.ts` to `corpusReplay16.test.ts` replay every case, an exempted one as [Exemptions](#exemptions) says. Each file replays the areas of one shard: `replayShards.ts` deals the areas, largest first, to the shard with the fewest cases so far, so a new area joins a shard without editing a list. A case is compiled from its project, its program packed and loaded back from its bytes, and its steps run on the VM that `SPARKDOWN_VM_UNDER_TEST` names, so every case also proves the packed form. `corpusRunner.test.ts` replays no case: it checks that every exemption names a case, that each shard has its file and that every area belongs to exactly one shard, and it tests the exemption failure modes. Run the checks and one shard locally; `run` takes at most eight files, and the Test Suite workflow replays every shard on the pushed head:

```sh
node scripts/test-suite.mjs run packages/sparkdown test/corpus/corpusRunner.test.ts test/corpus/corpusReplay01.test.ts
```

`packages/sparkdown/test/corpus/corpusBuild.test.ts` replays the same cases as a runner with no compiler would. It reads each case's steps and expected records from its area's file, and its programs, updates and positions from the files the pack step writes into a build folder and from nothing else. It checks that each positions file holds exactly the addresses of the program it belongs to. It also runs the pack step's command itself on a scratch repository, from a directory outside it, and replays a case from what it wrote.

## The Rust runner

`crates/spark-corpus` replays the cases on the Rust VM, from the areas' files and the build folder and from nothing else. `cargo test -p spark-corpus` plays every case, so the pack step runs before it. It reads a case as the TypeScript tools wrote it and checks none of what a reader refuses in a case's own text, such as a bare negative zero or a map key with a single leading `$`.

The Rust VM passes some of the cases and not yet the rest, and a list for each area says which: `crates/spark-corpus/ratchet/<area>.txt` names the cases of the area that the Rust VM passes, one name on each line, in order. The runner fails when a listed case fails, and when a case passes that no list names. A new case that the Rust VM already passes therefore joins its area's list in the pull request that records it. `docs/engine/rust-vm.md` describes the runner and the workflow that runs it.
