# Asset preloading and unloading

This document specifies how the Spark engine loads assets ahead of need, waits for them when it must, and releases them. It is the reference for the `sceneAssets` compiler channel, the `assets/*` message protocol between the engine and the page, the `load` syntax, the `loading` layout, and the `assets` config block. For the internal decomposition of `AssetModule` into `AssetItemResolver`, `SceneAssetPredictor`, and `AssetPinCoordinator`, see [Asset module architecture](./assets-architecture.md).

## Goals

A portrait, backdrop, font, or sound is never shown or played late. In the editor's cursor preview, the line under the cursor loads first and the lines PLAY would show after it load next. In play, lines are not delayed by loading, memory stays bounded, and an author can put a customizable loading screen at any scene transition.

## Model

Two loaders share one cache.

Dynamic prediction runs by default. From the current beat, the engine keeps the assets of the next `predict_distance` beats loading, through every branch in document order, spilling into the scenes the current one loads or diverts to. Prediction never blocks; it fills the cache while the reader reads.

Explicit loads are written by the author. `-> load Name` shows the `loading` layout, loads scene `Name`'s assets (and a world named `Name` if one is defined), hides the layout, and diverts. It is the one-token form of Ren'Py's show-a-screen, `start_predict` everything, `pause predict=True`, hide, jump.

Every line waits for its own images and audio before it displays. That wait is the correctness backstop; prediction is what makes it rarely wait.

## Units

A scene (`scene … end`, the flow the program's accessor names for an address with `sceneAt`) is the unit of loading. A branch (`branch … end`, a stitch inside the scene) shares the scene's set. Functions called from a scene do not count as leaving it. Root-level content is the pseudo-scene `0`.

## Asset kinds

Visual: images, including filtered (`name~filter`) and layered (`a+b`) variants, and fonts. Timed: audio and video.

Play loads both groups. Preview predicts what play would predict from the same line, with two differences: it predicts audio only while beat audio is on, and never video, because a stopped preview plays neither otherwise. The beat under the cursor itself goes through the restore gate before the preview writes anything.

Fonts load per layout. A font is needed by a layout when a style that applies to that layout's elements references it, directly by family name or through the `--font-<name>` variable. The fonts of `main` load at connect; the fonts of another layout load when it opens (and are prefetched when a predicted beat opens it); a layout's fonts are released when it closes.

Synth audio (character voices, the typewriter) is generated per line with a tone suffix in its key and is never cached. A synth buffer lives on its player and is dropped when the player stops.

Video is a cache kind, loaded in play only. Playback builds on it as the video contract at the end of this document describes.

Worlds (authored JavaScript modules) load only in play, through `load`.

## The cache

One cache on the page with two budgets. `predict_cache_size` (megabytes) bounds the prediction pool: the entries that are neither pinned nor displayed nor playing, and the drawings made ahead that no shown picture uses, evicted as [Eviction](#eviction) describes once the pool exceeds it; `0` means never evict. `load_cache_size` (megabytes) bounds what the `load:` pins may hold between them; `0`, the default, means a `load` keeps its whole scene. Pinned bytes never count against the prediction pool, so a loaded scene does not shrink what prediction may keep for the scenes after it. Entries are keyed by image src, font src plus descriptors, audio load key, or video src. An entry is resident when its bytes are local and usable: an image after its `load` event, a font after its `FontFace` is added to `document.fonts` and loaded, audio after `decodeAudioData`, video once its bytes are held in a blob with an object URL. The `load` and `error` events are the completion signals for images because they fire as soon as the bytes arrive, wherever the page is. `decode()` is only a warm-up on top: the cache asks for it after `load` and waits at most `decodeTimeoutMs` (1.5 s) for it, because Chromium settles that promise as part of producing a frame, so it never settles while the page produces no frames (a hidden tab, a throttled embedded view) and can reject for reasons unrelated to the image.

An image is loaded into the document, as a CSS background on a hidden element that stays there while the entry is resident; the `Image` object for the same url is the completion signal and the source of the size estimate. Chromium reuses a picture loaded that way for every later use of the url: a background, a `mask-image`, an `<img>`. A picture loaded through an `Image` object alone is reused by a later background but not by a mask, and a picture loaded through a mask is reused by nothing but masks. The renderer paints a portrait as a background and its shadow layers as masks of the same url, so an image warmed any other way is fetched again the moment it is displayed, a frame or more after the line's text.

A layer file of a layered picture, an image item marked `layer`, is also read for its traits once it is resident: the page fetches its bytes and reads its header for animation and a colour profile. With `trim_layers` on, a layer file that is neither animated nor profiled is trimmed too. A worker decodes the bytes with `createImageBitmap`, finds the box of its pixels whose alpha is not zero, grows it by 2 pixels inside the file's canvas and, when the box is smaller than the canvas, crops a second bitmap to it. The entry then holds that bitmap, its box and the file's own size, and the compositor draws the bitmap at its box inside the picture's rectangle. The hidden element stays, so a CSS background or mask of the same url still paints at once. The trait read and the trim are part of the load, so a line waiting for the layer waits for them too. A file whose trim fails, or a browser without `createImageBitmap` or `OffscreenCanvas` in a worker, keeps the untrimmed entry, silently. The worker is created on the first trim and stops after a second with nothing to trim. A layer file the page draws any other way is made whole: a picture that keeps its CSS drawing (an animated or profiled layer file, layer files of different sizes, a size or position the compositor cannot read) a layered morph picture whose artifact failed or is static, and every src of an image write that no canvas picture of that write covers (a mask, a single image beside a layered one) call `keepWhole` with their srcs. An entry becoming resident is counted from its state at that moment, so a `keepWhole` or a switch change that lands while it is still loading is not lost. A whole entry lets go of its trimmed bitmap without closing it, since a picture on screen may still draw it, counts at its natural size again, and its src is remembered for the session, so it is never trimmed again, even when a later picture loads it as a layer; a trim still in flight for it is closed when it arrives. Turning `trim_layers` off lets go of every trimmed bitmap the same way.

Bytes are estimated per kind: raster images as `naturalWidth * naturalHeight * 4` with a floor of 256 KiB, and a trimmed layer file as its box's `width * height * 4` with the same floor; SVG variants as 1 MiB each, because the browser holds a resident SVG as its parsed document and rasterizes it at paint for the displayed size only, while its intrinsic size is whatever its viewBox says (a 100 KB portrait on a 5760 by 3240 viewBox is not 75 MB); fonts and video by response size; audio as `length * numberOfChannels * 4`.

Pinned entries never evict. Pinned: what is displayed, playing, or used by a mounted layout; the sets brought in by explicit loads while their scene is current or on the ink callstack; the assets a line or layout mount is waiting on.

### Eviction

Files and drawings made ahead are given room in one order, by the number of lines that show text the story can still reach up to theirs, a line's files before its drawings, and the nearest line that loads something always has room: its files even above the limit, its drawings up to the limit.

A movement's in-between frames are the one exception: those of the nearest line in the list of pictures to draw count as its drawings, after its still ones, and those of a line further on come after the files and still drawings of every line, nearest first, so they take only the room to spare. They are drawn once their line is the nearest one. A portrait's still drawings are its rest look and each look its switching morphs can show. How many frames a portrait plans does not depend on the files, so it plans the same frames ahead as when it is shown.

A prediction names, for each file, the first line ahead that uses it, and the list of pictures to draw ahead names each picture's line by the same count: line 1 is the line after the one on screen. The page walks both from the nearest line on and gives each the room `predict_cache_size` leaves after what comes before it, so a drawing never waits for the files of a line further on. The files of the nearest line that has any always have room, so one line larger than the limit takes the pool above it, and then nothing further ahead has any; that line's drawings may take the whole limit beside them, so its files never leave its pictures undrawn. A file whose size is not known yet has room while any is left. Pinned files, files displayed or playing, and drawings a shown picture uses take no room.

When the prediction pool exceeds `predict_cache_size` after an item becomes resident or a drawing is made, the entries no predicted line uses go first, least recently used first, except those touched this tick. Then go the predicted files without room, those of the furthest line first, except those a gate, a hint or a notice asked for this tick. A predicted file with room is never evicted. The drawings beyond the room their line has go when a list of pictures to draw starts or ends, when a drawing is let go, and when the files dropped were not enough: those the latest list no longer names first, then those furthest ahead.

The page hears of the next lines' files as a line displays, and of their pictures only once it has settled. Both messages carry `linesShown`, how many lines that show text the run had shown when their lines were counted, so in between the drawings of the last list count at the line they named less the lines shown since, and never nearer than line 1, whatever order the messages arrive in. The stopped preview, where the caret moves freely, and a route the game simulates count no lines, and its drawings count at the line they named until the next list.

The page remembers the size of a file it evicted. A predicted file without room is not queued, so a line that passes does not load it again. It is queued once it has room, which a drawing gives back when its line has shown, or once its line is the nearest one, so a file dropped for a nearer line's drawing costs one more read. For a file that was evicted before, the predicted files on screen or playing and the drawings a shown picture uses count as taking room, because their room is gone again with the next line; without that, two backdrops of different sizes shown in turn would load it again on every other line. A change to the file forgets its size.

Dropping an image releases the element and closes a trimmed layer's bitmap, except that a changed file's entry, dropped while a picture on screen still shows it, lets go of the bitmap without closing it; a font goes through `document.fonts.delete`; audio drops the buffer; video revokes the object URL.

## Unloading follows the arrows

`-> load Y` from scene X replaces X: X's explicitly loaded set is dropped as soon as Y is entered, except what Y also uses or what is still displayed or playing.

`-> load Y ->` (tunnel) and `<- load Y` (thread) return to X, so X's set stays pinned until Y returns, and Y's set is dropped when it does.

A predicted asset that has loaded is never dropped early; [eviction](#eviction) decides. One that is still queued leaves the queue when a later prediction no longer names it.

## Partial loads

`load_distance` caps how many beats of a scene a `load` waits for. `0` means the whole scene.

By default a `load` pins its whole scene. With `load_cache_size` set, the `load:` pins share that many megabytes between them, so a caller kept on the callstack by a tunnel leaves less for its callee; a scene that does not fit pins as much as fits in flow order, warns once in the console, and streams the rest through prediction as it is reached. A load never blocks on more than the cap.

## Requests, pins, and priorities

Requests carry a priority and, when they must be waited for or kept, a pin.

Priority 0 is the express lane: a line's gate, the checkpoint restore gate, a layout mount's fonts, and the guess at the preview cursor's beats, which the player's worker makes and the page prefetches the moment the cursor lands, before the route to it is planned, because the restore gate will ask for most of those. The guess resolves each picture the way the gate does, at its morphs' rest pose and with the files of a layered bitmap picture marked as layers, so both name the same requests. The express lane runs beside the background lane, not inside it: up to six gate loads run alongside whatever background loads were already in flight (a gate held behind one holds a reader), and a queued gate goes ahead of every queued hint. The cursor hint, an unpinned priority 0 request, gets four of the six slots, so a burst of hints never fills the lane the gate arriving next needs; each hint replaces the last, whose unstarted items leave the lane, because a cursor moving faster than the loads must not queue every beat it passed ahead of the one it stops on, and a gate whose pin is released while it is still queued leaves the lane the same way; an item that leaves the lane goes to priority 1 while an explicit load's pin still waits on it or the current prediction names it for its nearest line, since those are the priorities they asked for, to priority 2 while the rest of the prediction or a file-change notice names it, and out of the queue otherwise. A gate whose load failed once is retried from the head of the lane, ahead of the hints, as someone still waits on it. While an entry held by a gate pin is queued or in flight no prefetch starts, because every load in flight shares the service worker's time with the gate (a filtered SVG is a filter pass in the worker before it is bytes), and someone is waiting on the gate while nobody waits on a prefetch. The pause is keyed to the gate pins, not the loads: a gate stops pausing the moment its pin is released, settled or not, since the engine's own timeouts bound its wait and the page must not keep waiting on its behalf; a hint pauses nothing, and neither does an explicit load's pin. Priority 1 is an explicit load's set, waited on behind the loading layout, so it keeps its slots while a gate runs. The prediction's nearest line ahead that shows pictures takes priority 1 too, with the lines before it, so the next line's pictures load beside the shown line's gate rather than after it, and a click that reaches that line finds them loading or loaded. Priority 2 is the rest of the prediction inside the current scene, and priority 3 the rest of its spill into loaded and successor scenes, in play and in preview alike. A later request for a queued key at a better priority moves it forward.

A prediction is one whole list, even when it arrives in two messages. A new one puts its own items first in their order and drops every queued item only the last one named, so a cursor or a reader that passes many lines faster than they load leaves nothing of the passed lines in the queue. It never drops an item a gate, an explicit load or another pin names, an item the current hint names, or an item loaded because its file changed. A load already in flight cannot be cancelled and finishes, but one in the express lane for a passed line gives its express slot back at once, so the picture the reader is on does not wait for it. Filtered SVGs are the exception, because the service worker renders them on one thread: at most six are in flight at a time, passed lines included, and prediction past the nearest line starts them one at a time.

Pins: `restore` (released when the restore gate settles), `beat:<id>` (released when the line displays), `layout:<name>` (released when the layout closes), `load:<flow>` (released, and dropped, when the flow leaves the callstack). The page derives two more pins itself and never receives them: the srcs of the image elements currently in the overlay, and the keys of audio players currently playing.

Four background requests may be in flight at once, and up to six gate loads, or four hints, in the express lane beside them. Assets are served through a service worker that relays to the editor, so an unbounded burst puts the first-needed asset behind every other one. A request that fails is retried up to three times, then left alone for five seconds; a request after that cool-down starts a fresh set of attempts, and a change to the file clears the failure at once. A load that has not settled after sixty seconds counts as a final failure, with no retry until the cool-down, so a fetch the service worker never answers cannot hold its slot for the session; the limit is generous because a cold service worker generating a scene's filtered SVGs has taken over twenty seconds for one file, and a load that times out cannot be cancelled, only started over. The cool-down exists because a cold editor start can answer the first requests with 404s before its service worker and file mirror are ready, and those files must not stay blacklisted for the session.

## Message protocol

Messages travel between the engine (`AssetModule`) and the page (`AssetManager`). Progress is a notification because the engine routes requests only to its first module.

```ts
type AssetItem =
  | { kind: "image"; src: string }
  | { kind: "font"; src: string; family: string; weight?: string; style?: string; stretch?: string; display?: string; unicodeRange?: string }
  | { kind: "audio"; params: LoadAudioPlayerParams }
  | { kind: "video"; src: string };

// assets/configure  notification  { predictBytes: number; loadBytes: number }
// assets/load       request       { items: AssetItem[]; priority: 0 | 1; pin: string; pinBudget?: number }
//                                 -> { loaded: string[]; failed: string[]; pinned: string[] }
// assets/prefetch   notification  { items: AssetItem[]; priority: 1 | 2 | 3; replace?: boolean; lines?: number[]; more?: boolean; linesShown?: number }
// assets/release    notification  { pins: string[]; drop: boolean }
// assets/progress   notification  (page -> engine) { pin: string; loaded: number; failed: number; total: number }
```

`assets/load` resolves when every item is resident or has failed; a failed item counts as settled so a gate never waits for ever. The page pins the loaded items in order while the bytes held by the `load:` pins stay under `pinBudget`, or under its configured load cap when the request carries none, and reports which ones it pinned; the rest stay resident but unpinned. A gate pin is never capped. `assets/release` with `drop` evicts what is left unpinned immediately, unless a derived pin still holds it. A queued item that a drop leaves unpinned is cancelled rather than loaded for nothing.

`replace` says which list an `assets/prefetch` belongs to: `true` starts a new prediction in place of the last, `false` continues the one that just started, and a message without it names files that are wanted whatever is predicted, such as files that changed. An empty prediction is sent as one message with no items, so it still replaces the last. `lines` gives each item of a prediction its line for [eviction](#eviction), and counts on from one message to the next; without it, items at priority 1 are line 1 and the others are the furthest. `linesShown`, on the first message of a prediction, says how many lines the run had shown at the line these are counted from. `more` marks every message of a prediction but its last: the page drops nothing until the last one has arrived, so a file a later message names is not taken for one no line uses.

The page answers every `assets/load`, including one with no items. Every engine emit path checks `silent` (the game is destroyed, or it is simulating a route) so the never-connected route-simulation game emits nothing.

## Waiting

A line waits for the images its instructions show and the audio they play. Loads for both start in the same call, so the wait is the slower of the two, not the sum. `beat_timeout` bounds the wait; on timeout the line displays anyway and a warning names the missing keys. A file that outlasted a wait, or that failed, is given up on: its load goes on, or is retried in the background, and no later line, layout or restore waits for it until it arrives. The page leaves a given-up picture out of the beats it fires and shows it with the next beat after it arrives; a loop starts on arrival if the game still holds it, and a one-shot sound that arrives after its line started stays silent.

A resident image file is not ready to show: the browser decodes it, uploads it and rasterizes it when it is first painted. In play, a line whose beat is timed therefore also waits until the page has painted each image file it brings in, other than the SVG files drawn on a canvas, at the size it will show at. The page paints it in one clipped pixel at an opacity of 0.005, which is too faint to see and enough for the browser to do all of that work, and the browser's `element` performance entry for it says the work is done. A browser that reports no such entries gets four frames instead. A canvas that draws image files is painted the same way, since its pixels are uploaded only when it is painted. The list of pictures to draw ahead names these images too, so they are normally painted while the line before is on screen, and the wait finds them done. The line after the one on screen has its images painted again with every list, because the browser may have let them go. A file that cannot be decoded, and a page that is hidden or draws no frames, holds nothing up.

A layout mount waits for its fonts.

A checkpoint restore waits for the images and fonts the checkpoint displays, bounded by `beat_timeout`, except the pictures on targets the connect clears (a portrait shows only with the beat that writes it), which the restore does not write and the gate does not wait for. Preview has no running clock, so this is how preview avoids showing a restored backdrop late. The beat under the cursor has a gate of its own, at preview: the preview runs the story to the beat's flush exactly as play does, from the loaded checkpoint or, when the route to the cursor failed, from a reset story, holds the flushed instructions back instead of building the coordinator that displays them, waits until the pictures they show are resident (priority 0, a pin of its own, `preview:<n>`, bounded by `beat_timeout`, after which the beat displays anyway), and then displays them, so the line and its portrait land together; a beat with no picture, or whose pictures are already resident, displays at once. With beat audio on, the gate also loads, beside the pictures, the looping sounds heard at the beat that are not already playing and, when the beat is played, the beat's own sounds, and the beat displays once both have arrived; with beat audio off it asks for no sound. One update has one `beat_timeout`: the layouts' fonts, the restored pictures and the beat's gate share it, so each gate gets what the ones before it left. The player's worker waits for the preview to settle before it closes the reconcile pass, which is when the page sweeps the elements the previous preview left, so a write that lands after the wait is never swept. What displays together is the story's decision as it runs (a `[[hide]]` or a conditional between two image lines displays nothing and the two show together, a line of dialogue between them ends the beat, a divert carries the beat into the next scene's first beat, a beat can name any number of pictures), so nothing read off the source can say it, and the beat itself can. The layouts' bindings refresh when the beat displays, as they do in play, so nothing the beat changed shows before its line does; a handler that runs while the beat waits repaints the layouts from the story's state, which the beat has already changed, as it does in play when a handler runs while a beat's own gate waits. The choices the last displayed beat presented leave before the wait, after the beat's pictures have been asked for, so none of them can be clicked while it waits, and a run that stops short takes them away too; the game remembers the targets the beat presented (a route replay presents none), so a beat that presented none costs the page nothing. On the Game Preview's path the connect takes them: it clears every transient target out of the page and out of the module's state and forgets them for the game, so a preview after a connect sends nothing for them on either route, and the preview's own clear is for a host that previews without a connect between. The execution report is what the run executed, taken when it stopped, so nothing a handler runs during the wait is in it. The interpreter's own prefetch of the names it parses is skipped while the flush is held, since the gate asks for them next. A run that stops short of its flush (at a breakpoint inside the beat, or as a runaway) displays nothing, as in play. A preview that starts while another waits takes over, whether or not its point resolves, and so does a load, a recompile, a reset, a start, a connect, a debug step, or the game's destruction: the earlier preview's wait ends at once and it displays nothing, its point previews again when asked, and its pin goes with the next beat's gate, right after that gate's request, or when its own load settles, or with the game, whichever is first, so a picture still queued for the beat the cursor has left leaves the queue once the beat the cursor is on has asked for its own, and one already in flight gives its express slot back; a release before that request would let the page's background queue, which pauses while a gate is pending, start loads beside the picture the next beat waits on, so the queue stays paused between the two, and the connect's own gates (the layouts' fonts, the restore) settle before that request, so they do not release it. When nothing waits (the next beat needs no gate, the take-over's point resolves to none, a debug step, whose beat displays at once, play begins with a beat that needs no picture) the pin goes at once and the queue resumes. A repeat of the point whose preview is waiting settles with it. With `beat_timeout` at 0 the wait is unbounded, as every gate's is: the beat displays when the page answers or the next update takes the preview over. `preview()` resolves to the address previewed, and to null both for a point that resolves to none and for a preview taken over while it waited. The worker's display stands down likewise when a newer display, or PLAY, overtakes it while it waits, so the elements the newer display's reconcile pass adopted are swept by that display alone. Nothing runs for a point the program no longer knows (a remembered preview point the last edit removed); a point inside a function runs the function's body from its start, which runs out of content before it shows a picture, and the gate follows what that writes.

A `load` beat waits for its pinned set and its world, bounded by `load_timeout`, and for the loading layout's minimum display time.

Nothing else is waited for. Instant displays and route simulation bypass every wait.

## The `sceneAssets` channel

The compiler publishes `program.sceneAssets`, keyed by top-level flow name (a scene, a function, or `0` for root content), the same key the program's accessor gives for an address (`ProgramLocator.sceneAt`, docs/engine/binary-program.md, Addresses).

```ts
interface SceneBeat {
  address: ProgramAddress;
  text?: true;
  image?: string[];
  audio?: string[];
  layouts?: string[];
  loads?: string[];
}
interface SceneAssets {
  kind: "scene" | "function" | "root";
  beats: SceneBeat[];
  image: string[];
  audio: string[];
  layouts: string[];
  loads: string[];
  successors: string[];
  calls: string[];
  dynamic?: true;
  dynamicBases?: string[];
}
```

`beats` lists, in document order, every beat that references an asset or shows text, under the address the accessor gives for it, with the names it references and `text` when its line shows text: on the program engine one record per beat, under the address of its `LineStart`, with a choice's entry and its body before the next choice's; on the current engine, until it is deleted, one per runtime leaf, under its runtime path, which nothing outside the engine reads. Document order is execution order for straight-line content; branches follow in document order. Image names are the tokens after `+` splitting, verbatim (`bunny~hat` stays `bunny~hat`; the engine canonicalizes). Audio names are bare asset names. `layouts` holds the targets of `[[open …]]`, and of `[[open … to …]]` the layouts named after `to`. `loads` holds the targets of `[[load …]]`, which every `load` arrow lowers to. A line shows text when the `text` of its display call, or any text part of its `parts` (a choice with tags), holds a character that is not white space outside its `[[…]]` and `((…))` directives, or an interpolated value outside them. Directive brackets inside a raw span are text. A line holding only directives shows none, and displays with the next line that does.

`image`, `audio`, `layouts`, and `loads` are the unions over the flow's beats, in first-use order, including the beats of every function the flow calls. `successors` lists the flows reachable by absolute diverts, tunnels, and threads, excluding the flow itself and functions. `calls` lists the functions invoked. `dynamic` marks a flow whose directives or diverts contain names only knowable at runtime; the static set is then a subset, and `dynamicBases` carries the static prefix of each dynamic image name so variants of that base can be warmed.

On the current engine the channel is captured during the runtime-tree location walk, which is incremental per flow: a flow whose source did not change contributes its cached capture without being walked. A compile with statement chunks has no such walk and reads the channel from its chunks (`captureProgramAssets`), each flow's statements in the order the root keeps them. The channel is absent when the compile threw.

Names that cannot be known statically are handled at runtime: the interpreter reports every asset name it parses before the line's gate runs, so an interpolated name is in flight as early as it can be.

## Prediction

The engine keeps a per-flow index from address to beat index. It takes the beats after the line on screen: first the lines a stream has read ahead and not shown yet, with the files the story gave them, then those after the current address, through the `predict_distance`th beat that shows text (or the rest of the flow when `0`): only a beat that shows text spends distance, so a stretch of story with nothing to load spends it as much as one that loads on every line, and the directive lines before a beat that shows text fall inside the window with it. Once the line on screen sits in one arm of an `if` or a choice, the window leaves out the arms the story did not take, which it can no longer reach, for the files as for the pictures drawn ahead, and the scenes only those arms lead to: `SceneAssets.arms` holds, for each scene that nothing outside an `if` or a choice leads to, the arms that do, and a scene is left out while every one of them is another arm of a decision the line on screen sits in. Inside a `while`, `for` or `repeat` nothing is left out for a decision within that loop, since the next turn can take the other arm (a loop's body has a negative number in a `scope`). An arm is the body of an `if` or the lines under an option: a scene that an option leads to on the option's own line (`+ Go -> cellar`), or that an arm of a `match` leads to, has no arm in the table and stays listed. When the window passes the end of the flow, it continues into the flow's `loads` targets, then its `successors`, each from its first beat, until the distance is spent; the lines of each are counted from the line the way to it ends at, and the scene with the nearest first line comes first. It resolves every image, every font of every layout, and, in play, every audio and video name in the window, and prefetches the beats through the nearest one that shows pictures at priority 1, taken from the spill when the current flow shows none ahead, the rest of the current flow at 2 and the rest of the spill at 3. A window with no pictures has no priority 1 part. The prediction is made at scene entry and after every displayed beat, and each one replaces the last. After Skip back, Skip forward or a loaded save, it and the list of pictures to draw ahead start from the line then on screen, as they do when play first reaches that line. At scene entry the first line read and not shown is the one about to be shown, and its gate loads it, so the lines read after it are the ones ahead. A prediction that names the same files for the same lines as the one that stands, after the same number of lines shown, is not sent again, so an edit that changes only words sends nothing. A prediction stops standing when a project file changes, because the cache drops what it held of that file, and each run of PLAY starts with none standing. PLAY started from a previewed line shows that line's beat from the checkpoint and predicts from it.

Preview follows the same rule at the same points: the same beats ahead of the cursor's line, the same distance, the same spill and the same priorities, with nothing behind the cursor. Turning beat audio on predicts again from the shown line with its sounds, and turning it off predicts again without them, which drops the sounds still queued. The pictures drawn ahead come from the same beats in both modes. In play, a picture the next line changes is sent with that change, so the frames between are drawn too, and once for each picture it may change from when a condition before it is not decided yet; the preview shows a line with no change played, so it is sent as it looks at rest. The preview also keeps drawn the pictures its displayed beat shows, since every preview display rebuilds that screen. Moving the cursor pauses the drawing ahead from the moment the editor selects the new line until the preview has displayed it, so no picture is drawn for the old line while the new beat is pending; the page then draws the new line's pictures once that beat has painted.

The player's worker works out the same prediction the moment the cursor's selection arrives, before it plans the route to it, and sends it to the page (`player/previewHint`), so the fetches overlap the planning. The message carries two lists. The first is a guess at what the cursor's gate will ask for, sent as a hint in the express lane: the assets of the lines that display together at the cursor, or of the last line before it that names an asset. Nothing can run before the route is planned, so the hint guesses where the gate knows; a guess too wide takes express slots from the gate and one too narrow loses the overlap. The second is the prediction play would make from that line, which replaces the last one. Either list is left out when the page already holds it, and a hint with neither is not sent. The worker sends no hint while the game plays.

The worker also hints a highlighted suggestion before it compiles it: it reads the image directives, and the audio directives while beat audio is on, on the lines the suggestion's edit touches, resolves each name against the standing program as the gate will resolve it (a look the program does not name yet gets its attributes, and every look its morphs' rest pose), and sends those items alone. The prediction from that line follows when the suggestion's preview displays.

## Scene entry

The engine detects a scene change when the scene the accessor names for the executing address changes to a flow that is not a function. Every module receives `onEnterScene(scene, previous, stack)`, where `stack` is the set of scenes of the addresses the story will come back to (every thread's frames and a suspended thread's resume position), the flows a tunnel or thread will return to. The asset module then releases, with drop, every `load:` pin whose flow is neither the new scene nor on the stack, and runs prediction, in play and in preview alike.

## The `load` syntax

`load` may precede the first target of a divert, a tunnel call, or a thread: `-> load Name`, `-> load Name ->`, `<- load Name`. Each lowers to the directive `[[load Name]]` on its own line followed by the arrow. A tunnel-onwards or a multi-target chain with `load` is a diagnostic.

`[[load Name]]` and `[[load Name using fade]]` also work on their own, to load a world without changing scene, or to choose the transition. The directive starts its own beat so the loading screen never appears over a line of dialogue. The legacy `load <name>` action line produces the same beat.

A `load` beat: opens the loading layout with the `using` transition or `loading_transition` (adopting it if the author already opened it); requests the scene's beats in order, all or the first `load_distance`, at priority 1 under pin `load:<name>` under the page's load cap; loads world `Name` if `context.world` has it; writes progress into the layout; and when everything settles (or `load_timeout` elapses, with a warning) and `loading_min` has passed, closes the layout the way it opened and lets the beat advance. `load` requires a flow named `Name` when written on an arrow; `[[load Name]]` accepts a world-only name; a name that matches neither warns and continues.

In preview a `load` beat shows no layout, loads no world and waits for nothing. The scene it names joins the prediction of the beat that displays next, so moving the cursor away drops what is still queued of it. Route simulation skips it entirely.

## The `loading` layout

`loading` is an engine-managed layout, like `main`: opening another layout never closes it, checkpoints never record it, restores never mount it, and opening or closing it during preview or simulation is a no-op.

The built-in layout is a full-screen backdrop with a centered progress bar. Its root style carries `z_index = 1000` and `pointer_events = "auto"`, so it stacks above every other layout and swallows clicks. Authors replace it with `replace layout loading { … }` and restyle it with `override style.loading { … }`; both work with no engine involvement. Progress reaches the layout through the reactive `game.loading` table, a builtin define with no `store` props (so nothing of it is saved): the engine writes `active`, `name`, `loaded`, `total`, `progress` (0 to 1), and `percent` (0 to 100) into the live table in place, records the table as a reactive change, and refreshes the mounted layouts, so only the bindings that read it re-run. The built-in bar is `level #transform="scaleX({game.loading.progress})"`; a replaced tree binds the same values, for example `text "Loading {game.loading.percent}%"`.

## Config

```sparkdown
override config.assets {
  predict_distance = 32
  predict_cache_size = 300
  load_distance = 0
  load_cache_size = 0
  trim_layers = true
  beat_timeout = 8
  load_timeout = 30
  loading_min = 0.5
  loading_transition = "fade"
}
```

`predict_distance` is a count of beats that show text; `0` means the rest of the current scene. The pictures drawn ahead while a beat is settled reach the same distance. `predict_cache_size` is in megabytes; `0` means never evict. `load_distance` is a count of the beats that reference an asset; `0` means the whole scene. `load_cache_size` is in megabytes; `0` means a `load` pins its whole scene. `trim_layers`, on by default, trims layer files as they load and counts them at their trimmed size; the page receives it with the budgets in `assets/configure` as `trimLayers`, and a picture is drawn the same either way. The timeouts and `loading_min` are seconds; `0` means no timeout for `beat_timeout` and `load_timeout`, and no minimum for `loading_min`. A `load` opens the loading layout even when nothing is left to fetch, so every `load` looks the same. A line's pin lasts until the line is written to the page, not until its gate opens. `loading_transition` names a transition or animation. Authors override any key with `override config.assets { … }`; unauthored keys keep their defaults.

## Why background loading works in a browser

The browser does the heavy work on its own threads; the page's main thread only starts requests and handles completions. Network transfers run in the network process. Image decoding runs off the main thread when requested through `img.decode()`. `decodeAudioData` decodes on a dedicated audio thread. `FontFace.load()` fetches and parses off the main thread. Video buffers through the media pipeline. The service worker that filters SVGs runs on its own thread. The one exception is SVG, whose document is parsed on the main thread when the image loads, once per variant as its own task, and rasterized when painted, cached by the browser per rendered size. Prediction moves the parse off the critical moment; the paint cost stays. Measured on 2026-09-03 with the Raffles and Bunny art, cold, headed Chromium, displayed at 1280 by 720: the heaviest SVG portrait (257 KB) costs 15 ms of main-thread parsing once when it loads (`SVGImage::DataChanged`, of which 9.5 ms is the XML parse) and at most 5 ms to paint; the median portrait (68 KB) costs 6.5 ms and 2.6 ms; no long task appears, and the first frame after inserting the element arrives in 6 to 8 ms. The largest backdrop, a 2.6 MB WebP at 4745 by 1080, decodes for 93 ms entirely on the compositor worker thread with the same 6 ms first frame. Both are under one frame on the main thread, so no rasterized variant is planned. The rule stands if heavier art arrives: a variant that costs more than a frame to load or paint gets a cached `?raster=<w>` variant produced in the service worker beside `?filters=`, with a main-thread fallback where `createImageBitmap` cannot decode SVG. Filtered variants add a filter pass at paint time on top of these numbers and were not measured.

## Video playback contract

Video playback follows Ren'Py's two movie forms: a video name in `[[show LAYER NAME]]` plays on that layer like an animated image (looping by default, `once` plays through and holds the last frame, `mute` silences it, `[[hide LAYER]]` pauses it, drops its source and clears the layer), and `[[play NAME]]` is the full-screen cutscene that ends when the video ends or on the player's first click, tap or advance key and then continues the story (`loop` until a click; `movie.stop_music`, on by default, stops the `music` channel as it starts, and the music stays stopped). The author-facing description is the guide's [Video](../../packages/sparkdown/docs/guide/Video.md) chapter.

This system gives playback the following contract:

- A video file is a `video` asset in `program.assets` and `context.video`, named after its file. `sceneAssets` carries the names of layer movies and cutscenes in its `image` lists, and `AssetModule.resolveImageItems` turns a name that is not an image but is in `context.video` into a `{ kind: "video", src }` item. The scene asset scanner reads the name after `play` inside `[[ ]]` the way it reads the name after `load`, in parity with the interpreter's `createAssetChunk`.
- Video is timed, so only play predicts and loads it. A predicted or loaded video is resident once its bytes are held in a blob with an object URL, and a beat that shows a movie or starts a cutscene waits for it through the same per-line gate as its audio; past `beat_timeout` the page streams the file URL instead.
- A cutscene shows in the built-in `cutscene` layout. The engine opens it, tells the page which element it is (`element` in `ui/play-cutscene`), and closes it when the page answers. The page puts the video in the layout's `image` and removes nothing the engine made.
- The page builds a `<video class="object" playsinline>` for a movie, with the cache's object URL as its `src` when the file is resident and the file URL otherwise, and the file URL as its `data-src`. `derivedPins` collects `video.object` elements by `data-src`, so a displayed movie's entry is never evicted and its object URL never revoked under it.
- The element loads in CORS mode (`crossOrigin = "anonymous"`) so that its sound can go through a `MediaElementAudioSourceNode` into the `movie` mixer; a video served from another origin needs CORS headers, or it fails to load.
- In preview no video enters the cache. The movie element has `preload="metadata"` and never plays, so it shows the first frame and reads only the ranges it needs from the file URL. The editor's service worker answers a `Range` request for a project file with 206 and the requested bytes (416 for a range past the end); with a 60 s, 13.6 MB WebM backdrop the preview buffered its first 2.6 s.
- Movies follow the game clock: pause and unpause pause and resume them. While the game plays, a movie plays on the media element's own clock and can drift from the game's (about 0.06 to 0.17 s after 12 s of play) until the next pause, or a change in the duration the element reports, places it again; a new line leaves a playing movie where it is.

## Phases

1. Compiler: `sceneAssets`, the directive scanner, `video` as an asset type.
2. Engine: scene tracking, the asset module (resolution, prediction, gates, `load` beats, pins), the coordinator gate, the interpreter's `load` verb.
3. Page: the asset cache, the asset manager, the shared cache across play sessions, font and synth ownership, the preview cursor hint, the SVG measurement.
4. Syntax, config, and the loading layout: `load` on arrows and in directives, `override config.assets`, the built-in `loading` layout and its protections, documentation.
