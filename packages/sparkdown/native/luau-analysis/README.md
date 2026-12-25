# Official Luau analysis backend

This backend runs the official Luau checker and type-function VM in a WASM worker. It accepts two kinds of input: `.luau` source documents, checked as upstream checks a module, and compiler units, the parts of a Sparkdown document that `SparkdownAnalysis` sends as syntax trees. The web editor and the VS Code extension check types with it after each compile; see [Hosts](#hosts). A `SparkdownCompiler` used on its own checks no types and says so in its result (`types: "unchecked"`). What is checked, and when, is described in `docs/compiler/TYPECHECK.md`.

## Build and provenance

Use a clean checkout of `luau-lang/luau` at `7d5f73364fdbbaa984fa545071630eba73cfea98` and Emscripten SDK **4.0.10**:

```
node packages/sparkdown/native/luau-analysis/build.mjs /absolute/luau /absolute/emsdk
```

Each source is compiled to an object of its own, several at a time, and the objects are linked in the order of the sources. The number of compilers does not change the artifact. By default it is the number of processor cores, but at most one compiler for each GiB of memory that is free when the build starts, and at least one. `--jobs <n>` sets it, for example to leave cores and memory to other work:

```
node packages/sparkdown/native/luau-analysis/build.mjs /absolute/luau /absolute/emsdk --jobs 4
```

On a Windows laptop with 32 logical cores the build takes about 19 minutes with one compiler, 6 with four and 4 with six. On the four cores of GitHub's runner it takes about 2 minutes.

When a compiler fails, the build ends the others, prints the source and the compiler's message, and does not link.

The build checks the exact Git commit, tracked-source cleanliness and compiler version, reads the official target sources from `Sources.cmake`, and links Common, Ast, Bytecode, Compiler, Config, Analysis and VM with unresolved symbols forbidden. They are unmodified but for the backports below. The sources and headers the build adds are the ones `build.mjs` lists in `NATIVE_SOURCES` and `NATIVE_HEADERS`; the order of `NATIVE_SOURCES` is part of the artifact, since it decides how the linker numbers functions. Generated glue and license text use canonical LF line endings across build hosts. `vendor/luau-analysis/manifest.json` records the SHA-256 hashes of the added sources, the backports, the source manifest and the artifacts, the compiler identification, the flags and the artifact sizes. The `reproducible-build` job of the Luau Analysis Backend workflow rebuilds the artifact and fails unless `backend.wasm` and `backend.js` are the same bytes. It also checks that a source that does not compile stops the build. The upstream MIT license is distributed alongside the separate artifact. Neither runtime-conformance parser artifact is used or modified.

The build carries two backports, the two changes Luau 0.750 (commit `d87dca357ec377579c12e68651356f7d08fbedfb`) made to how an alias that refers to itself is expanded. It applies them in the order of `BACKPORTS` in `build.mjs`, the second on top of the first, to a copy of `ConstraintSolver.cpp`, and stops if one does not apply.

- `patches/luau-750-shared-empty-pack.patch`: a type pack the alias is not given is one shared empty pack, so checking `type T<A, P...> = { next: T<A> }` ends.
- `patches/luau-750-infinite-type-finder.patch`: the reference is compared with the alias's parameters by the arguments it has once extra types, defaults and missing packs are filled in, so `type T<A, P...> = { next: T<A, number> }` is a `RecursiveRestraintViolation` where it stopped the check with an internal error. The patch adds two exceptions Luau does not have. A pack filled in with its own default (`type T<A, P... = (number)> = { next: T<A> }`), which the pinned commit accepts and Luau 0.750 reports, stays accepted. A pack left unknown because two or more are missing has only its own error, `IncorrectGenericParameterCount`.

When the pin moves to Luau 0.750 or later, delete the first patch and its entry in `BACKPORTS`, and reduce the second to its two exceptions. The test fixture (`test/luau-conformance/upstream/VENDORING.md`) carries neither.

`backend.js`, `backend.wasm`, `manifest.json` and `LICENSE.txt` belong together. Every loader verifies the artifact's hash before it compiles it.

## Contract and lifetime

`src/analysis-backend/contract.ts` contains a backend-independent asynchronous API. `createNodeAnalysisBackend()` and `createWorkerAnalysisBackend(host)` initialize an isolated worker and WASM instance per project. Initialization failure rejects explicitly. A project retains its native `Frontend`, source modules and type graphs across document updates/checks; no pointers or graph encodings escape. Definitions/configuration changes rebuild the native frontend within that project. `markDirty` invalidates native reverse dependencies at module granularity. Removal uses upstream `clearModules` to invalidate dependents and release the deleted source AST, checked graphs and require trace. Creating or restoring a previously missing module also dirties retained importers, because the official frontend removes reverse edges for missing modules. No-op source updates reuse cached modules, including cached diagnostics. Complete snapshots use upstream nested `getCheckResult` after checking, so importer-only edits preserve errors in unchanged dependencies.

Project versions strictly increase. Document/definition versions increase when those inputs are submitted, including unchanged bytes. Handles include a unique session identity, project version and document version; any update/reset invalidates previous handles. Queries work only on successfully checked documents and return bounded type text, not graph identities. UTF-8 native positions are converted to zero-based UTF-16 host positions. Reset increments the project version and restores the last committed inputs/configuration; failed updates never commit their requested version. Dispose terminates the worker and clears inputs.

A successful check is a complete diagnostic snapshot for `replacementDocuments`, including reachable cached dependencies. Clear old diagnostics for every replacement document, even when the new list is empty or mode is `nocheck`. A failed check is not a replacement snapshot. Removing a document also requires the host to clear its previous diagnostics. Definition failures return structured parse/type diagnostics for the proposed definition version; they do not commit that version and require reset. All native failure/limit outcomes require explicit reset. Native modes are strict, nonstrict and nocheck; ordinary Luau header mode comments retain official precedence.

Registered module IDs are explicit. String `require` arguments resolve to the same ID; `./` resolves relative to the importing ID's directory. There is no filesystem discovery, extension guessing or Roblox instance resolver in this slice.

Definition updates apply as one batch before rebuilding the frontend. New names append in submitted order; replacing an existing name retains its registration position. Definitions that export types must precede files referencing those types. Removals follow additions within an update. Reset preserves this order. Invalid final definition environments fail with structured diagnostics and do not commit host inputs; intermediate states of an otherwise valid replacement/removal batch are not loaded.

## Compiler units

A unit is a syntax tree with a name, a version, the name of the document it belongs to, a mode, and optionally the unit whose top-level names it sees (its prelude). `encodeUnitAst.ts` writes the tree as bytes and `unit-ast.cpp` builds upstream's own nodes from them, so a unit is never parsed as Luau text and its positions stay in the unit's own UTF-16 columns. The two sides number the nodes in the same order, which `unitAst.test.ts` checks. Sparkdown's own expressions arrive as one of three values: `any`, a string, or a `StoryText`; an `any` or a `StoryText` carries the expressions inside it, which are checked.

`units.cpp` checks each unit with upstream's public `Luau::check`, the function `Frontend` calls for one module. A unit sees Luau's globals, then the program's names typed `any`, then its prelude's values; its prelude's type aliases and type functions are installed in its module scope, where upstream looks for what a type function captures. A unit is checked again when its tree, its mode or its prelude is replaced, and when a name it mentions changes:

- A program name it mentions is added or removed.
- An export it mentions is added, removed or changed. `unit-exports.cpp` copies a checked prelude's names into an arena of their own and compares each name's whole type graph with the one before: names, sharing, generics and defaults, table state, access, metatables, type functions with their source, the functions they can call and the aliases they capture. An export defined through another one is therefore changed when the other one is. Positions are not compared, since no message or type names an imported declaration's position, except inside a type function, whose runtime errors name its line.
- A type function of its prelude changes and the unit declares one, since a type function can call every type function in scope.

A unit that mentions a definition type is also checked for the properties definitions lack. `definitionShapes` gives each type's shape as lines: `N<name>` opens a property that has properties, `P<name>` is any other, `I` opens the items of a list and `K` those of keyframes, `O` lets a level take any name, `D` opens the properties of what `new` makes from the type, and `E` ends a level. `definition-types.cpp` makes a sealed table type of it whose values are `any`; the unit is checked again by `Luau::check` in strict mode with those types in scope, and only the errors about an unknown property of such a table are kept, as `undeclared`: the type, the path, the name and the name's own range. A `new` arrives as `NewValue`, with its arguments and the name it is made from. The first check reads it as `any`; for the second, `ReadForDefinitions` puts in its place a read of a property (`kMakeName`) that each definition's table type has and whose type is the made type, so Luau follows the value from there, and a local that holds the type itself, or one of several, makes the same value; the arguments are items of a table around that read, so they are checked. For the second check it also gives a function without a return annotation the annotation `...any` (`unfollowed`), unless its one `return` with values gives only values that `isKnown` accepts: Luau takes the type of one `return`, and the first type a list was given. A block's `StoryRead`s, the expressions of story text and the index of the statement each comes before, are statements of the block in the second check only, and so are its `ForgottenLocals`, each an assignment of `any` to the locals a choice declared or assigned. An undeclared property is left out when a value that has it was given where that definition's type was wanted, in the same outermost function (`OtherValues`: Luau's mismatch errors, and the assignments, whose mismatches Luau does not report when a property is `any`), since Luau keeps the first type a list was given. That applies only where the value read may have come from such a place: a global, a definition's path, a `new`, and a local that is only ever given those are known (`isKnown`). In the second check a read of a name that is no local, and that the unit stores a value in, is `any` (`findStoredReads`). The type query reads the first check. A changed shape makes the units that mention its type out of date. A unit with `onlyDefinitions` reports nothing else.

When upstream finishes a module, it replaces each type function instance it could not reduce with an error type in exported aliases, and leaves private ones alone. The copy of an exported alias puts the instance back, so a scene reports a value that does not fit such an alias, as a function of the file does.

A type the comparison does not know counts as changed. A unit keeps the exports it was checked against, and the prelude module that owns them, until it is checked again. At most four versions of one prelude's exports stay in use; the units on the oldest are checked again beyond that.

A definition or configuration change rebuilds the native frontend and checks every unit again from the trees the worker holds. `checkUnits` checks what is out of date and returns a replacement list of diagnostics for each unit it checked, and nothing for the units it reused. `AnalysisUnitsResult` reports the units checked and reused and the source modules parsed, `AnalysisOutcome.decodedUnits` the trees an update delivered, and `timings` the bytes in each direction. A `require` in a unit resolves nothing and reports nothing, and its value is `any`, the type Luau declares for it, as in the TypeScript port; in a `.luau` document an unresolved `require` reports `UnknownRequire` and its value is `*error-type*`. Reading types, module returns and required modules from `.luau` documents goes through `check` and `queryType`; `queryUnitType` reads the type at a unit's position.

## Completions

`queryCompletions` answers with the entries that upstream's `autocomplete` gives at a position of a checked `.luau` document, and `queryUnitCompletions` with those at a position of a checked unit. Both read the last check and check nothing. An entry has upstream's name, kind, type, `typeCorrect`, parentheses, `insertText` and flags, with the enumerations as strings and the type's text cut at the length the caller gives. `completions.cpp` calls `autocomplete_`, the function behind `autocomplete`, whose header is internal to upstream's Analysis (`Analysis/src/AutocompleteCore.h`), since a unit is not a module that `Frontend` knows.

A unit has no text, so three things that upstream reads from it arrive another way:

- **The tokens around the cursor.** The caller sends the end of the token before the cursor and the start of the one after it. An argument, a type or a member's name that is still missing lies between the two, wherever the reading put its node, and a cursor after the last token of an unclosed block is inside that block.
- **Comments.** The caller asks nothing inside one.
- **The program's names.** The names that a unit reads as `any`, and the name of a scene's own function, are taken out of their scopes for the length of the call, so no entry has them. Other names that only the reading uses, such as those of an annotated store, hold a control character, and an entry named so is dropped. `StoryText` stays, since an annotation can name it.

Upstream leaves the second argument of an unclosed call (`f(x, `) without an expected type, because its search for the node at the cursor ends at the call. The bridge adds the missing argument to the path, so the locals that fit it are marked.

## Hosts

`scripts/packageAnalysisArtifact.ts` copies `backend.wasm` and its license next to the built workers as `luau-analysis.<hash>.wasm`, where the name carries the start of the file's SHA-256. The build of the language server calls it, the web editor serves and caches the file from its root, and the extension ships it in `out/workers`.

The compiler worker checks each open program in an analysis worker of its own (`src/worker/analysis.worker.ts`, inlined into the compiler worker) and asks its host for the file's bytes with `compiler/readAnalysisArtifact`. The language server passes that on to the page or the extension host as the command `sparkdown.readAnalysisArtifact`. The bytes are read and compiled once per compiler worker, and every project shares the compiled module.

`impower-dev/test/build/typeCheckerLoadBrowser.test.ts` builds the web editor for production, opens it in Chromium and expects one type warning, so it covers the page's fetch, the service worker's cache and the inlined analysis worker. `build-vscode-extension.yml` compares the file in `out/workers` with `manifest.json`. No CI check runs the extension host's own read (`vscode.workspace.fs.readFile` in `vscode-sparkdown/src/utils/executeLanguageCommand.ts`), because that needs a VS Code download; check a change to it with the `drive-vscode-web` skill.

A compile answers without waiting for its types. `ProgramTypeChecks` then checks the program and sends `compiler/didCheckTypes`, which names the compile it belongs to. It sends nothing for a compile that a newer one of the same program replaced. At most four programs have an analysis worker at a time: a program that needs one waits until another program's is idle, which then ends, and a program whose worker ended gets a new one at its next check or type query. Until the answer arrives the language server keeps the last type warnings and moves them with the author's edits. A check that fails, runs past its deadline or cannot load the file removes them and shows one warning that says why. `compiler/typeAt` answers the type at a position, and waits for the check of the document's current version first. `compiler/completionsAt` answers the completions there in the same way, but waits at most `COMPLETION_WAIT_MS`: after that it answers `outdated`, and the check goes on. `compileWithTypes` is the form for a one-shot Node compile: it waits for the check, and throws when the types could not be checked.

## Isolation and limits

The official new solver is used. Luau-prefixed boolean flags are enabled in each isolated WASM instance; Debug/Test flags keep their upstream defaults, except `DebugLuauAlwaysShowConstraintSolvingIncomplete`, which `units.cpp` turns on while it checks a unit: Luau otherwise hides an unfinished inference that is the only error, and `replaceUnfinishedErrors` has to see it. There is no process-global configuration shared across projects. The VM heap budget defaults to 16 MiB and can be configured from 1 MiB through 128 MiB; smaller budgets cannot initialize the official library reliably and are rejected. All native linear memory is capped at 256 MiB. Inputs reject NUL and exceedances of 8 MiB per input or 64 MiB per project. Type query text is capped at 65,536 bytes.

String ABI arguments are encoded into heap-backed UTF-8 buffers and freed after every native call, including failures. They do not use Emscripten's string argument stack conversion, whose temporary allocation cannot support the accepted input budget on the 2 MiB WASM stack.

Each request has a host deadline (default 2 seconds, initialization 10 seconds, maximum 60 seconds) and optional AbortSignal. A worker can be terminated while native WASM is executing. The official per-module deadline is a secondary guard at twice the host deadline; the host deadline is authoritative because Luau's type-function VM can turn native timeout exceptions into ordinary runtime diagnostics. Cancellation and deadline outcomes invalidate checked handles and require reset. The pinned Frontend API exposes VM heap exhaustion only as runtime diagnostic text, which a user error can imitate. Both return generic error with the original structured diagnostic and safely require reset; the configured VM heap budget remains enforced. Only reliable allocation exceptions/aborts are classified as memory-limit.

An `InternalCompilerError` that Luau throws while it checks a compiler unit does not end the check. `Units::check` drops everything that check made (the unit's module and exports, and the results of the units that use it as their prelude) and reports the unit as `unchecked` with the error's message. The rest of the project stays usable, because `Luau::check` writes only to the module, arena, scopes and type-function VM it makes for that check. `TimeLimitError` and `UserCancelError` derive from `InternalCompilerError` and are let through, as is every other exception, and those still end the check and require reset.

## Measurements

Artifact sizes and hashes are recorded in the manifest. One Chromium 149 headless sample, in a browser worker on a static HTTP origin, measured 245.0 ms native initialization (300.6 ms total, 16 MiB initial linear memory), 1.1 ms update total, 36.3 ms native checking (38.0 ms total), and 2.1 ms type-query total for a small Optional type-function module. These are single loaded-machine boundary measurements, not a comparison with the existing checker or a production editor latency claim.

The real Node and browser workers also checked and removed 32 successive 40,917-byte modules exporting a 2,000-property type, retaining at most one churn module at a time. Both distinct-name and same-name controls stayed at 16 MiB linear memory after cache cleanup; the previous artifact grew to 40 MiB for distinct names while the same-name control stayed at 16 MiB. This demonstrates allocation reuse for bounded deletion churn, not a measured cycle count to terminal OOM or a requirement that WASM capacity shrink after a free.

Each result reports initialization, native checking, encoding, transfer and total milliseconds plus input/output encoded byte counts and current linear-memory size. Native checking excludes bridge diagnostic serialization. Encoding includes UTF-8 argument packing, native result construction and worker JSON/byte measurement. Transfer is the residual outside measured worker work and includes scheduling, structured clone and worker startup; it is not a pure wire-time measurement. Host update validation scans cached per-input sizes; unchanged source bytes and line splits are cached. Check/query position conversion and result processing add host work. No comparison with the existing TypeScript checker or editor speed is claimed.

The host adapter copies project maps per update and converts the positions of a source document's diagnostics and queries on demand.

Timing totals and deadlines begin when the serialized operation starts; queue waiting before that operation is excluded. Hosts measuring user latency must include their own queue wait.

Run focused production tests with:

```
node scripts/test-suite.mjs run packages/sparkdown test/analysis-backend/cache-lifecycle.test.ts test/analysis-backend/missing-modules.test.ts test/analysis-backend/analysis-backend.test.ts test/analysis-backend/unitAst.test.ts test/analysis-backend/unitLifecycle.test.ts test/analysis-backend/unitReuse.test.ts test/typecheck/completionForms4050.test.ts test/typecheck/upstreamCompletions4050.test.ts --wait 600
node scripts/typecheck.mjs packages/sparkdown/
```
