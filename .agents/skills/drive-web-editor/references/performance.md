# Measure nonvisual changes

All commands run from the worktree root unless stated otherwise.

Before measuring or visually comparing assets, read [asset cache evidence](asset-cache.md). Browser HTTP cache and retained worker caches can mask the changed behavior.

For stalls, dropped frames and graphics work while a played line shows, read [frame pacing](pacing.md) and use its `pacing` command.

## 3. When the change has no visual signature

Some fixes cannot show up in a screenshot: a perf change, a memory leak, an internal data structure no pixel depends on. Two before/after PNGs that look identical prove nothing, and presenting them as the gate is worse than useless; they read as evidence while carrying none.

For those, the gate is a measured before/after, and it replaces the screenshot rather than sitting alongside a pair of identical images. Still boot the editor and confirm nothing visible broke; just do not dress that up as proof the fix worked.

What makes a timing here honest:

- One candidate per process. A shared process inflates whatever runs second by several times. Run the baseline and the patch as separate commands.
- Interleave and take medians. Run-to-run variance on this machine is large enough to invert a real 2× difference. Three alternating pairs is the minimum.
- When timing a scrub, run one throwaway scrub on a line you will not measure and wait a minute before measuring. The driver refuses a click that would land on the position the caret already holds and says so (`clicked: false` with a reason naming the unchanged selection) rather than clicking and reporting a success that moved nothing, so the throwaway must target a line other than the one you are about to measure. This only helps inside one page session, kept open across both scrubs on a script of your own: the CLI's `verify` reloads the page on every invocation, so a throwaway scrub run through one `verify` call warms nothing for a measurement taken by the next. The scrub path's helpers are reached through the exported `liveDeps` object — `liveDeps.clickLine(page, n)`, `liveDeps.documentLines`, `liveDeps.waitForPreviewSettle` — and are not named exports, so importing them by name fails before a browser launches. The minute is for the preview session itself: a scrub that lands while the first one after a reload is still mid-build races it and mounts a stacked or ahead-of-cursor preview instead of the one that scrub asked for (I-317), which would corrupt a timing run far more than it corrupts a screenshot.
- Carry a control: a second measurement the change should not affect. If the control moves as much as the candidate, the pair is noise; measure again.
- Size the fixture until the phase you changed is a visible share of the whole, and check that by timing the phase itself as well as the total. The first fixture reached for is usually too small: a 60-scene and a 400-scene script both put one session's change inside run-to-run noise, and only more content per scene made it readable. If the total moves no more than the control does, the fixture is too small; scale it up rather than concluding there is no effect, and scale what the phase actually processes (content per unit), not just the count of units.
- Report absolute numbers, not just ratios. "2×" hides whether that is 4ms → 8ms or 400ms → 800ms.
- Say where the number came from. If no benchmark in the repo covers the path (several do not; `scripts/bench/compiler-profile.mjs` drives `SparkdownCompiler`, whose annotate set excludes `formatting` and `semantics`), say the figure comes from a scratch harness and name what it drove.

Same shape for a memory or count regression: measure the quantity over a fixed number of operations, before and after, and report both numbers.

A screenshot can also be misleading rather than merely uninformative. Display text lays out with collapsing whitespace (the game text style is `white_space: pre-line`), so one space and several look the same on screen while the letter-by-letter typing pauses differently. For anything about whitespace or timing, assert on the string the engine actually consumes and treat the screenshot as a sanity check only. The engine's own test shows the working recipe (`packages/spark-engine/test/game/modules/interpreter/classes/InterpreterModule.test.ts`, `createModule` and `render`): build a bare game context carrying `context.system`, `context.character` and `context.config.interpreter.directives`, construct `new InterpreterModule(game)` and call `setup()`, then `module.parse(source, target).text?.[target] ?? []` is the array of text instructions; join their `.text` fields yourself for the string. `parse` is an instance method, so `InterpreterModule.parse(...)` on the class throws.

A performance cost the fix knowingly carries is a headline, not a footnote: put it at the top of the PR body.

## Preview latency at one line

Two committed measurements cover the Game Preview's response to a highlighted autocomplete suggestion and to an accepted edit (I-434). Every change to that pipeline reports before and after with both, taken in the same sitting, because machine load moves every figure by about a third.

Every speed PR reports two edits from each tool, before and after: the portrait swap (`--edit`) and an edit to a line of dialogue (`--dialogue`). Their costs differ: the swap changes a picture and the rows compiled for it, and the dialogue edit changes only a line's text, so a change that speeds one can leave the other where it was. `--dialogue --beside <line>:<word>` takes both in one sitting and reports them side by side, the highlighted suggestion included.

### In the browser: `measure`

```bash
node .agents/skills/drive-web-editor/driver.mjs up
node .agents/skills/drive-web-editor/driver.mjs measure --project <dir-or-zip> --line 3515 --word concerned
node .agents/skills/drive-web-editor/driver.mjs measure --fixture
node .agents/skills/drive-web-editor/driver.mjs measure --project <dir-or-zip> --line 3514 --structural
```

The command seeds the project into a browser profile created for this run and removed afterwards, so no `verify --sd` or `--project` against a session's profile can replace the project being measured. It puts the preview on the line, deletes `--word` so the completion list offers every candidate, opens the list with Ctrl+Space, and presses ArrowDown once per sample, waiting for each answer before the next key. The first `--warmup` samples (default 2) are discarded, `--samples` (default 10) are kept, and the word is typed back at the end. `--fixture` generates the fixture project described below and measures its target line, so the command runs with no private project present.

The report is JSON. Check `lineText` first: it is the measured line as the editor holds it, so a wrong line number is visible there. `restoredMatches` says the line was put back. Per sample:

- `ms`: keydown to the `preview/didChangeGameState` whose `completion.request` is the request that key produced and whose status is `showing`. That is the time from key press to the suggestion painted. A state that answers an earlier request never counts.
- `failure`: the sample's answer never arrived within `--timeout`, arrived as `unavailable`, or was painted at a line other than the measured one. Failed samples stay in the report and are counted in `summary.failures`, or in `summary.warmupFailures` for a warm-up sample; the command exits nonzero when any sample failed, warm-up included.
- `phases`: every measure the player frame recorded that started between the key and the answer, summed per name with the document URI removed. The ones to read are `player workspace previewCompile` (the worker round trip: compile and route) and `player workspace request player/displayPreview` (the worker's display of the suggestion, its messages' delivery and the page's managers handling them). The others are protocol handling: `textDocument/previewCompletion` spans the whole handler, and `player workspace request compiler/previewCompile` with its `send request` twin sits inside `previewCompile`. Because measures nest, the phases do not add up to `ms`; compare each phase with itself before and after.
- `longtasks`: main-thread tasks over 50 ms in the player frame from the key on.
- `paths`: how the worker displayed each preview the sample's answer carried (I-445), from the measure the player records on each display's answer: `beat`, a beat-only display, or `full` and the condition that refused it (`fresh`, `unshown`, `checkpoint`, `declarations`, `context`, `layouts`, `flows`, `scenes`, `screen`, `bindings`). That measure is left out of `phases`.

`summary.paths` counts, over the samples that did not fail, the path of the last display each one painted. A portrait's image is resident in a sample only once a display has loaded it: the list offers each suggestion once, so a run whose samples should find their pictures resident takes as many warm-up samples as the list has options (`--warmup 48` at the reference line), which wraps the list before the measured samples start.

The run stops with `error` when the seed fails, the game never mounts, the player loads no program, or the word is not on the line; `consoleErrors` holds the page's last console errors on every exit path. `warning` says when no player frame could be observed, which leaves `ms` intact but every sample without phases or long tasks.

`summary` gives min, median and max of `ms` and of each phase over the kept samples. `--json <file>` also writes the raw event log of every sample.

The player's worker displays the stopped preview and runs PLAY, so the page runs neither `game/updateProgram` nor `game/preview`, and the worker's own phases are not observable from the page; the Node benchmark below reports them.

With `--edit`, each sample deletes the word, highlights a different suggestion, waits for its preview, and accepts it with Enter. `ms` then runs from the start of the `workspace compile` that the edit caused to the first state carrying a newer program with a position, which has to be the measured line; this compile clock is the figure I-434's criterion reads. Two figures sit beside it per sample and in the summary: `msFromKey` runs from the Enter key to the same paint, the clock a suggestion's `ms` uses, so the two paths compare; `debounce` runs from the Enter key to the compile's start, the editor's hold on a typed change plus its request latency, so `msFromKey - debounce` is `ms` within the rounding. A suggestion run's summary likewise carries `keyToRequest`, the editor-side portion of its clock. Its `phases` include the selection and document-update requests that come before that compile. The `--json` log also records, as `editor` events, when the editor published the edit (`textDocument/didChange`, with its version) and its selection (`textDocument/didSelect`), so the time from those to the player's `compiler/updateDocument` is the delivery to the player (I-1225).

With `--burst`, each sample types `--text` (by default a 52-character clause) at the end of `--line`, one key every 80 to 120 ms on a fixed schedule, as a person types, and takes the text out again afterwards; `--word` is not needed. Keys are sent on the schedule whether or not the page has handled the last one, so a busy page shows as input delay rather than as slower typing. Per sample and in the summary: `burstMs`, first key to last; `inputDelay`, from a key's press to the page handling it; `longtaskMs`, the player frame's long tasks during the burst; `compiles`, the `workspace compile` measures that started from the first key on, and `compilesDuringBurst`, those that started by the last key; `staleOnArrival`, compiles a key was pressed during, whose result was behind the document when it returned; `maxConcurrent`, the most compiles running at once (more than one means keystroke compiles overlapped); `busyShare`, the part of the burst during which a compile ran; `longestWithoutCompile`, the longest stretch of the burst in which none started, which the max-wait bounds once a keystroke's update has reached the compiler; and `lastKeyToCompiled`, from the last key to the end of the first compile after it. Its `phases` are not collected; `--json` keeps every event, from which the compiler's queue (`player workspace request compiler/*`) can be read. I-1179 chose the typing debounce with it.

With `--structural` (I-1113), each sample makes a structural edit at `--line` instead of an edit inside one beat: the first inserts a dialogue line on a line of its own after `--line`, at that line's indentation (`--text` gives the text after the indentation, by default `Just one more thing.`, which needs nothing the project defines), the next removes it again, and so on alternately, so the samples of each direction compare with each other; `--word` is not needed. The insert goes in as one `insertText`, so no key handler auto-indents or opens completion, and the run records an `insertText` mark in the log at that moment in place of a keydown; the removal selects the inserted line from the end of `--line` and presses Backspace. Each sample is timed as `--edit` times an accepted edit (`ms` from the compile's start to the first state carrying a newer program, with `msFromKey` and `debounce` beside it, and the same `phases` and `paths`), with its `direction` (`insert` or `remove`) and the document's line count after it (`lines`). Because the line count changes with every sample, the measured line's number alone cannot say which paint is the edit's. The run identifies the painted beat from the `preview/didChangeGameState` states. The first state that carries a `programVersion` newer than the one standing before the edit, and has a position, is the paint. Its `position` has to be the line the edit left the caret on: the inserted line (`--line` plus one) after an insert, `--line` after a removal. A paint at the other direction's line is the previous document's and fails the sample. The line count is checked separately, from the document read back after the paint. Before each sample the run checks the whole document is the one the last sample left, and after each removal compares it with the document it found, byte for byte (the sample's `restoredMatches`). Whatever stopped the run, it then puts the document back with one edit over the whole lines where the two differ. The edit's text carries a line break, so the editor's input handlers (close-brackets) cannot rewrite it, as they would a lone bracket, and `restoredMatches` at the top level compares the whole document again; `linesBefore` and `linesAfter` give the counts. `summary` covers both directions and `summary.byDirection` each. `--screenshots <dir>` also writes `before.png` (the caret on `--line` before the first insert), `inserted.png` (after the first insert painted) and `restored.png` (after the document was put back).

Whether a structural edit can be displayed beat-only depends on what it changes. A `beat` path does not mean the tool failed to make a structural edit; `lines` and `restoredMatches` show that it did. An inserted dialogue line inside an existing speech extends that beat, and the route to that beat is unchanged, so I-445's gates let it display beat-only once the warm-up has passed. It does so on both the fixture and the reference line. `paths` is the field that says which path a run measured.

`--indent <n>` gives the inserted line `n` spaces of indentation in place of `--line`'s own, so a statement-level line can be inserted. The other case I-434's criterion names, a new choice, needs it, and needs the right `--line`. A choice is an option of an existing `choose` block. A `+ [...]` line anywhere else is text: inside a speech, at the speech's indentation, it is a line of dialogue that splits the beat, and after a speech at the scene's statement indentation it is a line of narration. Both take a `full` path, and neither is a choice. To add a choice, put `--line` on the last body line of a `choose` block's last option and `--indent` at that block's option indentation. The new option then follows that option's body instead of swallowing its tail. On the fixture, line 1312 (`Everything clatters to the floor.`) is the body of the `choose` block's second option, whose options are indented four spaces:

```bash
node .agents/skills/drive-web-editor/driver.mjs measure --fixture --structural --line 1312 --indent 4 --text "+ [Try again]"
node scripts/bench/preview-bench.mjs --fixture --structural --line 1312 --indent 4 --text "+ [Try again]"
```

Each insert there adds a third choice, `Try again`, to the preview's buttons, and its displays take `full checkpoint`.

With `--dialogue` (I-3492), each sample changes the text of an existing line of dialogue, as an author does. It selects the word standing in `--word`'s place and types another over it, one key every 80 to 120 ms on `--burst`'s schedule. The words come by turns from a list of four, or with `--text` from that text and `--word`. `--line` has to be a line under a speaker's cue and `--word` a whole spoken word on it; a portrait directive, a parenthetical or narration is refused. `--fixture` measures the last line of dialogue in its scene. Each sample is timed from its last key:

- `ms`: from the start of the compile that holds the last key to the first state carrying that compile's program with a position, which has to be the measured line. It is the clock `--edit` calls `ms`.
- `msFromKey`: from the last key to the same paint. It includes the editor's debounce on typed changes.
- `debounce`: from the last key to that compile's start. The player holds a compile until 50 ms after the edit and starts none while another is running, so on a slow compile the wait for an earlier key's compile is in this figure too.

Earlier keys start compiles of their own, and a paint of one of their programs after the last key is never counted. Their cost shows only in `debounce`, so `ms` compares with the portrait swap's `ms`, and `msFromKey` is what the author waits.

`--accept <opening>` measures the same edit accepted from a suggestion: each sample deletes the word, types `<opening>` in its place, waits for the completion list (pressing Ctrl+Space when typing did not open it) and for the highlighted suggestion's preview, and presses Enter. Its clocks are `--edit`'s, from the Enter key. The editor completes no plain words in dialogue text. What it completes inside a spoken line is a name in an interpolation, so the opening is one, such as `{tr` for the fixture's `{trust}`. A run whose opening gets no completion stops with that as its `error`. A typed run reports how many completions the editor offered as each sample's `offered`, and `wordCompletions` is the number Ctrl+Space offered at the end of the last word typed.

Every sample compares the whole document with the one the run found: an edit that adds or removes a line, changes another line or changes anything on the measured line but the word fails the sample and stops the run. Whatever stopped it, the run puts the document back as `--structural` does and compares it byte for byte (`restoredMatches`). `--screenshots <dir>` writes `before.png`, `edited.png` and `restored.png`.

`--beside <line>:<word>` runs the typed form, the accepted form when `--accept` is given, and then the portrait swap at that line and word, accepted (`--edit`) and highlighted, each in a browser and profile of its own. `summary` holds one entry per run with `ms`, `msFromKey`, `debounce` and `paths`, and `runs` holds the full reports. A highlighted suggestion's `ms` starts at its key, so it belongs beside the others' `msFromKey`. With `--fixture`, `--beside portrait` names the fixture's portrait line.

```bash
node .agents/skills/drive-web-editor/driver.mjs measure --fixture --dialogue --accept "{tr" --beside portrait
node .agents/skills/drive-web-editor/driver.mjs measure --project <dir-or-zip> --line 3519 --word looking --dialogue --beside 3516:frustrated
```

### In the browser: a click on a line

With `--click --from <N>` (I-3426), each sample times a mouse click on `--line` after the caret stood on `--from`; `--word` is not needed and nothing is edited. Before each sample the run scrolls `--line` to the middle of the editor, puts the caret on `--from` as a user's selection without scrolling, and waits until the preview stands there; it then clicks `--line` with the mouse, so the two lines may lie any distance apart. With `--fixture`, `--line` defaults to the fixture's target line, and a `--from` equal to the line clicked is refused. Per sample, timed from the click's `pointerdown`:

- `reached`: the first `preview/didChangeGameState` whose position is the clicked line.
- `ms`: the second animation frame of the editor page after that state, so a long task in the player frame that follows the state delays it. This is the click-to-painted figure.
- `clickToEvent`: from the `pointerdown`'s stamp to its listener running, which is the page's own input delay.
- `phases`, `paths` and `longtasks` as for a suggestion.

A sample whose click put the caret on another line, whose preview never reached the line, or that reached it with no frame after, fails with that cause. The first route of a run is a search from the top of the scene, which the player's worker restarts after 3 seconds without yielding (`WORKER_HANG_AFTER_MS`) and then never routes to that line again; on a loaded machine the run then stops with `the preview never reached line <from>`, and the timing has to wait for a quieter machine.

```bash
node .agents/skills/drive-web-editor/driver.mjs measure --project <dir-or-zip> --click --from 3524 --line 3535 --budget 100
```

`--budget <ms>` works with every mode but `--burst`, which reports no `ms`: the run fails, with `overBudget: true` in the report, when the median of `ms` over the measured samples is above it. I-3426's criterion is a click on the R&B project's `1447cd93` lines 3535 (dialogue), 3530 (action) and 3533 (directive) with the caret parked on 3524, under 100 ms.

### In Node: the worker benchmark

```bash
node scripts/bench/preview-bench.mjs --project <dir> --line 3515 --word concerned
node scripts/bench/preview-bench.mjs --fixture
```

It needs the workspace install; `test/scripts/bench/preview-fixture.test.mjs` runs it once on the fixture when that install is present. It bundles `scripts/bench/previewBench.ts` with esbuild and runs each mode (`--mode preview`, `edit` or `both`, the default) in a process of its own with a 4 GB heap; a large project does not fit under vitest's 1024 MB limit. It replays `packages/spark-web-player/src/main/workers/workspace.worker.ts` with no browser, as the player ships: the compiler configured as the player's worker configures it, the worker's `Game` and `searchRouteTo`, and the display of each result from that game. Replacements default to every image file whose name starts like the identifier around `--word`; `--options a,b,c` overrides them. The edit mode measures the acceptance of a highlighted suggestion, as `measure --edit` does: each sample first displays its replacement as the suggestion's speculative preview (`previewCompile`), untimed and outside every row, and then updates the document, compiles and displays the committed program, which the worker redisplays beat-only when the game's own checks allow it, as it does for any program. A `--structural` edit has no suggestion, so it displays only the committed program.

`--structural` (I-1113) measures a structural edit in the edit mode, the only mode it runs, since a suggestion's preview compile never changes the document: the samples alternately insert a dialogue line after `--line`, at its indentation (`--text`, by default `Just one more thing.`, the line `measure --structural` inserts; `--indent <n>` as for `measure`), and remove it, each through `updateDocument` and the compile, and each previews where the editor leaves the caret, the inserted line after an insert and `--line` after a removal; `--word` and `--options` are not needed. It reports the same wall-clock rows, phases, display paths and messages as the edit mode, and lists each sample's direction, the document's line count after it, the line it previewed, its display path and its worker time. The benchmark never writes `main.sd`; it compares the compiler's document after every removal, and after the run (taking a last insert out again untimed), with its text before the first sample, prints `restoredMatches`, and exits nonzero when they differ. That text is the compiler's, whose documents hold every line break as `\n`, so a CRLF `main.sd` compares by its lines.

`--dialogue` (I-3492) measures an edit to an existing line of dialogue in the edit mode, the only mode it runs, on the lines and words `measure --dialogue` takes. One sample is one key: the first key of a word replaces the word standing there and each later key adds a letter, and each is an `updateDocument`, a compile and a display, as on a machine fast enough to compile between two keys. No debounce is in any row. `--accept <opening> --options <accepted text>,...` measures the accepted form: each sample puts the opening in the line and displays it, displays the accepted text as the suggestion's speculative preview, both untimed, and then commits it. The benchmark reads no completion list, so both texts are given as the line holds them; the editor closes the brace it opens, so the opening is `{tr}` and the accepted text `{trust}`. Every sample checks that only the word changed and that the display shows the new text at the beat holding `--line`, and the run exits nonzero when one does not or when typing the word back does not give the document it started from.

`--beside <line>:<word>` (with `--fixture`, `--beside portrait`) also runs the portrait swap, accepted and highlighted, each in a process of its own, and ends with one table of worker steps: `compile` with `incrementalParse`, `ink/parse` and `populateMorphChannel` inside it, `updateProgram`, `route`, `load`, `connect` and `display`.

```bash
node scripts/bench/preview-bench.mjs --fixture --dialogue --accept "{tr}" --options "{trust}" --beside portrait
node scripts/bench/preview-bench.mjs --project <dir> --line 3519 --word looking --dialogue --beside 3516:frustrated
```

```bash
node scripts/bench/preview-bench.mjs --project <dir> --line 3514 --structural
node scripts/bench/preview-bench.mjs --fixture --structural
```

The display runs the worker's steps (`displayPreviewFrom`): the game that searched the route loads its own checkpoint, connects to a sink standing in for the page (or, for a display the worker's classification lets be beat-only, I-445, redisplays in place of the connect), previews and sweeps, composing the display into one `ui/beat` as the worker's game does. The report's `display paths` line counts the samples by path, `beat` or `full: <reason>`, as `measure` names them, and `worker connect` times the connect or the redisplay. The sink clones every message through `v8.serialize` and `v8.deserialize`, as a post to the page does, and answers requests the way the page does (`ui/write-text` and `ui/write-image` with their target, `ui/animate` with every effect, `assets/load` with everything loaded, `audio/load` with an `outputLatency` of 0, `world/load` with its params).

It prints, as min, median and max per sample: wall-clock times for the worker (compile, game update and route together, then each of the three: the route is `game.setStartFrom` and the route search, the game update is `Game` construction or `updateProgram`, and the compile is the rest of the window), the game's `load`, its connect and preview, the message clone inside them, and the total without the DOM, which counts the worker, the `load` and the clone and leaves out the connect and preview themselves; the same rows as process CPU time (`process.cpuUsage`, user and system), as min, mean and max; the compiler's and route search's own `profile()` phases (`game/planRoute`, `incrementalParse`, `program/resolve`, `program/chunks`, `program/changes`, `game/setStartFrom` and the rest); and the display's messages: their count, the kilobytes cloned to the page and back, the largest message and the kilobytes by method, the requests the sink does not model, and a line that names any program, checkpoint or path locations found in what was cloned. It also lists the engine calls made on the route game before each display, that game's preview state before and after, and the messages it sent while connected but outside a display. `--json <file>` writes each mode's full report to `<file>.<mode>.json`.

The CPU rows are for a loaded machine, where wall time grows with every other process and CPU time grows far less, and each phase's CPU mean is taken between the phase's own profiler marks. They count every thread of the process, so the collector's helper threads can put a row above its wall time, and on Windows the clock advances in steps of about 15.6 ms, so a single sample of a short step reads 0 or one step; the mean over many samples is what holds, which is why those rows give a mean where the wall rows give a median. `--high-priority` (I-3437) raises each measuring process to `PRIORITY_HIGH` before it measures, so other processes take less of its time, and the report's first lines name the priority it ran at, or the code the system refused it with (raising priority needs a privilege on Linux). `--mode coverage` and `--mode packed` refuse it.

The compiler says what an edit changed in the statement chunks (`program/changes`), and the route search resumes its last route from the deepest checkpoint the edit left standing, searching on from there (`game/routeResumption`, then `game/planRoute`) instead of searching the scene from the top. A search from the top starts where the last one's level zero stopped while the edit left every chunk that level zero ran as it was (`LevelZeroWork`, I-1636). The samples all resume, so the report's `first compile and route search, from the top` line gives the first compile's search on its own.

`--mode select --from <N>` (I-3426) times a selection instead of an edit: each sample first selects `--from` and displays it untimed, then selects `--line` on the same program through the worker's `routeGameTo`, as `compiler/didSelect` does, and displays it; `--word` and `--options` are not needed. The `worker compile, game and route` row is then the route search alone, and each sample records whether its route reached the line, which fails the run when one did not. With `--fixture`, `--line` defaults to the fixture's target line, and a `--from` equal to it is refused.

```bash
node scripts/bench/preview-bench.mjs --project <dir> --mode select --from 3524 --line 3535
```

`--fixture --loop <passes>` (I-1636) puts a loop that shows nothing at the top of the fixture's scene, an `if` in its body, and wraps the exchange holding the target in a branch the program skips: the route runs every pass and then forces that branch. 20,000 passes is a route of about 580,000 steps.

```bash
node scripts/bench/preview-bench.mjs --fixture --loop 20000 --mode preview
```

The worker's game runs the program engine on the compile's statement chunks, as the player's worker ships, so the route search and the display run there. It prints, per sample, what each pass of the chunk store visited (`ChunkStore.passesLastBuild`: identities, facts, function references, emitted and placed chunks, and the rows of the definition arrays and the chunk table it wrote), with the number of times that sample's compile ran the declarations (`initializerRuns`, counted for the sample alone) and any construct that kept the program from being built, and what the program path's resolver visited (`ProgramResolver.passesLastResolve`, I-1067). Each run also prints the heap after full collections (the launcher passes `--expose-gc`) after its first measured sample and after its last, so `--samples 150` says whether 150 highlights left the worker holding more.

`--mode coverage` times nothing and needs no `--line` or `--word`. It compiles the project cold as the player's worker does (I-470, `scripts/bench/programCoverage.ts`), and prints how many statements the program's flows and declaration sequences hold and how many of those are declarations, how many of them the writer emits, how many functions the program has, the construct that kept the program from being built with its script and line, and every statement the writer has no emit path for, counted by the construct it names.

`--mode packed` measures the packed program of section 11 of `docs/engine/binary-program.md` (`scripts/bench/packedProgramBench.ts`) and takes the target line and word of `--mode edit`. It compiles the project, packs the program and loads it, and fails unless the loaded program packs to the same bytes, holds what the file leaves out as the compiler built it, and plays to the same transcript as the program read by reference. It then makes three kinds of edit, each once per sample: the edit of `--mode edit`; a line added above the main script and taken out again, which moves the line starts of every top-level sequence of the script; and the value of a define it adds above the script, which replaces the program's struct definitions. It prints each update's size with the time to produce it (`packProgramUpdate`) and to apply it to the loaded program (`loadProgramUpdate`), failing unless every update it makes, the warm-up ones included, holds a change and applies to a program that packs to the bytes of a fresh pack and holds what the compiler built. Given one `--options` value, the modes that leave each edit in the document, `edit` and `packed`, alternate that value with the word it replaced, and `preview`, which restores the document after each sample, puts the value in every time. `--mode packed` refuses `--heap-probe`, `--no-flow-reuse`, `--starting-values`, `--cpu-prof` and `--high-priority`, which it does not read.

The wall-clock row `(of which unattributed)` is the part of the worker's time that no phase and no worker game update covers. It is computed per sample from the stretches the phases occupied, so a phase nested in another counts once, and it is never negative. The phases are summed per name, and nested ones sit beside their parents, so their rows do not add up to the worker's time; this row is the one that says how much of it is unnamed. Read it as a share of the worker's time: when it grows, work has appeared between the phases, and it needs a phase of its own before a before and after can say where it went.

`--cpu-prof <dir>` also writes a V8 CPU profile of each process into `<dir>` (`preview.cpuprofile`, `edit.cpuprofile`), with the bundle's source map beside it, for `profile-shares.mjs` below; that bundle keeps its function names and runs slower, so take times from a run without the flag. Beside each profile it writes a `.gaps.json` of the same name, the unattributed stretches of every measured sample on the profile's clock, and `--gaps` charges them to functions:

```bash
node scripts/bench/profile-shares.mjs <dir>/preview.cpuprofile --under "(root)" --gaps --groups scripts/bench/profile-groups.mjs:GAPS
```

Only samples taken in those stretches count. `--under "(root)"` keeps all of them, the garbage collector included, and the `GAPS` groups divide them by the work I-482 found there.

### In Node: the story engine on its own

```bash
node scripts/bench/engine-bench.mjs --project <dir> --line 3515
node scripts/bench/engine-bench.mjs --fixture
```

It measures the program engine that runs a compile's statement chunks (I-470) apart from the compiler, the route search's bookkeeping and the transport, and measures the chunk layout of `docs/engine/binary-program.md` on a prototype of it (I-469). It needs the workspace install; `test/scripts/bench/engine-bench.test.mjs` runs it once on the fixture when that install is present. Every candidate runs in a process of its own and reports min, median and max over `--samples` (default 12) after `--warmup` (default 4). `--mode` takes any of the modes, comma separated, and defaults to all of them:

- `program`: the program engine (`ProgramStory`, `scripts/bench/programStepBench.ts`) on a generated scene that holds only display beats (`buildBeatsFixture` in `preview-fixture.mjs`), whatever project was named, driven one step per call (`program-step`) and one line per call (`program-line`), timed from the first step with the state reset left out. Each reports a digest of each line's text, tags and display tables, and the command fails unless both digests are equal and each step count is the number of instructions in the scene's chunks plus the one step that finds the scene over, which is what shows that each display beat ran once.
- `symbols`: what a divert through the symbol table of the chunk layout's prototype (`scripts/bench/chunkStepper.ts` over `chunkProgram.ts`) costs against one whose target was resolved at compile time. The table is the size the design gives the named project (a symbol for each symbol its program's root defines, such as its flows, labels and choice bodies, and one for each global and each constant), and the diverts form a ring of as many flows as the project has symbols of the first kind, spread through that table and linked in a shuffled order. The difference between `symbol` and `direct` is the lookup; it is a few nanoseconds, so read it over several runs.
- `order`: what inserting and replacing one statement's chunk costs in the structure that holds a sequence's chunks in order, at the sizes of the flow that holds `--line`: its largest sequence, and all of its statements in one sequence. `flat-copy` builds new arrays and leaves the old sequence intact, `flat-splice` edits in place (its insert figure is an insert and its removal, which keeps the sequence the same size), and `tree-copy` is a persistent tree of 32-wide nodes. The statement counts are read from the program's statement chunks (`scripts/bench/projectShape.ts`).
- `snapshots`: what a route search node costs on the program engine (I-475, `scripts/bench/snapshotBench.ts`), with the state held as a snapshot (`snapshot`: `ProgramStory.capture`, claimed by `programSnapshotDigest` and restored in place) or as a JSON round trip (`json`: `toJson`, the hash of its text and `LoadJson`). Both run scene MAIN of a generated script that mixes the other statement kinds into its beats (`buildChunksFixture` in `preview-fixture.mjs`) from its top to its end, taking the first choice at every stop, and after every line do what a node and its sibling do: fork and claim, run on to the next line and fork and claim there, and restore the first fork, so that each restore undoes a run as a sibling's does. Only the forks and restores are timed, as microseconds per node. The command fails unless both produced the same lines.
- `search`: a full route search to `--line` of the project on the program engine (I-476, `scripts/bench/routeSearchBench.ts`): `Game.planRoute`, the worker's `game/planRoute` phase, from the top of the scene the line stands in to the beat the line starts, each sample from a story reset and searching the whole scene, as a compile that resumes nothing does. Only the search is timed. The command fails unless it finds a route.

`--cpu-prof <dir>` writes each candidate's CPU profile and the bundle's source map into `<dir>`. A profiled bundle keeps its function names, which makes the story engine 15 to 35 percent slower, so take times from a run without the flag. Divide one into shares with:

```bash
node scripts/bench/profile-shares.mjs <dir>/preview.cpuprofile --under resolve --inclusive "prepare,ResolveWith,CheckForNamingCollisions,ResetState"
```

`--under` keeps only the time with that function on the stack. `--groups` names a list of `[group, RegExp]` tested against `<source file>:<function>`, and prints each group's share of self time with every function assigned to it; a function nothing matches is listed as unassigned. `--inclusive` prints the share of time with each named function on the stack, callees included. Given several profiles of the same candidate, it prints each share as min, median and max over them. A sampling profiler charges call-heavy code more than it costs unprofiled, so these are shares to set beside an unprofiled time.

### The fixture

`node scripts/bench/preview-fixture.mjs <dir>` writes the project the `--fixture` options here use and prints its target line; VS Code's `diagnostics` measures it once `up --project <dir>` serves it. It reproduces what makes a real project slow to preview: one flat scene of about 2,400 lines, a `choose ... then ... end` whose `then` clause holds the last 1,100 of them, and attribute directives (`[[hero_concerned:gloves]]`) over SVG portraits whose layers carry a condition vocabulary. Its target is the last directive of the `then` clause, and its route from the top of the scene to the target is about 31,000 story steps. The output is the same on every run, so two checkouts measure the same project.

## Diagnostics after an edit

Three committed measurements say how long the diagnostics of a script take after an edit to it (I-3384): the language server's compile in Node, and the time from a key to the language server sending the file's diagnostics in the web editor and in VS Code. Report them before and after any change to how diagnostics are computed or published, taken in the same sitting, with the commit and the machine's CPU load beside them (`(Get-CimInstance Win32_Processor).LoadPercentage` on Windows).

### In Node: the language server benchmark

```bash
node scripts/bench/language-server-bench.mjs --project <dir> --file Scripts/ui.sd --line 303 --word 100% --options 90%,80%,100%
node scripts/bench/language-server-bench.mjs --project <dir> --line 6515 --word important --options urgent,pressing,vital
node scripts/bench/language-server-bench.mjs --fixture
```

It configures `SparkdownCompiler` as the language server does (validation on, image data stripped), compiles the project once, then replaces the word on `--line` of `--file` (a path inside the project, `main.sd` by default) once per sample through `updateDocument` and compiles the main script, as the language server does after a change to any script. `--word` is widened to the whole word around it; each sample types the next of `--options` over it (the word itself is left out, and a single option alternates with the word), or, without `--options`, the next image file whose name starts as the word does. The compile starts from the edited line, where the editor's caret would be. `--fixture` writes the fixture project below and edits its target line, or the `--line` and `--word` given for another `--file`. `--samples` (default 12) are kept after `--warmup` (default 4); `--json <file>` writes the report with every sample. It needs the workspace install; `test/scripts/bench/preview-fixture.test.mjs` runs it on the fixture when that install is present.

The report gives the wall clock of the compile, of encoding the program for the transport, and of both together; the process's CPU time (`process.cpuUsage()`, user and system, every thread of the process) over the same span as `together`; the compiler's profiler phases per sample; and what the chunk store and the reference validation reused in each sample. Windows counts process CPU in clock ticks of about 15.6 ms, so a single sample's CPU row moves in steps of that size; read the line `mean per edit over all N samples`, which divides the CPU of all the samples by their number, beside the wall clock's mean. CPU time well above the wall clock means other threads of the process (the collector) worked alongside; CPU time well below it means the process waited for the machine.

### In the browser: `diagnostics`

```bash
node .agents/skills/drive-web-editor/driver.mjs diagnostics --project <dir-or-zip> --file Scripts/ui.sd --line 303 --word 100% --options 90%,80%
node .agents/skills/drive-web-editor/driver.mjs diagnostics --project <dir-or-zip> --line 6515 --word important --options urgent,pressing,vital
node .agents/skills/drive-web-editor/driver.mjs diagnostics --fixture
node .agents/skills/drive-web-editor/driver.mjs diagnostics --fixture --file scripts/portraits.sd --line 2 --word hero_calm --options hero_happy,hero_sad
```

It needs the servers `up` starts. Like `measure`, it seeds the project into a browser profile of its own and removes it afterwards. It opens `--file` (main.sd from the Main row; any other script from the Scripts page, whose root is the project's `scripts` folder) and waits for that file's diagnostics to settle. Each sample selects the word on `--line` with no edit, waits until the language server has sent and received nothing for `--settle` ms (default 1500), and types the next option over the word with real key presses, one `textDocument/didChange` per key. The options, `--samples` (default 10), `--warmup` (default 2) and the default options are the benchmark's. A sample ends once the compile holding the latest change the server received has finished and no newer change has arrived for `--settle` ms (at least 250 ms, so a key still in flight cannot be missed); `--timeout` (default 60000) bounds that wait. A sample whose last change reached the server before its last key fails, since that key's change never arrived. At the end the word is typed back, and `restoredMatches` says the line reads as it did. The run prints a line as each setup stage finishes and one per sample. Each stage is bounded on the driver's side (seeding 600 s, every other stage 300 s, every page call during sampling `--timeout`), so a page whose renderer has died, which answers nothing, ends the run with the stage it stopped at in `error`.

`diagnostics` takes the times inside the language server's own worker. It wraps the worker's `postMessage` and adds a `message` listener there, on the worker's clock: a sent message is stamped `performance.timeOrigin + performance.now()` as it is posted, and a received one `performance.timeOrigin + event.timeStamp`, the moment its event was created, before the server's own listener, registered earlier, handles it. The clock starts at the keydown of the last key the sample typed, read in the page as `performance.timeOrigin + event.timeStamp`. Per sample:

- `firstMs`: from the key to the first `textDocument/publishDiagnostics` for the edited file that carries the edit's version or a later one. A publish that directly follows the `compiler/didCompile` of an older version is left out, because the server labels it with the newest version though it describes the older text.
- `projectMs`: from the key to the `publishDiagnostics` for the file that directly follows the `compiler/didCompile` whose program holds the edit's version. The server sends nothing when the file's diagnostics and version equal what it last sent; `projectSent: false` then marks a sample timed at the `didCompile`.
- `beforeProject`: whether `firstMs` came from a publish before the project compile's; `verdict` counts those samples and says so when there were none, which is what a server without a faster tier gives.
- `deliveryMs`: from the key to the server receiving the edit's `didChange`; `keys` and `changes` count the keys and the changes they sent, and `earlierCompiles` counts compiles of the edit's own earlier keys that finished before its project compile.

`summary` gives the minimum, median and maximum of each figure over the measured samples. `clock` says how the two clocks were read: `resolutionMs` is the smallest step either `performance.now()` took (0.1 ms in Chromium without cross-origin isolation), and `skewMs` how far the worker's clock fell outside the page's readings taken just before and just after it, to within `roundTripMs`. The command exits nonzero when the run stopped with `error`, a sample failed, or the line was not put back. `--json <file>` keeps every sample's keys and server events.

`node .agents/skills/drive-vscode-web/driver.mjs diagnostics` takes the same figures in VS Code; see its [verification reports](../../drive-vscode-web/references/reports.md).

## Timing a running game

Two committed measurements say whether a game running in the player's worker keeps time (I-459): how long input takes to come back as a command the page handles, and how closely a beat's sound and flash land on the beat's stamp. Every change to the worker's game, to the shared clock or to how the page schedules a stamped message reports both, before and after the change, taken in the same sitting.

```bash
node .agents/skills/drive-web-editor/driver.mjs up
node .agents/skills/drive-web-editor/driver.mjs timing input --json input.json
node .agents/skills/drive-web-editor/driver.mjs timing metronome --json metronome.json
```

Both need the same-origin launch `up` makes by default; a cross-origin one stops with an error. A run takes a browser profile made for it and removed afterwards, seeded with a generated project (`timing-fixture.mjs`), with the preview put on the project's first line and PLAY pressed there. It runs an idle phase and then a loaded one, in which a frame loop on the page burns `--load` milliseconds (10 by default; 0 skips the phase) on the main thread that the editor and the player share. The first `--warmup` samples of each phase are discarded. The report records the machine and the browser's user agent; say which with the figures, and whether the run was headed (`--headed`). Headless Chromium reports an `outputLatency` of 40 ms and a `baseLatency` of 10 ms, which is not what a real audio device reports, so the latency-dependent figures are this browser's, while the differences between two runs taken in one sitting are what to read.

The command exits nonzero when the run stops with `error` or any measured sample failed. `consoleErrors` holds the page's last console errors. `--json <file>` writes every sample; the printed report gives the summaries.

### Input

`timing input` plays a scene that offers the choices `Left` and `Right` for ever, and clicks one per sample (`--samples`, 200 by default) with a real mouse click through Playwright, at a random phase against the page's frames, once the choices are back on the page and nothing has arrived from the game for 150 ms. Taking a choice is input the game answers as soon as it arrives, by taking the choices off the page, so what is timed is the hop and nothing the game waits for.

A capturing listener on the player's window stamps the `click` with `performance.now()`, and the page's router stamps every message the game sends it on entry, before anything handles it. Per sample, `ms` runs from the click to the first message after it, which has to touch a choice or the sample fails, since otherwise something else the game was sending would be timed. `fromTimeStamp` runs from the event's own `timeStamp` instead, which adds the browser's delivery of the input to the page. The command also stamps, on the shared clock, the page posting the input to the game and the worker posting each of the game's messages, and divides `ms` at the worker's first post of the answer's method into `postedToAnswered` (the input reaching the worker and the game answering it) and `answeredToHandled` (the answer reaching the page's router). The probe goes into every worker the page made from a blob, and only the game's messages carry the stream epoch it records. A run with no worker the probe could reach stops with `error`, and a sample whose answer the probe did not record fails, so no figure lacks the split. `quietBefore` is how long before the click the last message arrived.

`summary` gives, over the measured samples, the count, the failures, and min, median, p95, p99, max and spread of each of those.

### Metronome

`timing metronome` plays beats that each start one click and one flash through the engine's `((play sound click))` and `[[show backdrop flash_a]]`, so each carries the beat's stamp as any played beat does. A beat with a sound waits for input to advance, so the page presses Enter on a timer at `--bpm` (120 by default), and each key starts the next beat. The flashes alternate between two images, because a write of the image already showing changes nothing on the page. The click's first sample is at full level, so its first audible frame is its onset.

Before the phases, the command taps the main mixer with `AudioProbe.startOnsetTap`, a development-only audio worklet that reports the exact frame index of the first sample above 0.01 after 2,400 frames of silence (50 ms at 48 kHz), and proves it: a click rendered at frame 12,345 through an `OfflineAudioContext` has to come back as frame 12,345 (`tapCheck`), or the run stops. The tap's worklet is what `OnsetTap.test.ts` runs in a stand-in for the worklet scope.

The page records the time of each key it presses, and the command makes one row per key: a key owns what arrives from it to the next key, and a key that started no beat, or started two, is a failed row. A phase that pressed fewer keys than it asked for adds a failed measured sample saying so, wherever it falls, so a shortfall cannot hide among the warm-up samples. Per beat the page records the stamp (`audio/update`'s `time`), when the audio manager handled the update, the context time the sound was due at and the context time then, with `getOutputTimestamp()` and `outputLatency`, the tap's onset, and the flash, with its `startTime` and when that was set. The flash is the first animation set from the beat's image write to the end of its key's window on an element never animated before, which is the enter animation of the layer the write made; the previous layer's exit and the target's wrapper animate elements that existed already. The onset is the tap's first report from 50 ms before the sound was due to 250 ms after, or to 50 ms before the next beat was due when that is sooner, so no two beats search the same stretch and a missing click is never credited with its neighbour's. A context time becomes a time on the shared clock through the output timestamp taken with it, which gives the moment it leaves the speakers. Each row gives:

- `arrivedMinusStamp`: the update reaching the page against its stamp; negative is early. The engine stamps a beat 20 ms ahead of the tick that plays it (`BEAT_LEAD_MS`), so on time reads about -20.
- `late` and `lateBy`: whether the update was handled after the sound was due, and by how much. A late sound starts at once and that far into itself, so a click later than its own length is inaudible and has no onset.
- `scheduledMinusStamp`: the time the page passed to the sound's `start`, as heard, against the stamp; on time it is the output latency.
- `onsetMinusStamp`: the click's first audible sample against the stamp. Its spread over the phase is the onset jitter.
- `onsetMinusScheduled`: the onset against the scheduled time, which checks the tap and the render against the schedule; it reads within a few hundredths of a millisecond.
- `flashMinusStamp` and `flashMinusOnset`: the flash's start against the stamp and against the onset. The page starts a beat's pictures at the stamp plus the output latency, so the first is that latency and the second is how far the sound missed its time. `flashSetLateBy` is how long after its own start time the flash's start time was set; the animation still runs on the timeline from that start, with its first frames skipped.
- `sentMinusStamp` and `transit`: the worker posting the update against the stamp, and the update's time from the worker's post to the page's router. They say whether lateness comes from the game or from the delivery. A beat whose post the probe did not record fails, as an input sample does.

A row without a beat, an onset or a flash is a failure. `summary` counts the clicks (one per key pressed and measured), the failures, the keys asked for and never pressed (`missingKeys`, which fail the run and are not clicks) and the late arrivals, and gives the statistics of each field and of the interval between consecutive stamps, which reads the tempo as the game kept it: a stamp is taken on the tick after a key, so the intervals scatter by a frame around 60,000 / `--bpm`.

---
