# Sparkdown Runtime Guide

The runtime runs a compiled story. The compiler writes each statement of a script as a statement chunk, an immutable `Int32Array` of two-word instructions, and the program engine, `ProgramStory`, steps through those chunks one instruction at a time. What the instructions do to values (arithmetic, comparison, tables, the standard library, variables and the call stack) is the value layer the engine kept from inkjs, under `packages/sparkdown/src/ts-vm/`.

This guide is the map: where each part lives, how a story runs, and where to look when it does not run as written. The design of record is [`docs/engine/binary-program.md`](../../../../docs/engine/binary-program.md), which this guide links by section rather than repeats; the value layer's own note is [`packages/sparkdown/src/ts-vm/README.md`](../../src/ts-vm/README.md).

> **Companion docs:** [`GRAMMAR.md`](../compiler/GRAMMAR.md) (source text to syntax tree) and [`LOWERING.md`](../compiler/LOWERING.md) (syntax tree to parsed objects). The parsed objects emit the chunks this guide runs.

Paths below are relative to `packages/sparkdown/src/` unless they start with `docs/` or `packages/`.

---

## 1. Layout

The program engine lives in `ts-vm/`, and the compile side that builds its programs in `program/`:

| File | Holds |
| --- | --- |
| [`ts-vm/ProgramStory.ts`](../../src/ts-vm/ProgramStory.ts) | The engine: `ContinueInternal`, `ContinueSingleStep`, `Step` and the `execute` switch over the opcodes, choices, calls, jumps and the declaration run |
| [`ts-vm/ProgramStoryState.ts`](../../src/ts-vm/ProgramStoryState.ts) | The engine's mutable state: position, block stack, eval stack, output, the waiting line end, counts, choices |
| [`vm/`](../../src/vm/index.ts) | The `Vm` surface, the only way code outside `ts-vm/` runs a story; [`docs/engine/vm-surface.md`](../../../../docs/engine/vm-surface.md) specifies it |
| [`ts-vm/storyVm/StoryVm.ts`](../../src/ts-vm/storyVm/StoryVm.ts) | The adapter that implements `Vm` over `ProgramStory` |
| [`program/ProgramVmBackend.ts`](../../src/program/ProgramVmBackend.ts) | Creates a `Vm` over a program root and gives it the next one; its default, `STORY_VM_BACKEND`, is the one import of `ts-vm/` from outside it |
| [`program/ProgramInstructions.ts`](../../src/program/ProgramInstructions.ts) | The opcodes (`Op`), their flags and the instruction word's layout |
| [`program/ProgramChunk.ts`](../../src/program/ProgramChunk.ts) | A chunk's header, tables and block rows, and the address helpers (`addressOf`, `chunkOfAddress`, `offsetOfAddress`) |
| [`program/ProgramRoot.ts`](../../src/program/ProgramRoot.ts) | One version of the whole program: sequences, flows, symbol definitions, the declaration chunks (`initialization`), `addressAt` and `locationOf` |
| [`program/ProgramTable.ts`](../../src/program/ProgramTable.ts) | The string, number and symbol tables shared across compiles |
| [`program/ProgramSymbols.ts`](../../src/program/ProgramSymbols.ts) | Symbol kinds, `START_FLOW_NAME`, and `readableSymbolLabel` |
| [`program/BinaryProgramWriter.ts`](../../src/program/BinaryProgramWriter.ts) | Emits one statement's chunk; `describeInstruction` prints an instruction as text |
| [`program/BinaryProgramReader.ts`](../../src/program/BinaryProgramReader.ts) | Iterates a sequence's statements and a chunk's instructions in place; `listing` prints a sequence |
| [`program/ProgramEmitter.ts`](../../src/program/ProgramEmitter.ts) | The interface a parsed object's `EmitProgram` writes through |
| [`program/ChunkStore.ts`](../../src/program/ChunkStore.ts) | Keeps chunks across compiles and decides which statements are emitted again |
| [`program/ProgramResolver.ts`](../../src/program/ProgramResolver.ts) | Resolves each statement's references for the writer |
| [`ts-vm/ProgramSnapshots.ts`](../../src/ts-vm/ProgramSnapshots.ts), [`ts-vm/ProgramSave.ts`](../../src/ts-vm/ProgramSave.ts) | Snapshots of the state (route search nodes, checkpoints, rewind) and the durable save format |

The value layer the engine runs on lives in `ts-vm/` too:

| File | Holds |
| --- | --- |
| [`ts-vm/Value.ts`](../../src/ts-vm/Value.ts) | `IntValue`, `FloatValue`, `StringValue`, `BoolValue`, `NullValue`, `MultiValue`, `ObjectValue` (tables), `SymbolValue` (function and flow values), `VariablePointerValue` (upvalues) |
| [`ts-vm/evaluation.ts`](../../src/ts-vm/evaluation.ts) | What the instructions call for their effect on values: `readVariable`, `indexValue`, `storeIndex`, `tableFromPairs`, `callNativeFunction`, `arrangeArgsFor`, `callVariableTarget`, `callValueAsFunction`, `captureString` |
| [`ts-vm/NativeFunctionCall.ts`](../../src/ts-vm/NativeFunctionCall.ts) | Operators and native functions, dispatched by operand type |
| [`ts-vm/MethodDispatch.ts`](../../src/ts-vm/MethodDispatch.ts) | Builtin methods (`obj:method(...)` on strings and tables) |
| [`ts-vm/StdLib.ts`](../../src/ts-vm/StdLib.ts) | The standard library, `display`, `print` and `warn` among it; [`program/stdlib/LuaPatterns.ts`](../../src/program/stdlib/LuaPatterns.ts) translates a string pattern and [`ts-vm/executeLuaPattern.ts`](../../src/ts-vm/executeLuaPattern.ts) matches it |
| [`ts-vm/PluralRules.ts`](../../src/ts-vm/PluralRules.ts) | CLDR plural categories (`getPluralCategory`) |
| [`ts-vm/VariablesState.ts`](../../src/ts-vm/VariablesState.ts) | Globals, and temporaries through the call stack (`Assign`, `GetVariableWithName`, `SetGlobal`) |
| [`ts-vm/CallStack.ts`](../../src/ts-vm/CallStack.ts) | Threads and call stack elements, each with its scopes of temporaries and its open upvalues |
| [`ts-vm/JsonSerialisation.ts`](../../src/ts-vm/JsonSerialisation.ts), [`ts-vm/SimpleJson.ts`](../../src/ts-vm/SimpleJson.ts) | Values as JSON, for saves |
| [`ts-vm/ControlCommand.ts`](../../src/ts-vm/ControlCommand.ts) | The markers the engine writes into its output (`BeginString`, `BeginTag`, `EndTag`) |
| [`ts-vm/outputWhitespace.ts`](../../src/ts-vm/outputWhitespace.ts) | How output text is cleaned (`cleanOutputWhitespace`) |

Ink's list type is gone (#1752): Sparkdown has no list syntax, and a call of one of ink's `LIST_*` builtins reports that the `LIST` type is not supported.

The parsed objects that emit chunks are the classes under `inkjs/compiler/Parser/ParsedHierarchy/`, each with an `EmitProgram` method; `LOWERING.md` covers how the lowerer builds them. A game makes its VM in `packages/spark-engine/src/game/core/classes/Game.ts`, by its backend's `create(chunks, host, options)`, where `chunks` is the compile's `program.chunks`.

No product source outside `ts-vm/` imports a module of that directory, apart from `program/ProgramVmBackend.ts`. `packages/sparkdown/test/vmBoundary.test.ts` fails when one does. The members of `ProgramStory` this guide names are the engine's own: the engine's code and the tests of its internals call them, and everything else calls `Vm`.

---

## 2. Statement chunks in 60 seconds

[Section 1 of the design](../../../../docs/engine/binary-program.md#1-the-program-chunk) is the full layout. In short:

- **A chunk is one statement.** Ten header words (code length, table sizes, chunk id, the source fingerprint and the layout hash), then the code, then four tables: lines, exports, blocks and references. Nothing writes a chunk after the writer builds it.
- **An instruction is two words.** Word 0 holds the opcode (bits 0 to 7), flags (8 to 15) and a 16-bit `aux`; word 1 is a signed 32-bit `arg`. Offsets count words, so instructions sit at even offsets.
- **A body is a sequence.** A block statement (`if`, `choose`, a loop, a function) is one chunk whose code says `EnterBlock k` where a body runs; the body's statements are chunks of their own in a sequence that the chunk's block table names. When the body runs out, the owner resumes at the block row's resume offset.
- **A flow is a sequence too.** Scenes, branches and top-level functions are flows under their qualified names, and a flow's first chunk binds its parameters. A script's top level holds declarations, which belong to no flow. The story starts in the scene named `start` (`START_FLOW_NAME`), wherever it is declared: `ResetState` runs the declarations, then positions the story at the top of `start`, or nowhere when the program has no such scene.
- **Anything outside the chunk is a symbol.** A jump inside a chunk is relative; a target in another chunk is a symbol id that the root resolves ([section 2](../../../../docs/engine/binary-program.md#2-symbols)). Names the compiler generates hold a `$` (`__synth$<flow>$<n>`, `__group$<flow>$<n>`, `__binding$...`), which no author's name can, and an author sees a generated function as `<anonymous>` ([Generated names](../../../../docs/engine/binary-program.md#generated-names)).
- **Declarations run first.** `store`, `const` and `define` statements and a top-level `run` line are chunks of their script's declaration sequence; `ResetState` runs them (`root.initialization`) before the story starts. A `.sdm` script compiled as the program keeps its code in its declaration sequence too, but a Luau file's code runs only where a `run` line calls it, so such a program runs nothing: the compile marks its root (`ProgramStoryTables.luauEntry`), `ResetState` runs none of its declarations, its own or any other script's, and the story stands nowhere.
- **A position outside the engine is a number.** An address is `chunkId * 2^21 + offset` (`ProgramAddress`, `compiler/types/programAddress.ts`); `root.locationOf(address)` gives its script and range, and `root.addressAt(uri, line)` the reverse ([section 8](../../../../docs/engine/binary-program.md#8-addresses)). A line with no address, and no line below it in its script that has one, starts a run at `TOP_LEVEL_START`, which is -1 and which the story resolves to the top of `start` (`ProgramStory.ChooseStart`).

The instructions are listed in [section 3](../../../../docs/engine/binary-program.md#3-the-instruction-set) with their effect on the eval stack, the output, the call stack and the counts, and in `Op` with a comment each. [What replaces the runtime objects](../../../../docs/engine/binary-program.md#what-replaces-the-runtime-objects) maps each control command of the deleted object engine to its instruction, which helps when reading older tickets.

### Worked example

This script:

```sparkdown
store gold = 3
function double(n)
  return n * 2
end
scene start
  You have {double(gold)} coins.
  if gold > 2 then
    Rich.
  end
end
```

compiles to these chunks, as `BinaryProgramReader.listing` prints them (offset, then `describeInstruction`'s text; a jump shows its target offset, not its relative operand):

```
flow "start"
0 (line 6, 1 rows)
  0: LineStart
  2: Str "target"
  4: Str "action"
  6: Str "text"
  8: BeginString
  10: Text "You have "
  12: GetVar gold
  14: Call "double"/1
  16: Out
  18: Text " coins."
  20: EndString
  22: MakeTable 2
  24: CallStd display/1 flags 1
1 (line 7, 1 rows)
  0: GetVar gold
  2: Int 2
  4: Native >/2
  6: Native TRUTHY/1
  8: JumpIfFalse 18 flags 2
  10: BeginScope
  12: EnterBlock 0
  14: EndScope
  16: Jump 18
  block 0
    0 (line 8, 1 rows)
      0: LineStart
      ...
      12: CallStd display/1 flags 1
2 (line 10, 0 rows)
  0: Done

flow "double"
0 (line 2, 1 rows)
  0: SetVar n flags 1
  2: EnterBlock 0
  4: Const void
  6: Return
  block 0
    0 (line 3, 1 rows)
      0: GetVar n
      2: Int 2
      4: Native */2
      6: Return
```

and the declaration sequence holds `Int 3`, `SetVar gold` with the declare and global flags (3). Reading it:

- The display line is one statement. Its `LineStart` names the beat's address. The table `{ target = "action", text = ... }` is built by pushing its keys and values and `MakeTable 2` (two pairs). The text is a capture: `BeginString` opens it, `Text` and `Out` write into it, `EndString` pushes the captured string. `CallStd display/1` calls the `display` builtin with one argument; flag 1 is `CALL_DISCARD`, so nothing is pushed back.
- `Call "double"/1` enters the flow `double` with one argument. Its first chunk binds `n` (`SetVar` with the declare flag), enters the function body (`EnterBlock 0`), and the body's `Return` returns `6` to the caller, which `Out` writes into the capture.
- The `if` is one chunk: the condition, a `JumpIfFalse` with the decision-site flag (2, `JUMP_DECISION`), a scope around the branch body (`BeginScope` ... `EndScope`), and the body as block 0. `Native TRUTHY/1` normalizes the condition to Luau truthiness.
- The last chunk is the `Done` the compiler ends a scene with when its own last statement does not leave it, on the line of its closing `end`, with no line row.

To get the same listing for any script, see §11.

---

## 3. The step loop

```
ProgramStory.Continue()                 — also ContinueAsync()
└─ ContinueInternal()
   ├─ start of a continue: take the carried step (§4), reset the output
   └─ loop while the output does not end in a newline and canContinue:
        ContinueSingleStep()
        ├─ Step()
        │  ├─ fetch(position)   — the chunk at the position; a body that ran
        │  │                      out pops the block stack and resumes its
        │  │                      owner at the block's resume offset
        │  ├─ onExecute(address), executedLog
        │  └─ execute(position, chunk)  — the switch over Op
        └─ returns whether the output now ends in a newline outside a capture
```

`Step` runs exactly one instruction. `execute` reads the two words at the position, moves the offset past them, and does what the opcode says; a jump adds its operand to the offset. When the offset passes the end of a chunk's code, the position moves to the next entry of the sequence. When a sequence runs out, `fetch` pops the block stack (`state.blockStack`) and resumes the owner chunk at the block row's resume offset (`B_RESUME`); when the flow's own sequence runs out, the flow ends as `Done` ends it.

An error the VM raises for an instruction's operation (a call, an index, arithmetic, a comparison: `luauRuntimeError` in `ts-vm/StoryException.ts`) takes that instruction's position from the host's `errorMessageFormatter`, as `error` does; `Step` adds it as the error leaves `execute`. A builtin's argument error carries none, as Luau's `luaL_error` does. The conformance harness installs a formatter that writes `<fixture>:<line>: `; the game and the language server install none.

The continue stops when:

- the output ends in a newline outside a capture (a line was written: `display` writes its table and then a newline),
- the story can no longer continue (`canContinue` is false: a `Done` that stops the flow, an `End`, the end of content, or choices raised),
- a `StoryException` is raised (it becomes an error that `onError` receives), or
- `pauseBeforeEvaluatingConditions` is set and the next instruction is a decision (a `JumpIfFalse` with the decision flag, or a `JumpIfKeep` with `KEEP_DECISION`; a Luau expression's `JumpIfKeep` or `JumpIfFalse` is a decision only outside a function body, `ProgramRoot.inFunction`); `pausedBeforeCondition` names its address and `pausedConditionValue` the verdict the decision reaches unforced (its condition is already on the evaluation stack, read by Luau truthiness at a Luau expression). The adapter sets it for a run with `RunOptions.decisions`, which the route planner makes, together with `simulator`, which forces the verdicts `setDecisions` gave.

What happens around the loop:

- **Declarations.** `ResetState` builds a fresh `ProgramStoryState` over a call stack of the engine's own (`CallStack.ForProgram`) and a `VariablesState`, runs every declaration chunk in `root.initialization` (`runDeclarations`), and lands the position at the start of the scene named `start` (`startSymbol`), or leaves it null when the program has no such scene.
- **Choices.** A `Choice` instruction pops its texts and, unless it is a once-only choice already visited, adds a `ProgramChoice` that holds a fork of the current thread and its entry offset (`raiseChoice`). The `Done` that ends a `choose` block's presentation carries the hold flag: it stops the flow only when a choice that chunk raised is waiting. `ChooseChoiceIndex` takes a choice, the story resumes at its entry in the thread it was raised in, and the next continue runs it. When every waiting choice is an invisible default, the engine takes the first one itself. [Section 4 of the design](../../../../docs/engine/binary-program.md#4-weaves-in-linear-code) shows a whole `choose` chunk.
- **Calls.** `Call`, `CallVar` and `CallValue` push a call stack element with a program frame beside it (`ProgramStoryState.PushFrame`; `frameOf` reads it back) and move to the function's entry; `Return` pops it and resumes the caller after its call. The adapter calls a function for its host (`call`, `callTracked`) through `EvaluateFunction`, or through `CallLuauFunctionProtected` with no step limit for a `callTracked` that is `trapped`, and a builtin that takes a function (`table.sort`'s comparator, a metamethod, `pcall`) calls it through `CallLuauFunction` or `CallLuauFunctionProtected`, a metamethod by way of `CallMetamethod`; each steps the function to its return against an output of its own (§4). `CallMetamethod` counts no visit for the handler while `EvaluateFunction` or the `__tostring` of `textTracked` runs.
- **Jumps.** `JumpSym` and `JumpVar` move to where a symbol is defined, rebuild the block stack and the frame's scopes for the target (`land`), and count the flows the jump enters ([section 5](../../../../docs/engine/binary-program.md#5-counts)). `ChoosePathString(name)` and `ChooseAddress(address)` do the same from outside.

### 3.1 Display tables

Every line of visible text the compiler lowers reaches the output through the `display` builtin (`ts-vm/StdLib.ts`), which the compiler calls with a table: `{ target?, cue?, text, pause?, extend?, glue?, continues?, inherit?, group?, open?, caption?, tags? }` (`compiler/lower/display/displayCall.ts`), `{ load }` for a `load` line, or `{ parts }` for a picked choice whose tags sit between its words (`display` joins the parts into `text` and `tags`). `display` writes the table's tags as `BeginTag` ... `EndTag` spans, then the table itself as an `ObjectValue`, then a closing `"\n"` that ends the step. Given values that are not a table, `display` joins them with spaces, builds `{ text }` from the result and goes on the same way, or, inside a capture, writes the text into the capture and no newline. `print` writes nothing to the output: it calls the host's `log` with its text and the address of the call. `warn` raises a runtime warning at the call.

Glue needs a mark on each side, and the story decides each join as it runs. A table with `glue` (a line that ends with `..`) leaves its newline waiting, as a caption does (below), and sets `ProgramStoryState.lineJoinable`; a table with `extend` (a line that ends with `..` before a `>` break) writes its newline, ending the step at the click, and sets it too. Any output that shows something clears the flag, so the offer lasts only until the next thing the run shows. `ChoosePathString`, a picked choice and a call that runs against its own output (§4) drop or suspend it. A table with `continues` (a line that begins with `..`) reads the flag before it writes anything. When it is set, `display` clears it and drops the waiting newline, so after `glue` the table joins the same step, and after `extend` it begins the step the interpreter carries on in the box. A line a divert holds open (the output has content, does not end in a newline, and no newline is waiting) is already joined, so it passes too. Otherwise `display` raises a runtime warning, "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.", and takes `continues` off the table, so the line shows as a line of its own. Inside a block body the compiler joins lines itself, and it places a `__unjoined()` builtin call, stamped with the mark, at each line that begins with a lone `..`; the call raises the same warning on that line.

Three keys change the closing newline. A table with `open` writes none: the next display call joins its line, and the step runs on until a call closes it. A table with `glue` or `caption` (a `choose` block's last caption line) leaves the newline waiting (`lineEndPending`); §4 says what happens next. The writer also sets `CALL_OPEN` on the `CallStd` of a display call whose table carries one of these three keys; the engine reads the table, not the flag.

What a step collected is read two ways:

- `currentParts` reads the step's parts (`partsOf` in `ts-vm/PartsValue.ts`): each table's `text`, in output order, beside any other text in the output, so text reads the same whether it came from a table or not, cleaned by `cleanParts` (`display/storyParts.ts`), which reads escapes in text parts and collapses spaces in them, leaving raw parts as written. `currentText` is its plain text (`plainText`: the text of its text and raw parts, without its tags and directives). A table's `text` is a `PartsValue`, which `EndString` builds when its instruction carries `STRING_RUNS` (`captureParts` in `ts-vm/evaluation.ts`): the capture's strings become text parts, a `Run` instruction's `PartMark` becomes its tag, directive or raw part, and the strings between a mark that opens a value and the one that closes it become one text part written as the value reads: `valuePart` doubles each backslash, so the escapes `cleanParts` and the player read leave a value's characters as they are. A `PartsValue` the capture holds, such as a story-text value, joins its parts where it stands. `display` reads a table handed to it with a string `text`, such as a script's own `display({ text = … })`, as a value and writes a copy whose `text` is one such part, and the table it builds from a string the same way; inside a capture the string goes in plain. `Op.Out` writes a `PartsValue` as it is, so a story-text value joins its parts into a line or a capture. It writes any other value plain inside a capture, since the capture is either a Luau string or a display table's text, whose values the compiler already wraps; outside a capture it writes the value between the marks that open and close a value. `captureString` writes a `PartsValue` as its shown text (`shownText`). A save writes a `PartsValue` and a `PartMark` as the parts they hold, so a save never names a pool entry. `currentTags` reads tag text as written.
- `currentDisplayInstructions` returns the step's tables in order. The game's interpreter (`InterpreterModule.queue` in `packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts`) builds the step's beat from them: the first table that names a `target` routes the beat, with its `cue` as the dialogue cue (`resolveCue`, which names the character by `cueCharacter` and, when the character defines a name of its own, shows that name after the cue's directive parts, a story-text name as its parts and a string name as written), and the body is the beat's parts. `InterpreterModule.parse` acts on a tag part where it stands, plays a directive part where it stands (`directiveChunk`), and reads no marks, brackets or tags in text and raw parts: the grammar is the one reader of story markup, so a string a script computes shows its characters as written, and markup a script builds at run time is a story-text literal (`` @`…` ``), whose parts the compiler made. A `kind: "text"` directive part (`CompiledDirective` with `control: "write" | "erase"`, `target`, optional `inline: true`, and optional nested `text: StoryText` built from `RunKind.DirectiveOpen`..`DirectiveClose` in `PartsBuilder`) is played by `StoryLineParser` (skipped under `<!>`): an element `write` parses its nested `StoryText` with the target's own typewriter and prefix/suffix into `Instructions.writes[target]` without speaker voice or portrait mouth spans; an `inline: true` bare `(text)` (when no layout declares the `text` fallback element) parses its nested `StoryText` with the fallback typewriter's pace and pair inside the line's box and outer pair without voice or portrait mouth spans; and `erase` records `{ tag: "text", control: "erase" }`, which presenters execute without spending a click or changing layouts. A delivery tag sets the speed, sets the pitch (`pitch`) or multiplies it (`pitch*`), waits, or hides text; the line scan keeps the open speed tags and the open pitch tags in two lists, the last of each is in force, and `</speed>` or `</pitch>` removes it; a look tag's style (the tag's `look`) is added to every character until its closing tag, and its split of a zero-delay run keeps the run's timing (`timingContinues`). On a character's line the typewriter sets how marks stress the voice, read from the typewriter of the text target or of the spoken variant: `stressPhrases` adds to each chunk's pitch the strength of each bold, italic, underlined, struck-through or yelled mark on it times that mark's `bold_pitch_scale`, `italic_pitch_scale`, `underline_pitch_scale`, `strikethrough_pitch_scale` or `yelled_pitch_scale`, multiplies the sum of that and the sentence's contour by the chunk's `pitchMultiplier`, and leaves a chunk with a set pitch as it is; the space after a run where marks end lasts `letter_pause` times the largest strength times `_pause_scale` among the ending marks (`bold_pause_scale` and its siblings, and `lilt_pause_scale` for a `~` run). A struck-through or yelled run has strength 1. A choice's parts are styled like a line. Each look style writes its own style keys; text effects — from `~~`, `::` (resolved through the typewriter's `tilde_effect` and `colon_effect`, defaulting to `"wavy"` and `"shaky"`) and `<name>text</name>` tags — are carried as data rather than CSS `animation_*` style props: `StoryLineParser` records each active effect's name and character index on the chunk, `BeatTimelineCompiler` attaches `event.effects` as `{ name, index }[]` for every defined `texteffect`, and the player runs each letter's effects from those compiled numeric definitions. A step whose tables name no target renders on the default target. A table with `pause` came from a beat a `>` break ends, and its beat waits for a click even when it has no text. A table with `extend` came from a beat whose text ends with `..` before a `>` break (`A .. >`): the interpreter keeps the box that beat shows in its state (`InterpreterState.box`), with its cue's directive parts dropped, and a step carries on in that box only when its first table has `continues`, which `display` leaves on only when the line shown before offered to join; any other step starts a new box (see DIVERGENCES.md's glue section). A glued continuation's tables name it with `group`, and the interpreter remembers each beat's routing, its target and cue, with the last `group` its tables carried. A beat that sets `inherit` takes that remembered routing only while the beat its own `group` names is the one just queued; otherwise it routes by its own table. `clearQueuedBeats` and a program update drop the remembered routing and the box.

Glue joins lines across tables as it joins text: a glued line's table joins the step the glue holds open, so one step may carry several tables.

A table's `text` is a capture of parts, built between `BeginString` and `EndString`. A tag cannot end inside a capture (`EndTag` there is taken for a choice label's tag and goes to the eval stack), so a line's tags ride the table's `tags` key instead, and an inline-glued alternator arm's tag is written by the `Tag` instruction as a runtime `Tag` object, which `EndString` (`captureString` and `captureParts`) leaves in the output.

---

## 4. How a line ends

A continue returns at the newline that ends its line ([section 6 of the design](../../../../docs/engine/binary-program.md#6-how-a-beat-ends)). The story rests just after that newline. Everything after it, whether logic, the choices, the story's end or a fallback choice, runs in the next continue, once and in order. Nothing that runs is taken back: the engine keeps no undo log, and the only bookkeeping a write carries is the write barrier that marks what changed for the next snapshot ([section 7](../../../../docs/engine/binary-program.md#7-state)).

What that means for a caller:

- A continue may complete with no text. After a line, the next continue can run through logic to the choices and raise them with no text, reach the story's end with nothing (`canContinue` false and no choices), or follow a fallback choice into the content after it. The game makes a beat of choices alone and no beat of a continue that brings nothing.
- A `choose` block's caption shows with its choices because the caption's newline waits. A line written before the block returns alone, and the choices come with the next continue.
- A function the story calls between two lines (`& tick()` after `First.`) runs in the continue that reaches it, the one after `First.`'s newline; a function interpolated into a line runs as that line is built. A host runs a story function only through `EvaluateFunction`, between continues.
- A table with `open` writes no newline, so the next display call joins its line, and the line ends where the joined line's newline is.

The waiting newline is four fields of `ProgramStoryState`:

| Field | Meaning |
| --- | --- |
| `lineEndPending` | A `glue` or `caption` table's newline has not been written yet. |
| `lineJoinable` | The line shown last offers to join a line that begins with `..` (§3.1). |
| `outputCut` | Where the first output that shows something began while a newline was waiting (`PushToOutputStream` sets it): text that is not only whitespace, a display table, a tag or a `PartMark`. |
| `carried` | The output after the cut, and whether its own line still waits, carried to the next continue (`CarryOutputPastCut`, `TakeCarriedStep`). |

If the step reaches its choices or the story's end without showing anything else, the caption completes with them. Otherwise the continue ends after the step that cut: `ContinueSingleStep` reports the line as ended, `ContinueInternal` calls `CarryOutputPastCut`, which ends the output at the cut with the waiting newline and moves the rest into `carried`, and the next continue starts from the carried output, so nothing is run twice. Carried output that already ends its line is returned by that continue without stepping. A step that leaves the story unable to continue keeps its output whole, with the newline written at the cut (`CloseOutputCut`), since no continue follows to carry it to.

`ChoosePathString` and `ChooseAddress` drop a waiting line end and a carried step (`DiscardLineEnd`), since what they would show belongs to the path the host leaves, and so does `ForceEnd`, which `ResetCallstack` and an `End` reach. A call that runs a story function against an output of its own (`EvaluateFunction`, and `CallLuauFunction` and `CallLuauFunctionProtected`, which the builtins that take a function use) suspends all four fields while it runs and restores them after (`SuspendLineEnd`, `ResumeLineEnd`), since what it shows never reaches the story's steps.

---

## 5. The state

`ProgramStoryState` is what a continue reads and writes. Its parts:

- **Position.** `position` is a sequence, an entry in it and an offset into that entry's code (`ProgramPosition`). `blockStack` lists the blocks the position is inside, outermost first, each as the owner's sequence, entry and block index (`BlockEntry`). The block stack is derived from the position through the root's tables (`blockStackOf`) and is never saved.
- **Frames and threads.** The call stack is `ts-vm/CallStack.ts`'s, made by `CallStack.ForProgram`; each element holds a frame's scopes of temporaries and its open upvalues, and `frameOf(element)` gives the program frame beside it (`ProgramFrame`: where it returns to, the caller's block stack and the symbol it runs). A thread forks with `ForkThread` (the `Thread` instruction) and with each choice (`ForkChoiceThread`).
- **Eval stack and output.** `evaluationStack` holds operands; `outputStream` holds the step's text, tables, tags and capture markers. The output rules are the object engine's, carried over: a newline is not repeated, does not open a line, and is dropped inside a function until the function shows something (`PushToOutputStreamIndividual`); a function's trailing whitespace is trimmed when it returns (`TrimWhitespaceFromFunctionEnd`).
- **The waiting line end.** The four fields of §4.
- **Counts.** `visits` (`Uint32Array`) and `turns` (`Int32Array`), indexed by each counted symbol's dense count id ([section 5](../../../../docs/engine/binary-program.md#5-counts)). `Visit` raises a count; `GetCount`, `CountOf` and `VisitIndex` read one.
- **Choices.** `generatedChoices`, read as `currentChoices`.
- **Globals.** `variablesState`, the value layer's `VariablesState`.
- **Bookkeeping.** `currentTurnIndex`, `storySeed`, `previousRandom`, `didSafeExit`, `previousAddress` (the address of the instruction that ran last) and the errors and warnings of the continue in progress.

Snapshots of this state (whole keyframes and deltas, for route search nodes, checkpoints and rewind) are `ts-vm/ProgramSnapshots.ts`; durable saves, which name positions by the source rather than by address, are `ts-vm/ProgramSave.ts`. The design for both is [section 7](../../../../docs/engine/binary-program.md#7-state) and [section 8](../../../../docs/engine/binary-program.md#8-addresses).

---

## 6. Variables and scopes

**Reading.** `GetVar name` calls `readVariable` (`ts-vm/evaluation.ts`), which tries in order:

1. `VariablesState.GetVariableWithName(name)`: the current frame's temporaries, innermost scope first, then the globals. Locals shadow globals for reads and writes alike.
2. A dotted name (`hero.hp`) when no variable has that whole name: the first segment as a variable, then each later segment as a key, through `ObjectValue` entries and the `__index` chain. Indexing nil, a number or a function on the way raises Luau's "attempt to index nil with 'hp'" or its like, which `pcall` can trap; a missing last member is nil. `_G.x` reads the global `x` past any local of that name.
3. A flow or function of that name, as a function value (`FlowValueNamed`), so `local f = double` works.
4. A standard library function of that name, as a marker value.
5. Otherwise nil. An undefined name is nil, not a runtime warning.

**Writing.** `SetVar name` pops a value and assigns it through `VariablesState.Assign`. Its flags (`program/ProgramInstructions.ts`) say how: `SET_DECLARE` declares the name in the current scope (a `local`, a parameter), `SET_GLOBAL` with it declares a global (a `store` or `const` in the declaration sequence), `SET_VARARGS` keeps a multiple value whole for `...`, and `SET_INITIALIZE` marks the assignment that completes a self-recursive `local function`. Without the declare flag the write goes to the innermost temporary of that name, or to the global when no temporary has it. A write to a member (`hero.hp = 5`) is `GetVar hero; Str "hp"; ...; StoreIndex`, never a `SetVar` of a dotted name.

**Scopes.** Each call stack element has `temporaryScopes`, a stack of `Map`s. `BeginScope` pushes one (`Element.PushScope`); `EndScope` pops one (`PopScope`, which never pops the frame's outermost scope) and closes the upvalues bound in it. The writer brackets every scoped body with them: an `if` branch, each pass of a loop and its hidden variables, a `do` block (the lowerers wrap such bodies in `wrapInScope`). The scope depth at any position follows from the flows it is in, the block stack and the chunk's own `BeginScope`/`EndScope` count, which is how a jump or a restored snapshot rebuilds the scopes a frame holds ([section 1, Blocks and sequences](../../../../docs/engine/binary-program.md#blocks-and-sequences)).

**Flow scopes.** Outside a function's body, a scene holds one scope above the frame's outermost, and a branch holds its scene's and one of its own nested in it (`flowScopesOf`, `ts-vm/ProgramStoryState.ts`). No instruction opens them: the engine opens them as it lands in the flow (`ProgramStory.land`). A flow's parameters and its `local`s are bound there, so they belong to that flow; a script's top level holds declarations only, so no line of it binds a name in the frame's outermost scope. A jump to a label of the flow it stands in keeps the flow's scopes (`keptFlowScopes`). A divert to a scene, to a branch of another scene, or to anywhere in another flow, closes them and opens fresh ones, so what the flow declared before is nil there. A divert from a scene or one of its branches to a branch of that scene, or to a label in one, keeps the scene's scope and opens a fresh one for the branch, and a divert from one of its branches to a label in the scene's own body keeps the scene's scope and closes the branch's; a thread to such a target does not. A tunnel's frame, a thread and a scene or branch a host evaluates (`EvaluateFunction`, through `enter`) open fresh flow scopes as they land. A tunnel from a scene or one of its branches into a branch of that scene, to a label in one or to a label in the scene's own body, then binds each name of the caller's scene scope in the new frame's scene scope as a cell on the caller's binding (`shareSceneScope`), so the branch reads and writes the scene's values and a save keeps them shared. When a load restarts a flow whose parameters changed, the frame's scopes are cut to the flow's start and the parameters are bound in the flow's own scope.

---

## 7. Functions, calls and operators

**Functions.** A function declared at the top level is a flow; one written inside a statement is a function-body block of that statement's chunk, exported under an anonymous symbol. Either way the entry code binds the parameters with `SetVar` (declare flag, last parameter first) and enters the body (`EnterBlock`). A function value is a `SymbolValue` (`ts-vm/Value.ts`); a closure is a table holding `__closure_fn` (the symbol value), `__closure_upvals` and `__closure_user_arity`, which `MakeClosure` builds from the symbol value and the captured variable pointers that the code before it pushed ([section 10](../../../../docs/engine/binary-program.md#10-function-values)).

**Calls.** The call site pushes its arguments, then:

- `Call symbol/argc` calls a function the compiler resolved. `arrangeArgsFor` arranges the `argc` arguments as Luau passes them: a last multiple value spreads, a call that returned nothing gives nothing, the surplus is dropped, missing parameters are nil, and a variadic function's extras are packed for its `...`.
- `CallVar name/argc` calls what a variable held before the call's arguments ran, which a `GetVar` left beneath them: a function value, a closure, a builtin, a builtin iterator, or a table with `__call` (`callVariableTarget`).
- `CallValue argc` takes the callee from the stack, for a call on an expression's value (`callValueAsFunction`): from beneath the arguments, or from the top for a method, which is looked up after the arguments.
- `CallStd name/arity` calls a state-aware builtin from `ts-vm/StdLib.ts` with the story itself (`callStd`).

**Discarded results.** A statement that calls only for the effect (`& heal(2)` in a scene, `heal(2)` inside a function body) discards the result: `Pop` after a `Call`, `CallVar` or `CallValue`, or the `CALL_DISCARD` flag on a `CallStd`. At every statement boundary the eval stack is back at the height the frame was pushed with.

**Operators.** `Native op/arity` pops the operands and pushes the result of `callNativeFunction` (`ts-vm/evaluation.ts`), which dispatches a metamethod of a table operand (`__add`, `__eq`, `__concat` and the rest) or a global that replaced a standard library namespace, and otherwise `NativeFunctionCall.Call`. Its semantics follow Luau:

- `and` and `or` return one of their operands by Luau truthiness (only nil and false are falsy); `not` returns a boolean by the same rule. The compiler short-circuits `and` and `or` with `JumpIfKeep`.
- `..` concatenates strings and numbers (numbers formatted as Luau formats them); any other operand raises "attempt to concatenate ...".
- `==` and `~=` with a nil operand compare nil-ness, and operands of two different Luau types are never equal and never converted (`1 == "1"` is false, `{} ~= "x"` is true). The comparison metamethods (`__eq`, `__lt`, `__le`) run only between operands of one Luau type, so a table and a userdata sharing handlers are unequal and do not order.
- Arithmetic takes numbers and strings; a boolean, nil, table, function or userdata operand raises Luau's message: "attempt to perform arithmetic (add) on boolean and number". A comparison takes two numbers or two strings; any other pair, two booleans included, raises "attempt to compare number < string" (Luau runs `a > b` as `b < a` and names the operands in that order).
- Arithmetic converts a numeric string operand (`"2" + 3`); a non-numeric string raises the same arithmetic error.
- Otherwise the operands, now of one Luau type, are coerced to the highest `ValueType` among them (an int and a float make floats) and the operation registered for that type runs: `AddIntBinaryOp`, `AddFloatBinaryOp`, `AddStringBinaryOp`, `AddObjectUnaryOp` and the like, in `GenerateNativeFunctionsIfNecessary`. `#` (`LEN`) is registered for strings and tables.

**Methods.** `obj:method(args)` lowers to a call with `obj` as the first argument. A builtin method (`__method_<name>`) dispatches on the receiver's type in `ts-vm/MethodDispatch.ts`; a `define`'s method dispatches through the table's `__index` chain like any other member.

---

## 8. Tables

A table is an `ObjectValue` (`ts-vm/Value.ts`), which wraps a `Map<string, AbstractValue>` with a metatable slot and a frozen flag.

- `MakeTable pairs` pops the keys and values a table literal pushed and builds the table (`tableFromPairs`). A list entry's position and a constant numeric key are pushed as numbers, which the map keys by their text. With the spread flag, which a constructor that ends with an entry without a key sets, the last value's multiple values fill the integer keys from the last key on; otherwise a multiple value gives its first.
- `Index` pops a key and a base and pushes the member (`indexValue`): a key present in the map is returned directly, and a miss goes through `__index`. A string base is indexed by character, from 1.
- `StoreIndex` pops a value, a key and a base and writes the member in place (`storeIndex`), through `__newindex` on a miss (a key absent from a frozen table included), and refuses a raw write to a frozen table.
- The same `Map` is shared by every variable that holds the table, so a write through one is seen through all of them, as in Luau.
- A save writes each table once and refers to it again by id (`objid` and `objref` in `ts-vm/JsonSerialisation.ts`), so aliasing, cycles and a `define`'s class table survive a load.

**Blocks in a definition.** A block that a definition writes has the fields that it writes, and every other field from the same block of its `as` parent and its kind, at every level (`ts-vm/definitionBlocks.ts`). `define`, `override` and `replace` follow one rule, for `stats { … }` and for `stats = { … }`, whatever the order of the definitions in the script.

- A block keeps the table that holds it and the name of its field in its metatable, and a read of a field that it does not hold looks at the block of that name in what the holder inherits from. So it reads the kind's fields as they are now, unless the property is a `store`, whose fields are copied at the start. A write goes into the block itself and changes neither the kind's block nor a parent's. `getmetatable` gives nil for a block, and `rawget`, `next`, `pairs` and the table methods read the inherited fields too. `:concat` writes every field of a block in its list, and writes `{...}` for a table that it meets again through an inherited field. `setmetatable` with a table ends the block: it keeps the fields that it has at that moment as its own, and the blocks inside it go on reading what they read before. `setmetatable(block, nil)` changes nothing.
- A list, and any other value, takes the place of what was there.
- Only a table that the script writes out in that place is a block: `stats { … }`, `stats = { … }`, and a table inside the one that is given to `new`, at every level. The compiler marks its `MakeTable` (`TABLE_WRITTEN`, `ObjectExpression.withTablesInPlace`). A list is not a block, and neither is a table that is an item of a list. In a definition inside a function, a block that reads one of the function's locals is stored when its line runs, and is filled then (`inheritStored`).
- A table that comes from a variable, from a function's result or from another definition's block is that very table, and so is each table inside it. Nothing is filled in and nothing is copied, as in Luau, so `define quest.main { log = shared }` and `shared` name one table. An assignment while the story runs puts exactly that table there too.
- An `override` that gives a table from a variable to a definition with a block of its own merges a copy of that table, and `override soldier.kim { held { edge = mine } }` does so when the definition that `held` holds has an `edge` of its own. Where only the kind has the block, the property holds `mine` itself. An `override` that writes a block for a definition whose own value came from a variable changes a copy of that value, without the kind's other fields: after `define item.axe { stats = mine }` and `override item.axe { stats { strength = 4 } }`, `item.axe.stats` has the fields of `mine` and that `strength`, and `mine` is as it was.
- The story holds only those values of a `style` that read a variable. A style written `as` another is declared there even when it has none, so that it takes the ones its parent has; the values that are constants come from the compiled styles, where the parent is already filled in (`compiler/context/styleOrigins.ts`). The compiler also keeps the place where each property of such a definition was written (`compiler/context/writtenPlaces.ts`), so a value that only the story holds is laid in its place among the constants. A block that an `override` writes in a style that the story holds is that style's own, also when the block is empty or has only constants, so a write to it does not reach the kind's block. The game shows a style's own value over its kind's at every level, whether each of them is a constant or reads a variable (`compiler/context/declaredStyles.ts`), and a table that came from a variable gets none of the kind's fields there either. The values that the kind gives every style (`override style { … }`) are written into the rule of each style, never as a rule of their own: into the built-in style sheet for a style that has built-in values, so that those values and the author's rank above them in every state, and into the author's sheet for any other style.
- A block for a property that holds a definition, as `held { power = 9 }` where the kind has `held = weapon.axe`, is that definition with the block's fields changed. It is not equal to `weapon.axe`, and its `$type` and `$name` are that definition's. When the kind's property is given another definition while the story runs, the block follows it. A `store` property, and a definition that has a `held` of its own, keep the definition they started with.
- A definition that does not write the block shares its kind's, so a write through it changes the kind's.

Sparkdown has no ink `LIST`: tables replace it, and a `LIST` declaration is a compile error ([section 9](../../../../docs/engine/binary-program.md#9-the-surfaces)).

---

## 9. Where each Sparkdown extension lives now

The object engine carried these as control commands and special cases in its interpreter loop. On the program engine:

| Extension | Where it lives now |
| --- | --- |
| Tables (`ObjectValue`) | `ObjectValue` in `ts-vm/Value.ts`; built by `MakeTable`, read by `Index`, written by `StoreIndex`, through `tableFromPairs`, `indexValue` and `storeIndex` in `ts-vm/evaluation.ts` (§8) |
| Dotted property access (`t.value`) | Reads: `GetVar` with the dotted name, walked by `readVariable` (§6). Writes: `StoreIndex` on the base and the last key |
| `store` / `local` / `const` scopes | `SetVar` flags (§6). `store` and `const` are chunks of the declaration sequence that `runDeclarations` runs; a constant is a global, and `VariablesState.constantNames` keeps a save from overwriting it on load. `local` is a temporary of the current scope |
| `&` discard calls | `Pop` after the call, or `CALL_DISCARD` on `CallStd` (§7) |
| `define` | Every define lowers (`compiler/lower/lowerers/lowerLuauDefine.ts`) to a global table that a declaration chunk builds at story start through the `__def` builtin (`ts-vm/StdLib.ts`), which chains `__index` to the parent type's table; methods are closures with an implicit `self`, and `new T(...)` calls the `__new` builtin. A typed define (`as T`) is also a compile-time record (`program/StructDefinition.ts`), read through `ProgramStory.structDefinitions` (`root.tables`) |
| CLDR plurals | `plural(n) \| one => ... \| other => ...` lowers to a match on `plural.category(n)`, which also takes each number that names an option, as in `plural(n) \| 1 => ...`, and returns `n` when it equals one, so that option is chosen before the category's. It is a builtin in `ts-vm/StdLib.ts` that reads `lang.current` (English when unset) and calls `getPluralCategory` in `ts-vm/PluralRules.ts` |
| Display tables | The `display` builtin in `ts-vm/StdLib.ts`; read back by `ProgramStoryState.currentDisplayInstructions` and `currentParts` (§3.1) |
| Line ends and glue | `lineEndPending`, `lineJoinable`, `outputCut` and `carried` on `ProgramStoryState`, and `ContinueInternal` (§4) |
| Functions | Flows and function-body blocks, `Call`/`CallVar`/`CallValue`/`Return` in `ProgramStory.execute`, argument arrangement in `ts-vm/evaluation.ts` (§7) |

---

## 10. Adding an instruction (worked example)

Most new behaviour needs no new instruction: a builtin in `ts-vm/StdLib.ts` called through `CallStd`, or a native function in `ts-vm/NativeFunctionCall.ts` called through `Native`, reaches the engine with no change to it. Add an instruction only when no builtin can do the work, and record it in [section 3 of the design](../../../../docs/engine/binary-program.md#3-the-instruction-set). Suppose a new instruction `MyOp` pops two values and pushes a result:

1. **Define the opcode** in `Op` (`program/ProgramInstructions.ts`) with the next free number and a comment saying what it does to the eval stack. `OP_NAMES` derives its name from `Op`. Define any flags it reads beside the others.
2. **Emit it** from the parsed class's `EmitProgram` (under `inkjs/compiler/Parser/ParsedHierarchy/`), through `ProgramEmitter.emit(Op.MyOp, arg, aux, flags)`. `StorePropertyAssignment.EmitProgram` is a short example: it emits the base, the key and the value, then `StoreIndex`.
3. **Run it** in `ProgramStory.execute`, the `switch (opOf(w0))`:

   ```typescript
   case Op.MyOp: {
     const b = state.PopEvaluationStack();
     const a = state.PopEvaluationStack();
     state.PushEvaluationStack(/* ... */);
     break;
   }
   ```

   An instruction the switch does not know raises "unknown instruction".
4. **Describe it** in `describeInstruction` (`program/BinaryProgramWriter.ts`) when its operand should print as more than its opcode name, so listings and tests read it.
5. **Check what else reads instructions.** An instruction that writes keyed state (a count, a global, a table, an upvalue cell) has to go through the write barrier ([section 7, The write barrier](../../../../docs/engine/binary-program.md#the-write-barrier)); one that jumps or opens scopes has to keep the scope count the design describes; one that is a decision needs the decision flag that `pausesAt` reads.
6. **Test it** end to end: a script that uses it, its listing, and the beats it shows (§11), through `/write-regression-test`.

---

## 11. Debugging the runtime

### 11.1 Listing a program

```typescript
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { compileScript } from "./programHarness"; // test/program/

const root = compileScript(source).program.chunks!;
const reader = new BinaryProgramReader(root);
console.log(reader.listing(root.flowNamed("start")!).join("\n"));
```

prints a flow's statements as in §2, with each block's body under it. `flowListings` and `programListing` (`test/programListing.ts`) give every flow's instructions, and the declarations', as lists of strings a test can search. If the listing is wrong, the bug is in lowering or emitting; if it is right and the run is wrong, it is in the engine or the value layer. A compile that holds a construct the writer has no emit path for makes no program (`program.chunks` is absent) and reports the construct at its statement's line (`compiler/story/unsupportedConstructMessage.ts`).

### 11.2 Running a story in a test

`compileScript` and `storyBeats` / `storyRun` (`test/program/programHarness.ts`) compile a script and run it from its start: each beat's text, tags and display tables, the errors with their type, and the menus with the choice taken at each. `testCompiler` and `testStory` (`test/engineUnderTest.ts`) serve the ink fixtures ported as tests, which declare `external` functions: a test-only adapter rewrites each `external` line into a Sparkdown function that calls a test builtin, and `TestProgramStory.BindExternalFunction` supplies the JavaScript behind it. The engine itself has no external functions, and a compile outside the tests reports an `external` declaration as an error. Run test files only through `node scripts/test-suite.mjs run packages/sparkdown <test-file> --wait <seconds>`, from the repository root.

### 11.3 Tracing instructions

`traceSteps(story)` (`test/program/programTrace.ts`) runs a story one instruction at a time and returns, for each, the instruction as text with the eval stack, the output, the scopes and the block depth it left:

```
{"op":"GetVar gold","stack":["\"target\"","\"action\"","\"text\"","3"],...}
{"op":"Call \"double\"/1",...}
{"op":"SetVar n flags 1",...,"scopes":[{"n":"3"}],"blocks":0}
{"op":"EnterBlock 0",...,"blocks":1}
```

A step trace does not reset the output between lines as a continue does, so read it for the stack and the scopes rather than for line breaks. In a running game, the `executed` of a run's result holds each instruction's address, and `root.locationOf(address)` turns one into its script and range. The VM's `frames(thread)` gives the call frames as the debugger shows them: `name` is readable (a function the compiler named shows as `<anonymous>`), and `scope` is the label the program holds, which keeps two anonymous functions apart.

### 11.4 Common runtime symptoms

| Symptom | Likely cause |
| --- | --- |
| "The compile built no statement chunks" in a test, or the game keeps running the old program | The compile has an error, or a construct the writer has no emit path for (§11.1). Read `program.diagnostics`. |
| `Divert target not found.` | A `Call` or jump names a symbol the root does not define. The compile reports `target not found` for the same reference. |
| `attempt to index nil with 'x'` | A dotted read, `Index` or store reached nil before its last segment (§6). Check the value at each segment. |
| A value reads as nil | The name is undefined at that point (undefined names are nil, §6), or a local in an inner scope shadowed it, or the scope that declared it was closed. |
| A continue never returns, or a test hits `StepLimitExceeded` | A loop or recursion with no exit. `stepLimit` bounds a run's instructions. |
| Text doubled, joined or split wrongly | The display tables' flags (§3.1, §4), or the lowering. Compare the listing's `display` tables with what the source asks for. |

---

## 12. What's intentionally different from inkjs

See [`DIVERGENCES.md`](./DIVERGENCES.md) for the full list. The ones a reader of the engine meets first:

- **Property access on tables**: `obj.field` reads through `readVariable`'s dotted walk (§6).
- **`store` / `local` / `const`** in place of ink's `VAR` / `~ temp` / `CONST`.
- **`&` discard calls** in place of `~ fn(args)`.
- **Tables** in place of ink's `LIST`.
- **`define`** for records and classes.
- **Plural categories via CLDR**: `plural.category(n)` reads `lang.current`.
- **No external functions**: a host binds no function into a story; the program has no instruction for one ([section 3](../../../../docs/engine/binary-program.md#what-the-parsed-hierarchy-emits)).

If a runtime behaviour does not match ink's, check DIVERGENCES.md before treating it as a bug.

---

## 13. Pitfalls

- **Calling `SetGlobal` where `VariablesState.Assign` was meant.** `Assign` decides between a temporary and a global as a `SetVar` does; `SetGlobal` writes the global unconditionally.
- **Mutating a table read from a variable when a copy was meant.** Reads return the same `ObjectValue`, so an in-place write is seen by every variable that holds it (§8).
- **Leaving a value on the eval stack at the end of a statement.** A statement that discards a call's result must `Pop` it or set `CALL_DISCARD`; the engine relies on the stack being at the frame's height at every statement boundary.
- **Reading a block's body as part of its owner.** A body is a sequence of its own chunks; the owner's code only says `EnterBlock k`. Look up the body with `root.body(chunk, k)`.
- **Comparing addresses across compiles.** An address names a chunk id, and a statement emitted again gets a new id. Use `locationOf` to name a position for a person, and the saved form ([section 8](../../../../docs/engine/binary-program.md#8-addresses)) for anything that outlives the program.

---

## 14. Useful files to read

- `ts-vm/ProgramStory.ts`: `ContinueInternal`, `ContinueSingleStep`, `Step`, `fetch` and `execute`. Most engine behaviour lives here.
- `ts-vm/ProgramStoryState.ts`: the output (`PushToOutputStream`, `outputStreamEndsInNewline`), the waiting line end and the carried step, the counts and the choices.
- `program/ProgramInstructions.ts`: every opcode with a comment.
- `ts-vm/evaluation.ts`: what the instructions do to values.
- `ts-vm/VariablesState.ts`: `Assign`, `SetGlobal`, `GetVariableWithName`.
- `ts-vm/NativeFunctionCall.ts`: operator implementations.
- `ts-vm/Value.ts`: the value classes.
- `ts-vm/StdLib.ts`: the builtins, `display` among them.
- `test/program/programHarness.ts` and `test/program/programTrace.ts`: compiling, running and tracing a script in a test.
