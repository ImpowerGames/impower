# Interpreter module architecture

This document specifies the decomposition of the Spark engine's interpreter module (`InterpreterModule` and its four pure collaborators under `packages/spark-engine/src/game/modules/interpreter/`), delivered by I-3474 under parent umbrella I-3473 alongside the ESLint size and complexity limits of I-3461.

`packages/spark-engine/test/interpreter/interpreterArchitecture.test.ts` and `test/eslint.config.test.mjs` hold this document to the source tree and `eslint.config.js`: every collaborator path listed here must exist, stay under the size and complexity ceilings, and obey the upward, pure-collaborator and reverse import boundaries.

## Overview

The interpreter transforms authored story beats into deterministic `Instructions` timelines queued in `InterpreterState`. A beat arrives as plain data: display tables, the line's content and each choice as `StoryText` (`text`, `raw`, `tag` and `directive` parts from `packages/sparkdown/src/vm/StoryPart.ts`), and a routed cue as a `StoryCue` (`name`, `speaker?`, `parenthetical?`, `variant?`). Tags and directives are already read at compile time; the interpreter acts on `tag` and `directive` parts where they stand and reads no marks, `[[...]]`, `((...))` or `<tags>` in text. All line scanning, cue resolution, box continuation, routing inheritance, prosody/syllable timing, and synth tone encoding run inside four pure, host-portable collaborators that import neither `Game`, `Module`, `Connection`, nor `AssetModule`. `InterpreterModule` acts strictly as a thin `Module` coordinator facade that wires the pipeline to `Module` lifecycle hooks and forwards noticed assets through a narrow `AssetNoticePort`.

```mermaid
flowchart TD
  IM["InterpreterModule.ts: Thin Module facade and AssetNoticePort forwarder"]
  BQS["BeatQueueStore: Pure InterpreterState buffer, box continuation, routing inheritance, merge"]
  SLP["StoryLineParser: Pure display-run scanner returning Phrase[] + noticed assets"]
  BTC["BeatTimelineCompiler: Pure prosody, syllable timing, synth tone encoding, Instructions builder"]
  ICV["InterpreterContextView: Read-only character cue, typewriter, synth and presence-hold lookup"]

  IM --> BQS
  IM --> SLP
  IM --> BTC
  IM --> ICV
  BQS --> SLP
  BQS --> BTC
  BQS --> ICV
  SLP --> ICV
  BTC --> ICV
```

## Collaborators

| Collaborator | Path | Owned state and responsibilities |
| --- | --- | --- |
| `InterpreterContextView` | `packages/spark-engine/src/game/modules/interpreter/context/InterpreterContextView.ts` | Owns `_characterNames`, `_targetPrefixMap`, and `_matcherCache`; encapsulates `setup`, `resolveCue` (a `StoryCue` in, a `Cue` whose `name` and `parenthetical` are `StoryText` out), `lookupContextValue`, `lookupContextValueName`, `typewriterFor`, `getMatcher`, `getMinSynthDuration`, `layoutEnd`, and `pictureHold` over a read-only `InterpreterContextSource` (`context`, `sparkle`, `presenting`). |
| `BeatQueueStore` | `packages/spark-engine/src/game/modules/interpreter/queue/BeatQueueStore.ts` | Pure reducer over `InterpreterState` (`buffer`, `box`, `routing`); owns `merge`, `joinLayoutBefore`, `describeBeat`, `appendBeat` (taking a typed `AppendBeatOptions` record), `queueBeat`, `plainText`, `shouldFlush`, `requeue`, `flush`, `holdUnplayed`, and `clearQueuedBeats`. In a game that plays no transitions, `holdUnplayed` times a flushed beat's layout `wait` once, for the longest motion any layout on the line would play. `queueBeat` takes the beat's content and choices as `StoryText` and reads a routed table's `cue` as a `StoryCue`; routing remembers that cue. The carried box (`ShownBox`) keeps the parts already shown, and a continuing beat parses once with those parts passed as the `shown` option, so `extended` counts the shown text events. `plainText` parses with `playsDirectives: false`. |
| `StoryLineParser` | `packages/spark-engine/src/game/modules/interpreter/parse/StoryLineParser.ts` | Pure reader of `StoryText` lines: acts on `tag` parts and plays `directive` parts where they stand, and reads text as written. With `playsDirectives: false` it plays no directive; with `shown` it scans the shown parts first, marks their chunks `shown` and plays none of their directives. Builds `Chunk` and `Phrase` streams and returns `{ phrases, noticedImages, noticedAudio, shownEvents? }` as plain data with zero `Game` or `AssetModule` calls. |
| `BeatTimelineCompiler` | `packages/spark-engine/src/game/modules/interpreter/timeline/BeatTimelineCompiler.ts` | Pure timeline compiler converting `Phrase[]` into `Instructions` across `applyPunctuationAndProsody`, `emitTextAndSpeech`, `emitDirectiveInstructions`, and `emitTypewriterSynth`. A `shown` chunk takes no time, is not voiced, sounds no syllable and does not fade in. |
| `InterpreterModule` | `packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts` | Thin `Module` facade preserving `InterpreterConfig`, `InterpreterState`, `Cue`, `ShownBox`, `InterpreterMessageMap`, and all public methods (`queue`, `parse` and `plainText` take `StoryText`) and `packages/spark-engine/src/game/modules/interpreter/index.ts` exports while forwarding `noticedImages` and `noticedAudio` via `AssetNoticePort`. |

Supporting helpers and utilities under `packages/spark-engine/src/game/modules/interpreter/parse/storyLineTokens.ts`, `packages/spark-engine/src/game/modules/interpreter/classes/helpers/Matcher.ts`, `packages/spark-engine/src/game/modules/interpreter/utils/getSyllableLength.ts`, `packages/spark-engine/src/game/modules/interpreter/utils/getStressMatch.ts`, and `packages/spark-engine/src/game/modules/interpreter/utils/stressPhrases.ts` remain pure leaf utilities.

`packages/spark-engine/src/game/modules/interpreter/queue/QueueCopies.ts` copies the queue for `InterpreterModule`. It owns `_copies`: a waiting beat is copied once, and that copy is used again until one of the beat's fields changes. The last beat, and a beat with layout events, are copied each time, because they may still be edited. Checkpoints share these copies as a held part (`heldQueue`), and so does the copy of the queue that `GameSaveStore` writes while the story stands at a menu or a pause.

## Asset noticing boundary

During line scanning, `StoryLineParser` never reaches into `Game` or `AssetModule`. Instead:

1. Non-`hide` image directives push their asset names onto `noticedImages`, and cutscene `play` directives push their video target onto `noticedImages`.
2. `play` and `queue` audio directives push their asset names onto `noticedAudio`. A directive the parser does not play (under `playsDirectives: false` or inside `shown` runs) notices nothing.
3. `StoryLineParser.parse` returns `{ phrases, noticedImages, noticedAudio }` as plain data.
4. `InterpreterModule.parse` forwards non-empty `noticedImages` and `noticedAudio` lists through `AssetNoticePort` to `this._game.module?.assets?.notice(...)` before compiling the phrases into `Instructions`, and sets the result's `extended` count from `shownEvents` when the parse was given `shown` runs.

## Enforced ESLint boundaries and ceilings

`eslint.config.js` enforces three rulesets across the interpreter directory (with `--no-inline-config`, so inline disable comments cannot bypass any rule):

1. **Size and complexity ceilings** on `packages/spark-engine/src/game/modules/interpreter/**/*.ts`:
   - `max-lines`: `900` (skipping blank lines and comments)
   - `max-lines-per-function`: `100` (skipping blank lines and comments)
   - `complexity`: `25`
   - `max-params`: `7`
2. **Upward and pure-collaborator isolation** on `packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline}/**`:
   - Forbids every static and dynamic import form (`importFormSyntax`) targeting `InterpreterModule`, `Game`, `Module`, `Connection`, `AssetModule`, sibling `*Module` classes, `SynthBuffer`, `ToneSampleCache`, or `core/classes/messages/*`.
3. **Coordinator facade reverse boundary** on `packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts`:
   - Forbids direct imports of `@impower/sparkdown/src/display/*`, `readDirective`, or `readCue`, ensuring display tag scanning, directive parsing, and cue resolution stay inside the collaborators rather than regrowing in the facade.
