# Interpreter module architecture

This document specifies the decomposition of the Spark engine's interpreter module (`InterpreterModule` and its four pure collaborators under `packages/spark-engine/src/game/modules/interpreter/`), delivered by I-3474 under parent umbrella I-3473 alongside the ESLint size and complexity limits of I-3461.

`packages/spark-engine/test/interpreter/interpreterArchitecture.test.ts` and `test/eslint.config.test.mjs` hold this document to the source tree and `eslint.config.js`: every collaborator path listed here must exist, stay under the size and complexity ceilings, and obey the upward, pure-collaborator and reverse import boundaries.

## Overview

The interpreter transforms authored story beats (display tables, styled line text, inline tags, `[[...]]` / `((...))` directives, and choices) into deterministic `Instructions` timelines queued in `InterpreterState`. All line scanning, cue resolution, box continuation, routing inheritance, prosody/syllable timing, and synth tone encoding run inside four pure, host-portable collaborators that import neither `Game`, `Module`, `Connection`, nor `AssetModule`. `InterpreterModule` acts strictly as a thin `Module` coordinator facade that wires the pipeline to `Module` lifecycle hooks and forwards noticed assets through a narrow `AssetNoticePort`.

```mermaid
flowchart TD
  IM["InterpreterModule.ts: Thin Module facade and AssetNoticePort forwarder"]
  BQS["BeatQueueStore: Pure InterpreterState buffer, box continuation, routing inheritance, merge"]
  SLP["StoryLineParser: Pure tag, style-mark and directive scanner returning Phrase[] + noticed assets"]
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
| `InterpreterContextView` | `packages/spark-engine/src/game/modules/interpreter/context/InterpreterContextView.ts` | Owns `_characterNames`, `_targetPrefixMap`, and `_matcherCache`; encapsulates `setup`, `resolveCue`, `lookupContextValue`, `lookupContextValueName`, `typewriterFor`, `getMatcher`, `getMinSynthDuration`, `screenHold`, and `pictureHold` over a read-only `InterpreterContextSource` (`context`, `sparkle`, `presenting`). |
| `BeatQueueStore` | `packages/spark-engine/src/game/modules/interpreter/queue/BeatQueueStore.ts` | Pure reducer over `InterpreterState` (`buffer`, `box`, `routing`); owns `merge`, `joinLayoutBefore`, `liftParenthetical`, `describeBeat`, `appendBeat` (taking a typed `AppendBeatOptions` record), `queueBeat`, `shouldFlush`, `requeue`, `flush`, and `clearQueuedBeats`. |
| `StoryLineParser` | `packages/spark-engine/src/game/modules/interpreter/parse/StoryLineParser.ts` | Pure character, tag, scanned-mark, and `[[...]]` / `((...))` directive scanner; builds `Chunk` and `Phrase` streams and returns `{ phrases, noticedImages, noticedAudio }` as plain data with zero `Game` or `AssetModule` calls. |
| `BeatTimelineCompiler` | `packages/spark-engine/src/game/modules/interpreter/timeline/BeatTimelineCompiler.ts` | Pure timeline compiler converting `Phrase[]` into `Instructions` across `applyPunctuationAndProsody`, `emitTextAndSpeech`, `emitDirectiveInstructions`, and `emitTypewriterSynth`. |
| `InterpreterModule` | `packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts` | Thin `Module` facade preserving `InterpreterConfig`, `InterpreterState`, `Cue`, `ShownBox`, `InterpreterMessageMap`, and all public methods and `packages/spark-engine/src/game/modules/interpreter/index.ts` exports while forwarding `noticedImages` and `noticedAudio` via `AssetNoticePort`. |

Supporting helpers and utilities under `packages/spark-engine/src/game/modules/interpreter/parse/storyLineTokens.ts`, `packages/spark-engine/src/game/modules/interpreter/classes/helpers/Matcher.ts`, `packages/spark-engine/src/game/modules/interpreter/utils/getSyllableLength.ts`, `packages/spark-engine/src/game/modules/interpreter/utils/getStressMatch.ts`, and `packages/spark-engine/src/game/modules/interpreter/utils/stressPhrases.ts` remain pure leaf utilities.

## Asset noticing boundary

During line scanning, `StoryLineParser` never reaches into `Game` or `AssetModule`. Instead:

1. Non-`hide` image directives push their asset names onto `noticedImages`, and cutscene `play` directives push their video target onto `noticedImages`.
2. `play` and `queue` audio directives push their asset names onto `noticedAudio`.
3. `StoryLineParser.parse` returns `{ phrases, noticedImages, noticedAudio }` as plain data.
4. `InterpreterModule.parse` forwards non-empty `noticedImages` and `noticedAudio` lists through `AssetNoticePort` to `this._game.module?.assets?.notice(...)` before compiling the phrases into `Instructions`.

## Enforced ESLint boundaries and ceilings

`eslint.config.js` enforces three rulesets across the interpreter directory (with `--no-inline-config`, so inline disable comments cannot bypass any rule):

1. **Size and complexity ceilings** on `packages/spark-engine/src/game/modules/interpreter/**/*.ts`:
   - `max-lines`: `900` (skipping blank lines and comments)
   - `max-lines-per-function`: `100` (skipping blank lines and comments)
   - `complexity`: `25`
   - `max-params`: `7`
2. **Upward and pure-collaborator isolation** on `packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline}/**`:
   - Forbids every static and dynamic import form (`importFormSyntax`) targeting `InterpreterModule`, `Game`, `Module`, `Connection`, `AssetModule`, sibling `*Module` classes, `SynthBuffer`, or `core/classes/messages/*`.
3. **Coordinator facade reverse boundary** on `packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts`:
   - Forbids direct imports of `@impower/sparkdown/src/display/*`, `readDirective`, or `readCue`, ensuring display tag scanning, directive parsing, and cue resolution stay inside the collaborators rather than regrowing in the facade.
