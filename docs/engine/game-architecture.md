# Game architecture

This document specifies what `Game` is made of (`packages/spark-engine/src/game/core/`), which file owns which state, and the import boundaries between them (`I-3458`: `I-3463`, `I-3464`, `I-3467`, `I-3465`).

`Game` creates one story VM and one of each collaborator, passes them the few things they need of each other, and answers its public members by asking the collaborator that owns the answer. A collaborator never holds the game. It takes the VM or a part of its surface, the collaborators it depends on, and a `*Host` interface that lists everything else it needs.

## Dependency and ownership DAG

An arrow from `gameCollaborators.ts` or `GameSurface.ts` names what it creates. An arrow from a collaborator names each other collaborator it takes, or whose functions or types it uses.

```mermaid
flowchart TD
  Game["Game.ts: lifecycle, modules, clock, connection, pause"]
  Surface["GameSurface.ts: public members one collaborator answers"]
  Wiring["gameCollaborators.ts: creates the collaborators and their hosts"]

  PV["ProgramView"]
  SR["StoryRunner"]
  BP["BeatPresenter"]
  SO["SceneObserver"]
  RR["RunReporter"]
  PA["PlayerAdvance"]
  RH["RunHistoryController"]
  GS["GameSaveStore"]
  SV["SaveValueEditor"]
  RP["RoutePlanner"]
  PRP["PreviewRoutePresenter"]
  GP["GamePreviewController"]
  BR["BreakpointRegistry"]
  DI["DebugInspector"]

  Game --> Surface
  Game --> Wiring

  Surface --> PV

  Wiring --> SR
  Wiring --> BP
  Wiring --> SO
  Wiring --> RR
  Wiring --> PA
  Wiring --> RH
  Wiring --> GS
  Wiring --> SV
  Wiring --> RP
  Wiring --> GP
  Wiring --> BR
  Wiring --> DI

  SR --> PV
  SR --> BP
  SR --> SO
  SR --> RH
  SR --> BR
  SR --> DI

  BP --> RH
  BP --> GS

  SO --> PV

  RR --> PV
  RR --> SR
  RR --> BP
  RR --> RH
  RR --> RP

  PA --> PV
  PA --> SR
  PA --> BP
  PA --> RR
  PA --> RH

  GS --> PV
  GS --> BR

  SV --> PV

  RP --> PV
  RP --> SR
  RP --> BP
  RP --> PRP

  PRP --> PV

  GP --> PV
  GP --> BP
  GP --> RR
  GP --> RP

  BR --> PV

  DI --> PV
```

## The game itself

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/core/classes/Game.ts` | `_vm`, `_vmBackend`, `_host`, `_connection`, `_clock`, `_context`, `_modules`, `_moduleNames`, `_stored`, `_state`, `_restarted`, `_paused`, `_pausedAt`, `_pausedFor`, `_destroyed`, `_settleDestroyed`, `_whenDestroyed`, `_coordinator`, `_shownBeatOnScreen`, `_printsBeforeRun`, `_holdsPrints`, `_declarationsRun`, `_declarationsCarried`. Creates and updates the story, calls the modules' hooks, connects and redisplays the page, starts, pauses and destroys the run. |
| `packages/spark-engine/src/game/core/classes/GameSurface.ts` | The collaborators, and the public members of a game that one collaborator answers. A member here only passes a call on: at most two statements, and no loop, branch or function of its own. Whatever a call needs beyond that belongs to the collaborator. |
| `packages/spark-engine/src/game/core/classes/gameCollaborators.ts` | Holds no state. Creates each collaborator with its host and its dependencies. A host reads the game and the other collaborators when it is called, so the order they are created in does not matter. |
| `packages/spark-engine/src/game/core/classes/gameContext.ts` | Holds no state. Builds the `Host` a VM is given, the `system` part of the context the modules read, and the clock. |

`_coordinator` is the `Coordinator` presenting the beat on screen, and `_shownBeatOnScreen` that beat's instructions. PLAY, a preview, a rewind and a load all replace them, so they stay in the game and reach the collaborators through their hosts.

## Collaborators

`I-3458` names ten collaborators. The four marked "beside the ten" exist because the ten could not hold their work without breaking the size limits or owning two things.

| Collaborator | Path | Owned state and responsibilities |
| --- | --- | --- |
| `ProgramView` | `packages/spark-engine/src/game/core/program/ProgramView.ts` | `_program`, `_scripts`, `_locator`, `_sceneProgram`, `_definesContextBuilds`, `_definesContextBuilt`, `_declaredStyles`, `_overlaidStyles`, `_storyGlobals`. The loaded program: its root, locations, scenes and the context built from its defines. |
| `StoryRunner` | `packages/spark-engine/src/game/core/execution/StoryRunner.ts` | `_positions`, `_seed`, `_storyEnded`, `_storyEndedAt`, `_tunnelEndsAtBase`, `_tunnelEndedAt`, `_executingAddress`, `_executingLocation`, `_awaiting`, `_executionStepLimit`, `_executionStepsRemaining`, `_callDepthLimit`, `_executionBudgetExhausted`, `_stepping`, `_steppingInThroughEntry`, `_executedSince`, `_runtimeState`, `_beatStart`, `_warnings`. The only caller of `vm.run`: continues, steps, jumps and chooses, and keeps the record of what ran. |
| `BeatPresenter` (beside the ten) | `packages/spark-engine/src/game/core/execution/BeatPresenter.ts` | `_ending`, `_errorEnding`, `_startingDisplayMode`, `_finishingRun`, `_carrying`, `_simulatedScreenLine`. Takes beats out of the interpreter's queue and shows them, and ends the story on the page. `StoryRunner` decides when the VM runs and this decides what the player then sees; one file holding both would exceed the limit. A click that finishes a stream run goes to the page through `BeatHost.sendTogether`, so the page shows its lines in one frame. The last line joins them only when it has no sound and no picture; otherwise its words start with its sound and picture, slightly after the rest. Every beat taken out of the queue passes `ui.scopes.due`. |
| `SceneObserver` (beside the ten) | `packages/spark-engine/src/game/core/execution/SceneObserver.ts` | `_arrivals`, `_entering`, `_tops`, `_tracker`. Notes which scene the story stands in, announces an entry, reports an arrival at a scene's top, and names the addresses where a batch of instructions can enter a scene. The runner, a connect, a preview and a rewind all observe scenes, so none of them owns it. |
| `RunReporter` (beside the ten) | `packages/spark-engine/src/game/core/execution/RunReporter.ts` | `_runtimeErrorsReported`. Sends the `game/*` notifications: a beat shown, a stop, the lines that ran, an error, what the script printed, the console opened or closed by the script. PLAY, the debugger and a preview all report, and only this file imports those message classes. |
| `PlayerAdvance` (beside the ten) | `packages/spark-engine/src/game/core/execution/PlayerAdvance.ts` | No state. What a click, a tap, a choice or an automatic advance does: ignored after an ending, forward through the history when behind the latest beat, onward otherwise. |
| `RunHistoryController` | `packages/spark-engine/src/game/core/execution/RunHistoryController.ts` | `_checkpoints`, `_checkpointByteBudget`, `_run`, `_playedMenus`, `_rolls`, `_rollsDrawing`, `_sceneArrivals`, `_shownChoices`, `_startArrivals`. The beats of the run and their checkpoints, the menus and the scene arrivals behind them, those noted while the start was simulated included, and rolling back and forward through them. |
| `GameSaveStore` | `packages/spark-engine/src/game/core/saves/GameSaveStore.ts` | `_version`, `_savesSceneEntries`, `_sceneSaveDue`, `_sceneEntryValues`, `_savedErrorEnding`, `_resumeShown`, `_resumeRequeued`, `_resumeImageRecords`, `_resumeStyleImageRecords`. Writes and loads saves and checkpoints. |
| `SaveValueEditor` | `packages/spark-engine/src/game/core/saves/SaveValueEditor.ts` | `_saveHistory`, `_startingValues`, `_playedValues`, `_scriptLineText`, `_startPlans`, `_startPlansRoot`, `_listedStores`, `_listings`, `_listingsRoot`. Lists and edits the values of a save or a start. |
| `RoutePlanner` | `packages/spark-engine/src/game/core/route/RoutePlanner.ts` | `_startFrom`, `_startAddress`, `consoleOpen`, `_simulateFlow`, `_simulation`, `_simulationFailure`, `_replaying`, `_choices`, `_plannedRoute`, `_plannedRouteChangeId`, `_plannedRouteRoot`, `_plannedRouteStart`, `_plannedRouteDisplayMode`, `_plannedRouteStepMap`, `_plannedRouteStepCursor`, `_headway`, `_routeCheckpoints`, `_levelZeroWorks`, `_targetWatch`, `_routeUnrepeatable`, `_routeTargetShows`, `_routeTargetEnding`, `_routeTargetTunnelEnds`, `_routeErrors`, `_searchErrors`, `_routeDecisionsFrom`, `_routeCursorAddress`, `_linesBeforeTarget`, `_shownBeat`, `_previewRoute`. Searches for a route to a line, replays it, and reuses what an earlier route still offers. |
| `PreviewRoutePresenter` | `packages/spark-engine/src/game/core/route/PreviewRoutePresenter.ts` | No state. Turns a route into what the route panel shows. |
| `GamePreviewController` | `packages/spark-engine/src/game/core/preview/GamePreviewController.ts` | `_holdingFlush`, `_held`, `_previewGeneration`, `_pendingPreview`, `_changesSince`, `_previewEnding`, `_previewFrom`, `_previewAddress`, `_previewedAddress`, `_beatPlay`, `_tickBeatPlay`, `_previewAudio`, `_previewShowsBeat`, `_previewShownDescription`. Shows the beat at a line, waits for its pictures, plays it on request, and says whether an edit needs a full display or only the beat. |
| `BreakpointRegistry` | `packages/spark-engine/src/game/core/debug/BreakpointRegistry.ts` | `_requestedBreakpoints`, `_lineBreakAddresses`, `_functionBreakAddresses`, `_breakAddresses`, `_dataWatches`, `_entryCode`. Resolves line, function and data breakpoints against the program. |
| `DebugInspector` | `packages/spark-engine/src/game/core/debug/DebugInspector.ts` | `_stop`, `_announcedStop`, `_nextObjectVariableRef`, `_objectVariableRefMap`, `_tableVariableRefs`, `_objectVariableOrigins`. Answers the debugger's threads, frames and variables. |

The other files in these folders are parts of one collaborator:

| File | Used by | What it does |
| --- | --- | --- |
| `packages/spark-engine/src/game/core/program/sceneAssetsDiffer.ts` | `ProgramView` | Compares the scene assets of two programs. |
| `packages/spark-engine/src/game/core/execution/DeclarationReporter.ts` | `StoryRunner` | Owns `_unreported`: what the declarations raised when the game was made, before anything could hear it, held until the game starts or its story is reset. Reports an error of a declaration only where the compile reported none, and never ends the story on one. |
| `packages/spark-engine/src/game/core/execution/WarningsInOrder.ts` | `StoryRunner` | Owns `_ordering`, `_reported`: how many of a run's warnings were reported before the lines it printed, so that its result does not report them again. |
| `packages/spark-engine/src/game/core/execution/shownBy.ts` | `StoryRunner` | Reads what a stop of the VM shows: its beat and its choices. |
| `packages/spark-engine/src/game/core/saves/checkpointBody.ts` | `GameSaveStore`, `CheckpointStore` | Holds the module states of a checkpoint: JSON for the small parts, and the growing parts a module names in `heldState` by reference, written out when the checkpoint is read. An item of such a part is replaced, never edited. |
| `packages/spark-engine/src/game/core/classes/presenters/runLines.ts` | `streamRuns` | Routes each waiting line of a stream run once. What it worked out for a line is kept for as long as `TemplatedScopes` keeps that line's readings, and only while the program and the layouts open before the line stay the same. The last line queued is never kept, because more words may still join it. |
| `packages/spark-engine/src/game/core/utils/sameItems.ts` | `QueueCopies`, `StreamRecorder` | Compares two records field by field, and keeps the items of an earlier list that are unchanged in a later one, so that checkpoints share them. |
| `packages/spark-engine/src/game/core/saves/saveRefusal.ts` | `GameSaveStore` | Words why a save cannot load. |
| `packages/spark-engine/src/game/core/route/LevelZeroWorks.ts` | `RoutePlanner` | Owns `_works`, `_root`, `_changeId`: the work earlier searches left, valid for one program. |
| `packages/spark-engine/src/game/core/route/RouteChoices.ts` | `RoutePlanner` | Owns `_routePins`, `_pinnedOptions`, `_playedChoices`, `_playedOptions`: the pins and the choices last played, and the options they name in the loaded program. |
| `packages/spark-engine/src/game/core/route/TargetWatch.ts` | `RoutePlanner` | Owns `_running`, `_wrote`, `_visits`: whether the target's own beat writes state. |
| `packages/spark-engine/src/game/core/route/RouteHeadway.ts` | `RoutePlanner` | Owns `_exploring`, `_count`: the route steps a replay passed and the progress of searches and look-aheads, by which the page tells work that ends by itself from a loop that never does. |
| `packages/spark-engine/src/game/core/route/routeCheckpointMark.ts` | `RoutePlanner` | Describes what the planner keeps with a checkpoint, and groups a route's errors by checkpoint. |
| `packages/spark-engine/src/game/core/route/planGameRoute.ts` | `RoutePlanner` | Runs the search with the game's budget. |
| `packages/spark-engine/src/game/core/classes/KeptCheckpoints.ts` | `CheckpointStore` | Owns `_runs`, `_keptOnly`: the checkpoints of the routes the preview left, the route used last first. Each run holds its checkpoints from the start and shares those it has in common with the live run and with the other runs. At most `KEPT_LIMIT` checkpoints that are not live are kept over all runs, and at most `KEPT_ROUTE_LIMIT` runs; past either, the run used longest ago gives way. `CheckpointStore.bytes` counts the live run alone. |
| `packages/spark-engine/src/game/core/route/keptRoute.ts` | `RoutePlanner` | Finds the kept run a new route follows furthest. |
| `packages/spark-engine/src/game/core/route/leavingRoute.ts` | `RoutePlanner` | Describes the route the preview leaves to the store: what each checkpoint needs to come back, and which kept runs hold all of it or are held by it. |
| `packages/spark-engine/src/game/core/route/routeResumePoints.ts` | `RoutePlanner` | Finds the checkpoint a search or a replay can start from after an edit. |
| `packages/spark-engine/src/game/core/route/routeEnding.ts` | `RoutePlanner` | Reads the ending ahead of a target that shows no beat. |
| `packages/spark-engine/src/game/core/route/routeSearchFailure.ts` | `RoutePlanner` | Says why a search found no route. |

## Running the story

`StoryRunner` calls `vm.run` in two ways.

| Method | Used for | `steps` |
| --- | --- | --- |
| `runToStop()` | `continue`, `step("continue")` and a route's replay | Everything left in the step budget: one call normally runs a whole beat. A replay whose route still has a step to pass before its last one runs in turns of `RUN_TURN_STEPS` instead, so that the steps it passes inside a long loop are reported as it goes. |
| `stepInstruction()` | A debugger stepping in, over or out | `1`: the step ends on a line or a frame, which only the runner knows. |

A batch leaves the same records as running its instructions one at a time. What the runner needs between two instructions comes from the options of the run or from its result:

| Between two instructions | In a batch |
| --- | --- |
| Which addresses ran, for the route's cursor and its steps' checkpoints | `recordExecuted`. A checkpoint is only taken when a beat is shown, so every address of a batch belongs to the same one. The runner passes them on in order after the run. |
| The write watch of a route's target, which starts after the step before the target | The address of that step is a stop (`RoutePlanner.watchesAfter`). |
| Entering a scene, announced and saved after the scene's first instruction | Every address where another scene can be entered is a stop (`SceneObserver.arrivals`): its symbols, its default choices, the frames that return to it, and the next instruction. A replay announces no scene, so it has none of these stops. |
| Arriving at a scene's top, whose values are captured before the scene's first line runs | In a game that records arrivals, every jump that can lead to a scene's top is a stop (`sceneTops`): a divert, a tunnel call, a thread's divert and a tunnel's onward divert. The arrival is reported once the scene's parameters are bound, or at the jump when it has none. A scene's top address alone does not tell an arrival, because a label on the first line shares it and a loop there comes back to it. |
| Whether a stream still gathers the lines that wait, and how many of them come before a route's target | Both depend on the queue, the open layouts and the values each line read when it was queued, so they change only where a run stops. The runner asks before every run. |
| A breakpoint of the author's | Its address is a stop. A replay does not stop at one, so a replay leaves them out. |
| A watched variable that is written | `watches: "check"`, as in a single step. |
| The step budget | `steps` is what is left. One case differs: when the budget ends while a library function is calling the script back, a single step stops that call at the last instruction of the budget, and a batch lets it run on by at most the instructions the batch ran before the call. The story then ends with the same error at the same place. |
| The call depth limit | `callDepth`. |
| The beat's addresses, conditions, choices and diagnostics | The result lists them in the order they happened. |
| The line the story stood on before the last instruction | The last address before the last entry of `instructionStarts.executed`. An instruction and what it called back are one entry. |
| The last instruction's error, reported before its own warnings and after earlier instructions' warnings | The last entry of `instructionStarts.diagnostics` says where its diagnostics begin. |

A stop the author did not ask for is never reported: the runner notes what it stopped for and runs on.

## Hosts

Each collaborator that needs the game takes one interface, declared in its own file and implemented in `gameCollaborators.ts`. A unit test passes a plain object instead.

| Host | Collaborator |
| --- | --- |
| `RunnerHost` | `StoryRunner` |
| `DeclarationHost` | `DeclarationReporter` |
| `BeatHost` | `BeatPresenter` |
| `SceneHost` | `SceneObserver` |
| `ReporterHost` | `RunReporter` |
| `AdvanceHost` | `PlayerAdvance` |
| `RollHost` | `RunHistoryController` |
| `CheckpointHost` | `CheckpointStore`, which `RunHistoryController` creates |
| `SaveHost` | `GameSaveStore` |
| `PlannerHost` | `RoutePlanner` |
| `PreviewHost` | `GamePreviewController` |
| `DebugHost` | `DebugInspector` |

`ProgramView`, `SaveValueEditor`, `PreviewRoutePresenter` and `BreakpointRegistry` take no host.

## Static ESLint boundaries

`eslint.config.js` enforces these in every import form. `test/eslint.config.test.mjs` verifies each one, and `packages/spark-engine/test/core/gameArchitecture.test.ts` holds this document to the source.

1. **Size limits** (`docs/size-limits.md`, `I-3461`): `max-lines: 900`, `max-lines-per-function: 100`, `complexity: 25`, `max-params: 7`. `Game.ts` and the files above have no entry in `scripts/size-limits-baseline.json`.
2. **Upward boundary** on `packages/spark-engine/src/game/core/{program,execution,route,saves,preview,debug}/**`: no file imports `Game`, `GameSurface` or `gameCollaborators`.
3. **Pure files**: `PreviewRoutePresenter.ts` and `SaveValueEditor.ts` import neither `Connection`, a module class nor a message class.
4. **Reverse boundary** on `Game.ts`, `GameSurface.ts`, `gameCollaborators.ts` and `gameContext.ts`: none of them imports `planRoute`, `planRouteFallback`, `routeResume`, `listedSaveValues`, `startingValueListing`, `programBreakpoints` or `storyPositions`.
5. **The VM's internals** on `packages/spark-engine/src/game/core/**`: no file imports `packages/sparkdown/src/ts-vm`.

Tests hold two more, which ESLint does not check:

- Only `packages/sparkdown/src/program/ProgramVmBackend.ts` names the VM's implementation (`packages/sparkdown/test/vmBoundary.test.ts`).
- No file under `packages/spark-engine/src/game/core` imports `packages/sparkdown/src/program/StepLimitExceeded.ts`, and none reaches the story behind the surface (`packages/spark-engine/test/core/playThroughVmSurface.test.ts`, `debuggerThroughVmSurface.test.ts` and `savesThroughVmSurface.test.ts` beside it).
