# Audio module architecture

This document specifies the internal collaborator layout and static import boundaries of the Spark engine's audio subsystem (`packages/spark-engine/src/game/modules/audio/`), decomposed under `I-3473` (`I-3475`) to separate deterministic asset lookup and checkpoint-serializable channel planning from worker-to-page PCM synthesis and connection-epoch playback transport.

## Dependency and ownership DAG

```mermaid
flowchart TD
  AM["AudioModule.ts: Thin Module facade and lifecycle hooks"]
  APT["AudioPlaybackTransport.ts: Audible loops, ToneSampleCache PCM transfer, restoreChannel, carried triggers"]
  ACP["AudioChannelPlanner.ts: Pure AudioState reducer, play, queue, replace and fade planning, rollback"]
  AAC["AudioAssetCatalog.ts: Pure audio, layeredaudio, synth, cue and mixer context lookup"]

  ALL["AudioLoadLimit.ts: Bounded waits and the sounds no later wait holds for"]

  AM --> APT
  AM --> ACP
  AM --> AAC
  APT --> ACP
  APT --> AAC
  APT --> ALL
  ACP --> AAC
```

## Collaborators

| Collaborator | Path | Owned state and responsibilities |
| --- | --- | --- |
| `AudioAssetCatalog` | `packages/spark-engine/src/game/modules/audio/catalog/AudioAssetCatalog.ts` | Stateless read-only lookup over `AudioBuiltins` context: `getMixerName`, `getMixerGain`, `getCues`, `getData`, `getAudioData`, `getAllAudioData`, `resolveLoadParams`, `parseTones`, and `isSynth`. |
| `AudioChannelPlanner` | `packages/spark-engine/src/game/modules/audio/plan/AudioChannelPlanner.ts` | Pure, host-portable reducer owning `AudioState` (`channels`), `_channelsCurrentlyPlaying`, `_pagePlaying`, and `_plans`; encapsulates `plan`, `process`, `setCurrentlyPlaying`, `saveChannelState`, `savedChannelCopy`, `savedLoops`, `savedChannels`, `loopsHeld`, `playingFromState`, `recordBeat`, `previewBeat`, `onReplay`, `onLoad`, `onReplayEnd`, and transactional `ChannelPlanState` / `ChannelPlanMark` rollback. |
| `AudioPlaybackTransport` | `packages/spark-engine/src/game/modules/audio/transport/AudioPlaybackTransport.ts` | Live worker-to-page session state (`_audible`, `_sounding`, `_loopStartEpochs`, `_outputLatency`, `_pageHears`, `_sampleRate`, `_pageHolds`, `_loadOutcomes`, `_triggerLoads`, `_carriedLoads`, `_plannedFrom`, `_awaitingStart`, `_awaitingTriggers`, `_beatWait`, `_toneSamples`) over `AudioTransportHost`; handles `ToneSampleCache` PCM synthesis and `ArrayBuffer` transfer (`requestLoad`), timeout-raced `restoreChannel`, `schedule`, `scheduleWithCarried`, `settleLoops`, `settleChannels`, `awaitStart`, `endTurn`, `forgetHeard`, and `silence`. |
| `AudioLoadLimit` | `packages/spark-engine/src/game/modules/audio/transport/AudioLoadLimit.ts` | Bounds a wait for a set of loads (`whenSettled`) and owns `_givenUp`, the sounds that failed or outlasted a limit: no later wait holds for one of them until it loads. A wait whose beat, trigger or loop is no longer wanted records its overdue sounds without a warning, and one whose page, connection or game is gone records nothing. |
| `AudioModule` | `packages/spark-engine/src/game/modules/audio/classes/AudioModule.ts` | Thin `Module` facade preserving `AudioConfig`, `AudibleLoop`, `AudioState`, `AudioMessageMap`, `packages/spark-engine/src/game/modules/audio/index.ts` exports, every public `AudioModule` method and `Module` lifecycle override, and the protected subclass/spy hooks (`getMixerName`, `getCues`, `getData`, `getAudioData`, `getAllAudioData`, `parseTones`, `setCurrentlyPlaying`, `plan`, `batch`, `configure`, `loadAudio`, `loadAllAudio`, `_channelsCurrentlyPlaying`, `_triggerLoads`), while internal protected helpers (`restoreChannel`, `requestLoad`, `saveChannelState`, `scheduleTrigger`, `settleChannels`, `hear`, `process`) live in the collaborators. |

The standalone DSP synthesis kernel `packages/spark-engine/src/game/modules/audio/utils/synthesizeSound.ts` (MIT-ported `bfxr2` oscillator/filter engine) and lookup table `packages/spark-engine/src/game/modules/audio/constants/MIDI_POLYPHONIC_OSCILLATORS.ts` remain isolated leaf utilities outside the coordinator/collaborator layer.

## Collaborator contracts

### `AudioAssetCatalog`

`AudioAssetCatalog` implements `AudioCatalogPort` over a read-only `() => Partial<AudioBuiltins> | undefined` callback with zero RPC, timer, `SynthBuffer`, `ToneSampleCache`, `Connection`, or `Module` dependencies:

- Resolves bare names across `audio`, `layeredaudio`, and `synth` tables using `getContextEntry` so prototype property names (`constructor`, `toString`, `__proto__`) never shadow authored assets.
- Expands `layeredaudio` asset lists and propagates layer-level `cues` and `syncedTo` identifiers onto child entries that do not define their own cues.
- Decodes `~`-delimited tone suffixes on synth keys (`parseTones`, defaulting bare synth keys without `~` to `[{}]` per `I-3409`) and attaches resolved `Synth` definitions and tone lists exclusively to synth assets via `isSynth`.
- Resolves channel mixer names (defaulting to the channel name when unconfigured, or `""` when empty) and mixer gain factors.

### `AudioChannelPlanner`

`AudioChannelPlanner` owns the checkpoint-serializable `AudioState` (`channels`) and deterministic channel playback maps without timers, JSON-RPC messages, `SynthBuffer`, or `ToneSampleCache`:

- `plan(channel, sequence, included)` advances the per-channel `_plans` counter, expands `queue` (emitting an `await` update before `start`) and `play` (emitting `stop` updates for active keys when channel or `$default` `play_behavior` is `"replace"`), resolves asset parameters through `AudioCatalogPort`, and updates `_channelsCurrentlyPlaying` and `AudioState.channels[channel].looping`.
- `channelPlanState`, `channelPlanMark`, `channelPlanMarkIs`, and `restoreChannelPlanState` capture and roll back a channel's active map and serialized `ChannelState` when a carried stream beat drops failed carried loads before any newer plan mutates that channel.
- `onReplay` and `onReplayEnd` stash `_channelsCurrentlyPlaying` in `_pagePlaying` and rebuild replay state from `AudioState` so route replay never corrupts live page playback tracking.

### `AudioPlaybackTransport`

`AudioPlaybackTransport` manages worker-to-page message exchange, `ToneSampleCache` sample transfer, connection-epoch invalidation, and page-reload trigger re-arming through the structural `AudioTransportHost` port:

- **Epoch-tracked synth residency (`requestLoad`):** Synthesizes `Float32Array` PCM buffers via `ToneSampleCache` at the page's reported `_sampleRate` (`audio/sample-rate`), transfers ownership of `samples.buffer`, and records `_pageHolds` keyed by `channel/key` and connection `epoch`. Subsequent loads in the same epoch probe with `held: true` and regenerate samples only if the page reports `needsSamples` or emits `audio/released`.
- **Reused tones (`ToneSampleCache`):** A line's beeps repeat a few tones, so each distinct tone (voice, pitch, speed, volume, length and sample rate) is synthesized once and added at every time it sounds. The samples equal those of `SynthBuffer`. The cache keeps up to 1,000,000 samples and drops the tones used longest ago; it never keeps a tone longer than that.
- **Beats and their sounds (`whenBeatAudioLoaded`, `loadTrigger`):** A played line starts once its pictures and its own sounds have loaded, or at `beat_timeout` without the sounds still loading. A one-shot sound that arrives after its line started stays silent; a loop starts on arrival if the game still holds it. In the stopped preview with beat audio on, `AssetPinCoordinator.gatePreviewBeat` loads the sounds heard with the line beside its pictures, under the same limit: the looping sounds held there that are not already playing and, when the beat is played, the beat's own sounds. With beat audio off, nothing is requested or waited for, and switching it off ends a wait under way. On the page, a sound that outlasts `beat_timeout` stops holding back the files loaded ahead, and asking for it again waits for the load already under way.
- **Timeout-bounded restoration (`restoreChannel`):** Splits restoration into `collectRestorableEntries`, `startRestoreLoads`, and `resolveStartableRestore`. Races asset loading against `beat_timeout`, starts ready loops immediately unless `superseded(epoch)` or `muted()`, and starts late-resolving loops at the gain currently held in `loopsHeld` only if the loop remains held in the same connection epoch.
- **Carried-stream replanning (`scheduleWithCarried`):** Splits carried scheduling into `startCarriedAudioLoads` and `resolveCarriedUpdates`. Freezes carried load outcomes when `endCarriedWait` runs; if any carried load failed and no newer plan touched the channel (`channelPlanMarkIs`), rolls back `AudioChannelPlanner` to `before`, replans with only the surviving carried assets, and refreshes the checkpoint state.
- **Page-reload trigger gating (`scheduleTrigger`, `isReady`, `trigger`, `triggerAll`):** Binds each pending `TriggerLoad` to `getPage()`. If `isReady` observes a new page counter after a preview/player reload, it invokes `reloadAlso` (re-warming carried loads) and reloads the trigger's audio before re-enabling the base `Module` trigger.

## Static ESLint boundaries

`eslint.config.js` enforces both `I-3461` size/complexity limits (with zero `AudioModule.ts` baseline entry) and `importFormSyntax` architectural boundaries across every import form (static `import`, `import type`, `export ... from`, dynamic `import()`, `require()`, and `typeof import()`), verified in `test/eslint.config.test.mjs` and held against drift by `packages/spark-engine/test/audio/audioArchitecture.test.ts`:

1. **Size and complexity ceiling** on `packages/spark-engine/src/game/modules/audio/{classes,catalog,plan,transport}/**/*.ts`:
   - `max-lines: 900` (`skipBlankLines: true`, `skipComments: true`)
   - `max-lines-per-function: 100` (`skipBlankLines: true`, `skipComments: true`)
   - `complexity: 25`
   - `max-params: 7`
2. **Upward coordinator isolation** on `packages/spark-engine/src/game/modules/audio/{catalog,plan,transport}/**`:
   - Forbids importing `AudioModule`, sibling `*Module` classes (`InterpreterModule`, `AssetModule`, `UIModule`, `WorldModule`, `CoreModule`, `DEFAULT_MODULES`), `Coordinator`, or `Game`.
3. **Pure-reducer isolation** on `packages/spark-engine/src/game/modules/audio/{catalog,plan}/**` (plus leaf DAG isolation on `packages/spark-engine/src/game/modules/audio/catalog/**`):
   - Forbids `{catalog,plan}/**` from importing `AudioPlaybackTransport` (`transport/**`), `Connection`, `Module`, `Clock`, Node `timers` (`timers`, `node:timers`), `SynthBuffer`, `ToneSampleCache`, or request/notification message classes (`classes/messages/*`, `*Message`).
   - Forbids `catalog/**` from importing `AudioChannelPlanner` (`plan/**`), enforcing the one-way collaborator DAG (`AudioPlaybackTransport -> AudioChannelPlanner -> AudioAssetCatalog`).
4. **Reverse coordinator boundary** on `packages/spark-engine/src/game/modules/audio/classes/AudioModule.ts`:
   - Forbids direct imports of `SynthBuffer`, `ToneSampleCache`, `parseTones`, or `synthesizeSound`, keeping tone parsing in `AudioAssetCatalog` and PCM buffer synthesis in `AudioPlaybackTransport`.
