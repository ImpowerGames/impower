# UI architecture

This document specifies what `UIModule` is made of (`packages/spark-engine/src/game/modules/ui/`), which file owns which state, and the import boundaries between them (`I-3459`: `I-3467`, `I-3468`, `I-3469`).

`UIModule` turns the state of a story into the messages that build the page: layouts, texts, pictures, streams, casts, styles and motions. It creates one of each collaborator, answers its public members by asking the collaborator that owns the answer, and implements the hooks the game calls. A collaborator never holds `UIModule`. It takes the collaborators it depends on, each narrowed to the members it uses, and a `*Port` interface that lists everything else it needs.

## Layers

The folders group the collaborators by what they know. An arrow means "uses".

```mermaid
flowchart TD
  Module["UIModule.ts: public members, lifecycle hooks"]
  Wiring["wiring/: creates the collaborators and their ports"]

  subgraph L5["Layer 5: navigation/"]
    NAV["LayoutNavigator, ScreenLayouts, ClosedLayouts: opening, closing and restoring layouts"]
    OPEN["OpenShowings, ReplayedBranches, LineClaims, MountedLayouts: which layouts stand open, and which one shows a line"]
  end

  subgraph L4["Layer 4: channels/"]
    LIVE["TextChannel, ImageChannel, PageChannel, StreamChannel, CastChannel, StyleChannel, AttributesChannel"]
    REC["StreamRecorder, CastRecorder"]
  end

  subgraph L3["Layer 3: media/"]
    PIC["PictureResolver, MorphCoordinator, StyleImageController, ThemeSettings"]
  end

  subgraph L2["Layer 2: reactive/"]
    REACT["ReactiveTreeReconciler, SparkleDomRenderer, ControlFlow, PropResolver"]
    VMB["VmBindingRuntime with its ScopeRefArena"]
  end

  subgraph L1["Layer 1: tree/ and compose/"]
    TREE["ElementTree, ScreenElements, RootElements"]
    COMP["BeatComposer, BeatMotions, PresenceTimeline"]
  end

  subgraph L0["Layer 0: state/ and inspect/"]
    STORE["UIStateStore"]
    CAT["LayoutCatalog"]
  end

  VM[("Vm: @impower/sparkdown/src/vm")]
  WIRE[("Connection: messages to the page")]

  Module --> Wiring
  Module --> L5
  Module --> L4
  Module --> L1
  NAV --> OPEN
  NAV --> REACT
  NAV --> COMP
  LIVE --> REC
  LIVE --> PIC
  LIVE --> COMP
  LIVE --> TREE
  REC --> STORE
  OPEN --> STORE
  OPEN --> CAT
  PIC --> TREE
  PIC --> STORE
  REACT --> VMB
  REACT --> TREE
  REACT --> COMP
  VMB --> VM
  COMP --> WIRE
  TREE --> CAT
  TREE --> COMP
```

The layers are not an import direction: `BeatComposer` in layer 1 takes the style pictures of layer 3, and `RedrawSweep` in layer 1 takes the navigator of layer 5. What keeps the graph free of cycles is the order the collaborators are built in, below.

## The module itself

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/classes/UIModule.ts` | `_reactive`, `_presentation`, `_sendingPassedLine`. The last one is set while a line that a click passes is being sent, so that its batch tells the page to wait for the last line. The module holds the collaborators and names the ones other code reaches (`text`, `image`, `style`, `attributes`, `page`, `streams`, `casts` and a few more). Its public members pass a call on. It implements the hooks the game calls. |
| `packages/spark-engine/src/game/modules/ui/wiring/UICollaborators.ts` | No state. Declares `UICollaborators`, the list of collaborators, and `UIHost`, everything they need of the module and the game. |
| `packages/spark-engine/src/game/modules/ui/wiring/createUICollaborators.ts` | No state. Calls the builders below in their order. |
| `packages/spark-engine/src/game/modules/ui/wiring/storyWiring.ts` | No state. Builds what reads the story and the layouts. |
| `packages/spark-engine/src/game/modules/ui/wiring/beatWiring.ts` | No state. Builds what composes and times a beat. |
| `packages/spark-engine/src/game/modules/ui/wiring/screenWiring.ts` | No state. Builds what mounts, opens and closes layouts. |
| `packages/spark-engine/src/game/modules/ui/wiring/channelWiring.ts` | No state. Builds the channels that write content. |
| `packages/spark-engine/src/game/modules/ui/wiring/redrawWiring.ts` | No state. Builds what restores content and judges the standing screen. |

`_reactive` says whether the page has been connected, so that layouts may be drawn. `_presentation` counts the beats shown, so that work begun for an earlier one can tell that it is out of date.

### The hooks

A hook is a list of calls on the collaborators, and the order of the calls is its whole content, so the hooks stay on `UIModule`.

| Hook | What it brings about |
| --- | --- |
| `onProgramUpdate`, `onStart` | Forgets what was read from the program before, and draws every layout again at the first refresh |
| `onReset` | Releases every story value a layout holds, and forgets the mounted layouts, the listeners and the lines that wait |
| `onLoad` | Drops what the records kept beside the state it replaced |
| `onConnected` | Starts the page from nothing: root, styles, theme, starting layouts |
| `onRestore` | Mounts the layouts the state says are open, and writes the saved content. When a roll replaced the story's values under a standing page, it first reads every binding of the mounted layouts again, and draws again what differs |
| `onRedisplay` | Begins a redraw of the standing page, which `RedrawSweep` ends |
| `onReplay`, `onReplayEnd` | Sets the mounted page aside while a route is replayed, and puts it back |
| `onPreview`, `onRestart` | Forgets the pictures the line before cleared; stops the morphs being baked |
| `onDestroy` | Releases every story value a layout holds |
| `onReceiveNotification` | Hands an event, or a report of the page, to the collaborator that waits for it |

### The order they are built in

`createUICollaborators` calls the builders in this order, and each builder creates its collaborators in the order of its row.

| Builder | Collaborators |
| --- | --- |
| `wireVmReads` | `layouts`, `pictures`, `morphs`, `themeSettings`, `bindings`, `screenBuild`, `props`, `flow` |
| `wireDeclarations` | `dom`, `catalog`, `undeclaredTargets` |
| `wireScopes` | `scopes`, `clears`, `elementTree`, `streamSettings` |
| `wireLayoutRecords` | `stateStore`, `openShowings`, `replayedBranches`, `lineClaims`, `slotCallers` |
| `wireStyleImages` | `styleImages` |
| `wireContentRecords` | `savedContent`, `lineTexts`, `settledPictures` |
| `wireBeat` | `composer`, `motions`, `swaps`, `timeline` |
| `wireReconciler` | `reconciler`, `mounts` |
| `wireNavigator` | `navigator`, `gameScreens` |
| `wireElements` | `showing`, `elements`, `roots`, `events` |
| `wireLayouts` | `closedLayouts`, `screenLayouts` |
| `wirePlayback` | `playback`, `cutscenes` |
| `wireWords` | `text`, `page` |
| `wireImage` | `standing`, `image` |
| `wireStreams` | `streamRecorder`, `heldRooms`, `streamViews`, `streams` |
| `wireCasts` | `castRecorder`, `casts`, `writeTargets`, `templatedMounts` |
| `wirePatches` | `visibility`, `style`, `attributes` |
| `wireRedraws` | `loadedContent`, `screenStanding`, `unwrittenTargets`, `restorer`, `sweep`, `replayMounts` |

A collaborator is handed the ones built before it. What it needs of a later one goes through its port, whose functions read the collaborators when they are called and never while the module is being built. `packages/spark-engine/test/ui/uiCollaborators.test.ts` builds them all over a host that refuses every call.

## Collaborators

### Layer 0: records and program facts

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/state/UIStateStore.ts` | `state`, `_passing`, `_imageRecordsBeforeWrite`. The `UIState` that saves and checkpoints hold, and the records of passing style pictures, which they leave out. `held` names the parts that grow with the scene (the entries of the page and of each stream, the lines ahead of each stream, and the styles and attributes saved for each entry), so that a checkpoint shares them instead of writing them out at each beat; an entry, a line ahead, or the values saved for an entry, is replaced and never edited. |
| `packages/spark-engine/src/game/modules/ui/inspect/LayoutCatalog.ts` | `_contentSlots`, `_clearOnContinue`, `_mayClear`, `_slotPaths`, `_ownPaths`, `_clearPaths`, `_unmarkedKeys`, `_nodePaths`, `_roots`, `_placements`, `_showingStyles`, `_showingWatched`, `_lineWatched`, `_markedPathsOf`, `_fullyMarkedOf`, `_allMarkedPaths`, `_clearKeysByWord`, `_unmarkedKeysByWord`, `_placeTrees`, `_placesOf`, `tree`. What the compiled layouts say before anything is mounted: their tree, where a target is drawn, which targets a line clears, which fonts a layout uses. |
| `packages/spark-engine/src/game/modules/ui/inspect/UndeclaredTargets.ts` | `_warned`. Warns once for a write to a target that no layout declares. |

### Layer 1: the element tree and the composed beat

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/tree/ElementTree.ts` | `screenEdits`, `_root`, `_byId`, `_revision`, `_searchesRevision`, `_searches`, `_elementPaths`, `_writtenNames`, `_contentKinds`, `_layoutRoots`, `_templateKinds`, `_limits`, `_streamElements`, `_castElements`, `_pageElements`, `_slots`, `_entryUpdates`, `_events`, `_changes`. The mounted elements, the listeners on them, and every search for the elements of a target. |
| `packages/spark-engine/src/game/modules/ui/tree/ScreenElements.ts` | No state. Creates, updates, moves and destroys an element: changes the tree and sends the message. |
| `packages/spark-engine/src/game/modules/ui/tree/RootElements.ts` | No state. The root element, the element that holds the layouts, and the style sheets. |
| `packages/spark-engine/src/game/modules/ui/tree/ElementEvents.ts` | No state. Starts and stops the page's reports of an event on a target, and runs the script a layout gives for one. |
| `packages/spark-engine/src/game/modules/ui/compose/BeatComposer.ts` | `_uiBatch`, `_uiBatchScheduled`, `_alone`, `_compose`, `_mountOwners`, `_realizationChange`, `_uiOps`, `_exitReports`, `_beatSerial`, `_beatTimed`, `_named`, `_beatRemovals`, `group`, `lines`, `_marks`, `_words`, `holds`, `_left`. The one gateway to the page: gathers messages into a batch, or into one composed beat the page applies at once. |
| `packages/spark-engine/src/game/modules/ui/compose/BeatMotions.ts` | `_beat`, `_behind`, `_accompanying`, `_lineClock`, `_settlingMotion`, `_line`, `_beatPictures`, `_leftPictures`, `_collectingBeatPictures`. The motions of the beat on screen and those the lines before it left running, the pictures of both that a click still has to finish, the elements a picture line plays effects on, when its words start, and when the page of a stream with `#swap=wait` starts on a line with words. |
| `packages/spark-engine/src/game/modules/ui/compose/PresenceTimeline.ts` | `_motion`, `_still`, `_endsTransitions`, `_contents`, `_presence`, `_leaving`, `_leavingScheduled`, `_returning`, `_retiring`, `_leavingRoots`, `_styles`, `_exits`, `_returns`. How elements arrive, move and leave, and when an element that left is destroyed. |
| `packages/spark-engine/src/game/modules/ui/compose/SwapGroups.ts` | `_props`, `_timed`, `_known`, `_groups`, `_waiting`, `_unsent`, `_arrivals`, `_entered`, `_layoutMotion`, `_checking`, `_onIdle`. What waits in an element with `#swap=wait` until the old content is gone, and the messages kept for it. On a line with words, `StreamChannel` and `BeatMotions` turn the page of a stream. |
| `packages/spark-engine/src/game/modules/ui/compose/SettledPictures.ts` | No state. The pictures that stand once a beat's motions end, sent with the beat. |
| `packages/spark-engine/src/game/modules/ui/compose/ShowingClaims.ts` | `_hidden`, `_keptHidden`, `_taken`, `_content`, `_painted`. Which elements are hidden, are kept hidden by the script, were taken off the screen by a hide, hold content or have an inline style that paints them, and the names style rules may ask for with `@showing`. |
| `packages/spark-engine/src/game/modules/ui/compose/ScreenStanding.ts` | `_standing`, `_ops`, `_restoredEdits`. What stands on the screen, and whether a preview can show the next beat on it without drawing it again. |
| `packages/spark-engine/src/game/modules/ui/compose/RedrawSweep.ts` | `_routed`, `_swept`. Begins and ends a redraw: what the new drawing did not claim is swept away. |

### Layer 2: reactive layouts and the story VM

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/reactive/VmBindingRuntime.ts` | `refs`, `_quiet`, `_reads`, `_passesNil`, `_watch`, `_traps`, `_spares`. Evaluates a layout's bindings and event scripts in the story VM, and keeps which globals and tables each one read. |
| `packages/spark-engine/src/game/modules/ui/reactive/ScreenBuild.ts` | `_builds`, `_building`, `_built`. What the last drawing of the layouts read and called, which decides whether it can stay. |
| `packages/spark-engine/src/game/modules/ui/reactive/PropResolver.ts` | No state. The value of a prop or of written content under a scope. |
| `packages/spark-engine/src/game/modules/ui/reactive/ControlFlow.ts` | No state. Which branch of an `if` or a `match` shows, the entries of a `for`, and the parameters of a component. |
| `packages/spark-engine/src/game/modules/ui/reactive/SparkleDomRenderer.ts` | No state. Mounts one layout element: its tag, attributes, styles, words, input widgets and events. |
| `packages/spark-engine/src/game/modules/ui/reactive/ReactiveTreeReconciler.ts` | `_regions`, `_departed`, `_departures`, `_refreshAll`, `_rereadAll`, `_refreshing`. Mounts the children of a layout, and draws again only the regions and props whose reads changed. Disposes the scope of everything it removes. |
| `packages/spark-engine/src/game/modules/ui/reactive/SlotCallers.ts` | `_callers`. The template caller of each filled slot, so that two lines in one slot get the same one. |

### Layer 3: pictures, morphs and themes

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/media/PictureResolver.ts` | `_pictureLooks`, `_pictureLookDepth`, `_pickFunctions`, `changeStartPose`. Turns a picture's name into files, layers, framing and timing, and the theme into CSS variables. |
| `packages/spark-engine/src/game/modules/ui/media/MorphCoordinator.ts` | `_epoch`, `_changes`, `_host`, `_sent`, `_written`, `_baking`, `_reports`. Bakes a picture's morph and sends it once. |
| `packages/spark-engine/src/game/modules/ui/media/StyleImageController.ts` | `_styleImageSeen`, `_styleImageRestored`, `_reportedStylePictures`, `_reportedStyleConditions`, `_carriedStylePictures`, `_carriedStyleConditions`, `bends`, `_styleReports`, `_styleSubjects`, `_styleHolderEntries`, `_stylePictureSubjects`, `_styleImagePlaces`, `_keptLooks`, `_styleMarked`. The pictures that styles set: which elements hold one, what the page reports of them, and how they are saved and restored. |
| `packages/spark-engine/src/game/modules/ui/media/ThemeSettings.ts` | `_warned`. Reads the project's screen settings, warns once for each wrong one, and words the theme message. |

### Layer 4: content channels

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/channels/TextChannel.ts` | `overwritten`, `#presented`. Writes, clears, retimes and restores the texts of a target. |
| `packages/spark-engine/src/game/modules/ui/channels/ImageChannel.ts` | `overwritten`, `emptied`, `_cleared`, `_sent`. Shows, hides, animates, clears and restores the pictures of a target. |
| `packages/spark-engine/src/game/modules/ui/channels/SentPictures.ts` | `_undrawn`, `_sent`. What each target was sent and when each picture is due, so that a picture the player has not seen yet is taken back when the next line hides its place. |
| `packages/spark-engine/src/game/modules/ui/channels/TargetPatchChannels.ts` | No state. Holds `StyleChannel` and `AttributesChannel`: the styles and attributes a script sets on a target. |
| `packages/spark-engine/src/game/modules/ui/channels/PageChannel.ts` | `_column`, `_elements`, `_rendered`, `_options`, `_choose`, `_loaded`, `_resumed`, `_presented`. The page of a story shown as running text, with its choices. |
| `packages/spark-engine/src/game/modules/ui/channels/StreamRecorder.ts` | `_line`, `_closing`, `_loaded`, `_resumed`. Which entries each stream holds after a line. |
| `packages/spark-engine/src/game/modules/ui/channels/StreamChannel.ts` | `_mounted`, `_reveals`, `_typing`, `_typed`, `_presented`. Draws the entries of the mounted streams, leaves out of one drawing the entries that drawing has emptied, and types them. |
| `packages/spark-engine/src/game/modules/ui/channels/StreamEntryViews.ts` | `_origins`. Builds, marks and moves the elements of one stream entry. |
| `packages/spark-engine/src/game/modules/ui/channels/HeldRooms.ts` | `_rooms`, `_putOff`. Keeps room in a stream for lines that wait to be shown. While one click shows a whole run, `holdOnce` and `holdEachLine` make it look for the rooms once rather than for each line. |
| `packages/spark-engine/src/game/modules/ui/channels/CastRecorder.ts` | `_before`, `_loaded`, `_resumed`, `_layers`. Which characters each cast holds after a line, and what each one shows. |
| `packages/spark-engine/src/game/modules/ui/channels/CastChannel.ts` | `_mounted`, `_pending`, `_hides`. Draws the characters of the mounted casts, leaves out of one drawing a card that drawing has emptied, and keeps a card until a timed hide of its picture has ended. |
| `packages/spark-engine/src/game/modules/ui/channels/TemplatedMounts.ts` | No state. Mounts the element of a stream or a cast and hands it to its channel. |
| `packages/spark-engine/src/game/modules/ui/channels/WriteTargets.ts` | No state. Whether a write must name its elements, because the target's name alone would reach others. |
| `packages/spark-engine/src/game/modules/ui/channels/TargetVisibility.ts` | `_indicator`. Shows and hides targets, choices and the waiting indicator. |
| `packages/spark-engine/src/game/modules/ui/channels/BeatPlayback.ts` | `_playing`, `_speaking`, `_voicedSpeech`. Whether a beat plays, and who speaks in it. Asks the page when a played beat's motions have ended (`ui/motion-ended`) and when a line's words have been painted (`ui/words-painted`). |
| `packages/spark-engine/src/game/modules/ui/channels/Cutscenes.ts` | No state. Plays and skips a movie. |
| `packages/spark-engine/src/game/modules/ui/channels/GameScreens.ts` | `_loading`, `_reported`. Opens the ending, and opens, updates and closes the loading layout. |
| `packages/spark-engine/src/game/modules/ui/channels/LineTexts.ts` | `_source`, the script place of the line on screen, which the warning for a line written to no element names. Keeps and drops the saved texts of that line. |
| `packages/spark-engine/src/game/modules/ui/channels/SavedContent.ts` | No state. Which saved text or picture an element shows. |
| `packages/spark-engine/src/game/modules/ui/channels/LoadedContent.ts` | No state. Whether the screen holds the content that a loaded state saved. |
| `packages/spark-engine/src/game/modules/ui/channels/UnwrittenTargets.ts` | `_kept`, `_cleared`. Empties and hides the targets that a redraw leaves without content, and puts back the text a menu keeps beside it. |
| `packages/spark-engine/src/game/modules/ui/channels/ContentRestorer.ts` | No state. Writes the saved content again after a load, a redraw or a mount. |
| `packages/spark-engine/src/game/modules/ui/channels/ReplayMounts.ts` | `_putBack`. Sets the mounted layouts, streams and casts aside while a route is replayed. |

### Layer 5: navigation

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/navigation/LayoutNavigator.ts` | `_pending`, `_restoring`, `_leaving`, `_mountWaiters`, `_work`, `_unknownVerbs`. Opens and closes layouts in the order a line writes them, without waiting for one layout's fonts before taking the next instruction, with their transitions, and mounts them ahead of a beat that opens them. |
| `packages/spark-engine/src/game/modules/ui/navigation/LayoutMounts.ts` | No state. Mounts one layout, in the slot of the layout that lists it when it is inside one, and draws the mounted ones again. |
| `packages/spark-engine/src/game/modules/ui/navigation/MountedLayouts.ts` | `_showings`, `_roots`. The layouts that are mounted. |
| `packages/spark-engine/src/game/modules/ui/navigation/OpenShowings.ts` | `_afterBeat`. Which layouts the state says are open, and which will be after some instructions. |
| `packages/spark-engine/src/game/modules/ui/navigation/ReplayedBranches.ts` | `_standing`, `_changes`, `_source`, `_resumed`, `_outdated`. Which branch each open layout shows around the elements that take lines, while a route is replayed and no layout is mounted, until the first line after the replay is shown. Saved with the route's checkpoint, with what each branch read. A route carried on from a checkpoint keeps the saved branches; where a layout or a component was edited since, the route is replayed from its start instead. |
| `packages/spark-engine/src/game/modules/ui/navigation/LineClaims.ts` | No state. Whether an open layout, or a closed one, shows a line with these labels in an element. |
| `packages/spark-engine/src/game/modules/ui/navigation/ScreenLayouts.ts` | No state. Mounts the first layouts, opens the starting ones, mounts the open ones again after a load, and refreshes them when the story's values change. |
| `packages/spark-engine/src/game/modules/ui/navigation/ClosedLayouts.ts` | No state. Forgets the saved texts, pictures and style pictures of layouts that a beat closes. |

### Beside the layers

Three collaborators read the story for lines that have not been shown yet. They hold to no layer, and live in `utils/`.

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/utils/standingBranches.ts` | `_kept`, `_bound`. One reading of the branches around a layout's line elements, in which each condition, argument and list is read once. |
| `packages/spark-engine/src/game/modules/ui/utils/templatedScopes.ts` | `_failed`, `_shown`, `_now`, `_ahead`, `_lines`, `_loaded`. The scopes in which streams, casts and conditions on a line are read, kept for each line that waits. |
| `packages/spark-engine/src/game/modules/ui/utils/liveClears.ts` | `_refused`, `_known`, `_items`, `_now`, `_on`, `_written`, `_mounted`. Which targets a line clears when `#clear` holds a script value. |
| `packages/spark-engine/src/game/modules/ui/utils/liveStreamSettings.ts` | `_refused`, `entryProps`. The settings of a stream whose props hold script values. |

### Parts of one collaborator

These files hold what one collaborator or one group of them needs, and are not built by the wiring.

| File | Owned state and responsibilities |
| --- | --- |
| `packages/spark-engine/src/game/modules/ui/inspect/layoutFonts.ts` | `names`, `props`, `_expanded`, `_names`, `_byFamily`, `_referenced`. Finds the fonts a layout uses, for `LayoutCatalog`. |
| `packages/spark-engine/src/game/modules/ui/media/MorphReports.ts` | `_stills`, `_conflicts`. Warns about morphs that cannot run, for `MorphCoordinator`. |
| `packages/spark-engine/src/game/modules/ui/media/StyleBends.ts` | `_open`, `_serial`, `_latest`, `_doubted`, `_asked`, `_named`, `_askScheduled`, `_choices`. The changes of a style picture that run as motions, for `StyleImageController` and `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/media/StyleChoices.ts` | No state. Which style picture an element shows before and after a change, for `StyleBends`. |
| `packages/spark-engine/src/game/modules/ui/media/StyleImagePort.ts` | No state. The ports of the two above and of `StyleImageController`. |
| `packages/spark-engine/src/game/modules/ui/media/pictureChanges.ts` | No state. The changes between two pictures, for drawing ahead. |
| `packages/spark-engine/src/game/modules/ui/media/themeVariables.ts` | No state. The CSS variables of a theme, for `PictureResolver`. |
| `packages/spark-engine/src/game/modules/ui/reactive/ScopeRefArena.ts` | `_refsOf`, `_live`, `_undisposed`. The story values each scope holds, for `VmBindingRuntime`. |
| `packages/spark-engine/src/game/modules/ui/reactive/RegionLifetimes.ts` | `_regions`, `_gone`. Which regions still live, for `ReactiveTreeReconciler`. |
| `packages/spark-engine/src/game/modules/ui/reactive/reactiveRegions.ts` | No state. The regions, scopes and views the reactive tree is made of. |
| `packages/spark-engine/src/game/modules/ui/reactive/storyValues.ts` | No state. The kinds of value that cross the VM's surface, and what a binding read. |
| `packages/spark-engine/src/game/modules/ui/reactive/ReactiveTreePort.ts` | No state. The port of `ReactiveTreeReconciler`. |
| `packages/spark-engine/src/game/modules/ui/compose/Composition.ts` | No state. The composed beat, and what waits for its motions. |
| `packages/spark-engine/src/game/modules/ui/compose/Presence.ts` | No state. The records of `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/departures.ts` | No state. Finds and cuts the picture exits of `PictureExits`, and runs work once a group of departures is gone. |
| `packages/spark-engine/src/game/modules/ui/compose/PresenceStyles.ts` | `_inlineLayout`, `_inlineResize`, `_roots`. What an element's presence blocks and inline styles can move as it arrives or leaves, and the element whose style decides it, for `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/shownLater.ts` | No state. Keeps a leaving element on the page while a later show waits, and gives it its own end back, for `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/ShownContents.ts` | `_contents`. Which kinds of content, text or a picture, each element shows, and the rewrite of what stands inside an element that stops leaving or has left, for `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/StandingElements.ts` | No state. Whether an element that no line has shown draws anything, so that a hide of it plays its `@hide`, for `ImageChannel`. |
| `packages/spark-engine/src/game/modules/ui/compose/PictureExits.ts` | `_exits`, `_fading`. The hides with a clause that the page still plays, what waits for them to end, and which elements they still fade, so that a show turns those round, for `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/Returns.ts` | `_continued`. Which leaving element an arrival continues, found by the place both stood in, and when the old one is let go, for `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/compose/GroupTurn.ts` | `_open`, `_followers`. Whether a group that waited is coming in, and what runs once its batch is sent, for `BeatComposer` and `SwapGroups`. |
| `packages/spark-engine/src/game/modules/ui/compose/WordWaits.ts` | `_texts`, `_animatesSize`. Which texts of a beat wait for their box, and the question that asks the page when it has settled, for `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/WaitHolds.ts` | `_hold`. What a `wait` on an opened, closed or cleared layout holds, the words or the end of its line, until the page says the motion has ended, for `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/LeftWrites.ts` | `_left`. What a line still held when the story left it, for the next batch of `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/ShowingMarks.ts` | `_showingSent`, `_lineSent`. What the page was last told is showing and which line it is on, for `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/PassingLines.ts` | `_passing`, `_sentAs`, `_passedInStep`, `_wentAlone`. The batch of a line that only changes the stage, kept so that it goes to the page as one batch with the line after it, and what sends it earlier, for `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/settledMessages.ts` | No state. The messages that leave the page as it stands once the motions of some beats have ended, for `BeatComposer`. |
| `packages/spark-engine/src/game/modules/ui/compose/ComposePort.ts` | No state. The port of `BeatComposer`, and `MessageWire`. |
| `packages/spark-engine/src/game/modules/ui/compose/BeatMotionPort.ts` | No state. The port of `BeatMotions`. |
| `packages/spark-engine/src/game/modules/ui/compose/PresencePort.ts` | No state. The port of `PresenceTimeline`. |
| `packages/spark-engine/src/game/modules/ui/channels/TextPort.ts` | No state. The port of `TextChannel`. |
| `packages/spark-engine/src/game/modules/ui/channels/ImagePort.ts` | No state. The port of `ImageChannel`. |
| `packages/spark-engine/src/game/modules/ui/navigation/layoutPaths.ts` | No state. The path of a layout inside the layouts that list it, and its key. |
| `packages/spark-engine/src/game/modules/ui/navigation/layoutTree.ts` | `indexes`. Which layouts each layout's slot lists, indexed once for each compiled program. |
| `packages/spark-engine/src/game/modules/ui/navigation/openLayouts.ts` | No state. The open layouts after some instructions, as plain records. |

## The story VM and the values it lends

Every read of the story goes through the one `Vm` of the game (`docs/engine/vm-surface.md`), and `VmBindingRuntime` is the only file of the UI that calls it. The other files take its types.

A binding can return a table or a function. The VM lends it as a numeric id, and the id stays good only while someone holds it. `ScopeRefArena` holds the ids for a scope: the parameters of a component, the loop variables of one row.

| When | What releases the scope's values |
| --- | --- |
| A branch, a row, a component or a slot closes | `ReactiveTreeReconciler.removeGroup`, once its elements have left |
| A stream entry or a character is removed | `StreamChannel` or `CastChannel`, through `removeGroup` or `destroyGroup` |
| A layout closes | `PresenceTimeline`, which destroys the element once its closing motion ends |
| The page is drawn from nothing, or a replay replaces it | `ReactiveTreeReconciler.endRegionsWithin` |
| A line that waited is shown or dropped | `TemplatedScopes` |
| The game resets or is destroyed | `ScopeRefArena.releaseAll` |

Nothing waits for the garbage collector. A test can ask for a report of every scope that was collected while it still held a value (`ScopeRefArena.reportUndisposed`). `packages/spark-engine/test/ui/scopeRefs3467.test.ts` counts the held values after each of these.

## The element tree's revision

Each `ElementTree` counts its own changes in `_revision`. A search for a target is kept until the count moves, so two games in one worker never empty each other's searches (`I-3873`). `screenEdits` counts only the changes that a redraw would have to undo, and `ScreenStanding` compares it to say whether the screen still shows what was restored.

## Recorders and channels

A stream or a cast is two files. The recorder decides from the state, the layouts and the line which entries there are, and writes them to `UIState`. It runs the same in a route search, where nothing is drawn. The channel draws what the recorder recorded on the mounted elements, and holds nothing a save needs.

`UIStateStore`, `LayoutCatalog`, `StreamRecorder` and `CastRecorder` know neither the connection, a message nor an element, so a host that is not a web page can use them as they are.

## Ports

Each port is declared beside its collaborator and implemented in `wiring/`. A unit test passes a plain object instead.

`UIHost` (`packages/spark-engine/src/game/modules/ui/wiring/UICollaborators.ts`) is the one thing `UIModule` gives the wiring. A builder may take the type of `Game` from it, because three collaborators read the interpreter's queue and the running program, and passes on only what a port asks for.

## Static ESLint boundaries

`eslint.config.js` enforces these in every import form. `test/eslint.config.test.mjs` verifies each one, and `packages/spark-engine/test/ui/uiArchitecture.test.ts` holds this document to the source.

1. **Size limits** (`docs/size-limits.md`, `I-3461`): `max-lines: 900`, `max-lines-per-function: 100`, `complexity: 25`, `max-params: 7`. `UIModule.ts` and the files of the layers and of `wiring/` have no entry in `scripts/size-limits-baseline.json`.
2. **Upward boundary** on `packages/spark-engine/src/game/modules/ui/{state,inspect,tree,media,reactive,compose,channels,navigation}/**`: no file imports `UIModule`, another module class, `Coordinator`, `Game` or the story VM's own modules (`packages/sparkdown/src/ts-vm`, `packages/sparkdown/src/program`). `LayoutNavigator.ts` alone names the type of `AssetModule` in its port.
3. **The wiring** on `packages/spark-engine/src/game/modules/ui/wiring/**`: the same boundary, except that a file may take the type of `Game`.
4. **One caller of the VM** on `packages/spark-engine/src/game/modules/ui/**`: only `reactive/VmBindingRuntime.ts` imports `@impower/sparkdown/src/vm` at run time. Every other file imports its types.
5. **Pure files**: `UIStateStore.ts`, `LayoutCatalog.ts`, `StreamRecorder.ts` and `CastRecorder.ts` import neither `Connection`, a message class, `Element` nor `ElementTree`, and take only types from the channels.
6. **Reverse boundary** on `packages/spark-engine/src/game/modules/ui/classes/UIModule.ts`: it imports neither `MorphBakeService`, `styleSubjects` nor the node types of a compiled layout.
