# Luau's type-checker tests

This directory ports Luau's own type-checker tests, from `tests/` in [luau-lang/luau](https://github.com/luau-lang/luau), as the specification for Sparkdown's type checker (#400). Each port file is named after its upstream file (`TypeInfer.primitives.test.cpp` becomes `TypeInfer.primitives.test.ts`) and hands its cases to `portUpstreamFile` in `portedCases.ts`, which registers one test per case and a coverage test for the file. `../typecheckTestHarness.ts` compiles each snippet.

## What runs

Every case checks that Sparkdown reads its snippets as Luau: the parse check. A case's type assertions run only when its upstream file is switched on, in `OFFICIAL_AREAS` in `portedCases.ts`. A case whose file is off reports as skipped once its parse check passes. Setting `LUAU_TYPECHECK_AREAS` to `all`, or to a comma-separated list of upstream files, switches files on for one run in the TypeScript port of Luau's type checker in `src/compiler/typecheck/luau/`, which no compile uses; `checkLuau` checks a snippet with the globals of the case's fixture (`Fixture`, `BuiltinsFixture`, its new-solver-only child `TypeStateFixture`, `NegationFixture`, `IsSubtypeFixture`, `ExternTypeFixture`, or `RefinementExternTypeFixture`). From the repository root:

```bash
LUAU_TYPECHECK_AREAS=all node scripts/test-suite.mjs run packages/sparkdown test/luau-conformance/typecheck/TypeInfer.primitives.test.ts --wait 900
```

## Luau's own checker

A file listed in `OFFICIAL_AREAS` in `portedCases.ts` runs its assertions in Luau's own type checker. Switching a file on is that one entry; its cases do not change. `LUAU_OFFICIAL_AREAS`, set like `LUAU_TYPECHECK_AREAS`, switches files on for one run. The parse check still reads each snippet with Sparkdown's grammar.

A file that `LUAU_TYPECHECK_AREAS` also names runs on both checkers: each case registers a second test, whose name ends in `(TypeScript checker)`, unless only Luau's own checker can run it.

`../officialCheck.ts` runs a check in the module `../upstream/VENDORING.md` describes (see "Official type-checker fixture"): Luau at the cases' pin, with upstream's own test fixtures. Its types are handles to Luau's types, so identity, subtyping, pack lengths and printing are answered by Luau, never worked out from printed text. What this path does that the TypeScript port cannot:

- It sets any `flags` and `limits` the case names, and undoes them when the case ends, also after a failure. A name Luau does not have, and the old solver, are refused.
- `frontendFirst: true` loads the fixture's frontend before the flags and limits, for a case that calls `getFrontend()` above them.
- `setup` names types upstream builds in C++ (`FIXTURE_SETUPS` in `../typecheckTestHarness.ts`): a union that contains itself, extern types whose properties read and write different types, and others. No Luau source or alias can stand in for them.
- `sourceTypes` marks a module as a module or a script, as upstream's file resolver does. It may only name modules the same check gives a source for.
- `error: { at: [line, column] }` takes the first error that begins there, as upstream's nonstrict macros do. Use it also where upstream sorts the errors first.
- `globalAlias` selects a type alias of the fixture's globals.

A selector's `official` property holds facts the shared result has no field for, such as a table's state, a function's level, documentation symbols and which arena holds the type; `sameObject` compares two types without following bound types, where `sameAs` follows them. `moduleFacts` gives a module's errors and the size of its arenas. A handle stops working at the next check or change of sources in its session, and every handle stops when the session closes. Only a type selected with `global`, `globalAlias` or `builtin` lasts for the whole session; a program's type or an error's field does not, also when Luau answers with a builtin. One session is open at a time.

The checks of a `shareFixture` case run in one session, and each answers for its own options. A check without a `mode` is strict (nonstrict for the main module of `NonStrictTypeCheckerFixture`), whatever the check before it used. A change of mode, definitions, setup or `retainFullTypeGraphs` checks every module again, and so does a module the session did not have before. The main module is the exception: it is registered, empty, before a check's sources, also when the check's entry is another module, so its own first check leaves the modules checked before it alone, as upstream's `Fixture::check` does. A changed source or source type checks its module and the ones that require it. `clearModules` drops the modules' sources and source types; definitions, setups and hidden types stay until the session closes. `NonStrictTypeCheckerFixture` declares its own globals at each check, after the case's definitions, because upstream's `checkNonStrict` does. A check that names another fixture, flags or limits than its session was opened with is refused.

A failed Luau assertion, a trap or a time limit fails the case with Luau's message and throws the module's memory away, which also closes a shared session; the next case starts a new one. An internal compiler error fails the case and leaves the module, and a shared session, usable.

The order of errors between sibling modules follows the hash tables of wasm32 and Emscripten's libc++, so it is not the order every platform gives.

`../officialParity.test.ts` is a different comparison: it checks a program through Sparkdown's production path (`SparkdownAnalysis` on the shipped backend) and in the fixture, and expects the same errors and expression types. The production path sorts a module's errors by position, so the fixture's are sorted for this comparison. The production path has no other queries, so everything else here says what Luau does, not what the shipped backend exposes.

### What only Luau's own checker can state

These parts of a case need the official checker, and so do `{ builtin: "class" }` and the flag `DebugLuauMagicTypes: true`. A case that uses one of them does not run on the TypeScript checker, which would fail it as not implemented.

**A definition load.** A step with `load` in place of `source` loads one definition file and states the result, where upstream calls `loadDefinitionFile` or `loadDefinition` and looks at what it returns. A case can be one load, or list loads and checks in `checks` in upstream's order; more than one step needs `shareFixture: true`, or the later steps would not see the earlier loads. Definitions that only prepare a check stay in that check's `definitions`, which must load.

- The first assertion is `{ loaded: true }` or `{ loaded: false }`, for `result.success`. It can add `parseErrors`, a count or the messages, and `sourceModule: { name, humanReadableName }`. Without `parseErrors` the definitions must parse, so that a load Luau refuses is told from one with a syntax error.
- `errors`, `error`, `anyError`, `noError` and `everyError` then state the errors of `result.module`. They fail when the definitions did not parse, because Luau never checked them; that is not the same as no errors.
- Types are selected with `global`, `globalAlias` or `builtin`. There is no checked module to select from, so `subtypeOf`, `levelUnchanged`, `arena`, `upperBoundContributors`, `mismatch` and `moduleMatchesCheck` need a check.
- With its area off, the load is parsed and its parse errors are compared, and nothing else.

**Facts about a type.**

- `absent: true` states that there is no such binding or alias or, with a `path` that ends in a property or an indexer, that the table or extern type has none. The type that would hold it must exist, a property that can only be written is not absent, and a source of the case must name the binding, alias or property that is absent, as a whole word, so that a misspelt name does not pass.
- `documentation` and `bindingDocumentation` are the documentation symbols of the type and of the `type` or `global` binding, and `propertyDocumentation` maps properties to theirs. `null` states that there is none.
- `definition` gives a function's `module`, `location`, `nameLocation` and `varargLocation` (`null` for none), or an extern type's `module`.
- `tableState` is `Sealed`, `Unsealed`, `Free` or `Generic`.
- `arena: "interface"` states that the type itself, not the type it is bound to, is held in the interface arena of the selected module (the checked module, unless the selector names another). It does not go with `retainFullTypeGraphs: false`, which copies the types of errors into that arena.
- `argumentAnnotationAt: [line, column]` selects the type Luau recorded for an annotation (`astResolvedTypes`). As upstream does, it finds the function expression at the position and takes the annotation of its only argument. Another node, another number of arguments, an argument without an annotation and an annotation without a recorded type are errors.
- `upperBoundContributors: n` counts the places Luau recorded as contributing to the type's upper bound, in the selected module. The type itself is looked up, not the type it is bound to, and a type with no record is an error.
- `levelUnchanged: true` reads the level of a `global`'s type before the check and compares the same object's level after it.
- The path steps `{ parent: true }`, `{ metatable: true }` and `{ table: true }` go to an extern type's parent and to the two halves of a metatable type.
- `documentation`, `bindingDocumentation`, `propertyDocumentation`, `definition`, `tableState`, `arena`, `levelUnchanged` and `upperBoundContributors` do not go with `normalized: true`, which selects a newly built type.

**Facts about a check.**

- `mismatch: { wanted, given }` on an `error` states that it equals a `TypeMismatch` built from the two selected types, as upstream's comparison of `TypeErrorData` does. That comparison is structural, and it fails when the error carries a reason or a nested error.
- `{ internalTypes: { atMost: n } }` bounds the number of types in the checked module's own arena, and `{ interfaceTypes: { atMost: n } }` the number in its interface arena, which holds what other modules can see. Both fail when the arena is empty.
- `{ printCalls: n }` counts the calls of Luau's print hook during the check.
- `internalError: message` on a check states that Luau stops with that internal compiler error. Its `expect` is empty, and the check fails if Luau finishes. `internalErrorCalls: n` beside it counts the calls of the frontend's internal-error handler (`iceHandler.onInternalError`) during the check; Luau throws some internal errors, such as its recursion limits, without calling it.

`../portedCaseFields.test.ts` holds a wrong expectation for each of these, and the combinations `caseProblems` refuses.

## The upstream cases

`../upstream/typecheck-cases.json` lists every `TEST_CASE` and `TEST_CASE_FIXTURE` in the 31 type-checker files at the pinned commit, in order: each case's name and fixture, whether `DOES_NOT_PASS_NEW_SOLVER_GUARD` covers the whole case or only blocks within it, and whether upstream compiles it at all. It also lists Luau's error kinds. `../upstream/VENDORING.md` says how to regenerate it for another commit. A port file's coverage test fails unless its cases are exactly that file's cases, in upstream order, with the same fixtures and the markers below.

## How a case is ported

- The case's `name` is the upstream name, exactly, and the cases stand in upstream order, so a case is found upstream by its name in the file its port is named after. A name upstream uses twice is ported twice.
- `fixture` is the upstream fixture, which decides the globals and types in scope; a plain `TEST_CASE` has none, and gives the fixture it builds to each check.
- The Luau source is carried verbatim. A case with one check writes it as `source`; a case that checks several sources, or needs a field on one of them, lists them under `checks`. `module` records the name upstream gives a source it resolves with `require`. A source upstream only registers, and never checks itself, goes in `moduleSources`.
- `mode` is the mode passed to `check(mode, source)`. Without one, a snippet is checked in strict mode, as Luau's test fixture checks it, and a `--!` directive in the snippet overrides that as it does in Luau.
- `flags` preserves each requested `ScopedFastFlag`, except that a case may leave out `DebugLuauForceOldSolver: false`: that is the default, and the fixture refuses to run the old solver. When an area executes, flags are validated against the explicitly audited fixed settings below; unknown and opposite values fail rather than silently running a default configuration.
- `limits` records the `ScopedFastInt`s the case sets, each named without its `FInt::` or `DFInt::` prefix and given the value upstream sets for an optimized build without sanitizers. The TypeScript port cannot set them, so there the case fails as not implemented; Luau's own checker sets them.
- `ignoreMissingAnnotations: true` stands for `ignoreMissingAnnotations(result)`: `TypeAnnotationRequired` errors are dropped before any assertion.
- Where a case branches on `FFlag::DebugLuauForceOldSolver`, only the new-solver branch is ported. A branch on any other flag, or an `#if 0` block, is resolved as Luau's CI runs the new solver, with `--fflags=true`: every flag the case does not set is on, except the `Debug` and `Test` flags, and the `#else` part is the one compiled.
- A source upstream builds in C++ (repeating a fragment up to a recursion limit, or appending generated declarations) is built the same way in TypeScript, with the limit Luau uses in an optimized build without sanitizers.
- The counter of upstream's `AssertionCatcher`, which `luau_ice_triggers_an_ice_exception_with_flag` reads through `LUAU_ASSERT`, is left out: it belongs to the C++ test itself and says nothing about Luau. Program checks expressible by the expectations below remain executable data even when the harness cannot yet answer their query.

### Expectations

Each check's `expect` lists what upstream asserts about its result, in upstream order:

- `{ errors: n }` for `LUAU_REQUIRE_ERROR_COUNT(n, result)`, and `{ errors: 0 }` for `LUAU_REQUIRE_NO_ERRORS`; `{ errors: "some" }` for `LUAU_REQUIRE_ERRORS`.
- `{ error: i, ... }` for facts about `result.errors[i]`: its `code` (the error kind, from `get<Kind>`), its `message` (the text of `toString(result.errors[i])`, or `{ oneOf: [...] }` when upstream accepts either of several), its `location` (`[beginLine, beginColumn, endLine, endColumn]`, counted from 0 within the snippet as Luau's `Location` is), its `line` (the line it begins on, when that is all upstream checks), and its `fields` (the error struct's fields by their upstream names, with types printed).
- `{ anyError: Kind }` and `{ noError: Kind }` for `LUAU_REQUIRE_ERROR(result, Kind)` and `LUAU_REQUIRE_NO_ERROR(result, Kind)`.
- `{ everyError: { line: n } }` checks every diagnostic's beginning line after any missing-annotation filtering. It makes no assertion about the count; an empty set satisfies it, as upstream's loop does.
- `{ decoratedSource: text }` compares the exact `decorateWithTypes` output, including whitespace and the inferred annotations in the new-solver branch.
- A type assertion names a module-level binding (`type`, as `requireType` finds it), a type alias (`alias`, as `lookupType` finds it) or the type at a position (`typeAt`, as `requireTypeAtPosition` finds it), with an optional `path` into it: a table property's read type, a function's argument or result, an indexer's key or result, or an alias's type parameter. It then states the type's printed text (`equals`, with `options` for Luau's `ToStringOptions`), its Luau class (`kind`, for `get<FunctionType>(...)` and the like), that it is the same type as another selector's (`sameAs`, for comparing `TypeId`s), a function's return pack (`results`), an alias's number of type parameters (`typeParameters`), or a table's number of properties (`properties`). A selector with nothing else states only that the type is there, as upstream's `REQUIRE` on a property, indexer or argument it goes on to read.
- `{ builtin: "number" }` selects the actual builtin TypeId; use `sameAs` for upstream builtin identity comparisons. `global` selects a fixture global. `exportedAlias` and `importedAlias: ["Import", "T"]` select genuine exported/imported bindings. `diagnosticType: [i, "wantedType"]` selects a genuine diagnostic type field; printed `fields` are a separate comparison.
- `{ moduleReturn: true, equals: text }` prints the check's module return pack. Its selector can use a `path` beginning with `{ result: i }` to select a returned value, then traverse that type normally.
- A type selector with `subtypeOf: anotherSelector` and `isSubtype: true` or `false` checks `isSubtype(selected, another)`, preserving the direction and either expected outcome.

Queries execute against the real checker: module return packs, subtyping in either direction, normalization (`normalized: true`), and inferred source decoration. A selector's optional `module` chooses a checked dependency; `global`, `globalAlias` and `builtin` belong to the fixture and take none. `expectedTypeAt` reads contextual expected types; `overloadAt` selects a call's resolved overload. Missing graph entries fail explicitly.

Decoration prints number literals from their checked AST values, including binary/hexadecimal/separator/exponent spellings. It follows the pinned AST-only printer's signed 32-bit integer bounds and `%.17g` precision, with exact nearest-even decimal rounding, infinity and NaN forms, and the printer's separator/call/binary-expression position behavior. String literals retain the pinned quote/escape rules. This does not add signed 64-bit integer AST support. Parenthesis-free calls and unsupported literal/token forms fail explicitly instead of replaying an unverified spelling.

Additional type facts include `notEquals` (printed inequality), `notSameAs` (reference inequality), and `printedSameAs` (both sides printed with the same options). Function `arguments`/`returns` accept exact direct head `length` and explicit `tail` presence/kind. `flattenedArguments`/`flattenedReturns` instead run Luau `flatten`: they count chained concrete heads and report the actual residual non-concrete tail/kind. Use these when upstream explicitly calls `flatten`, including typePacks:65; a direct one-element node with a concrete two-element tail has flattened length three and no residual tail. Module return packs also expose `flattenedReturns`. `hasSelf`, `generics`, `genericPacks`, generic polarity and `generic`/`genericPack` paths preserve structural predicates. Tables expose `instantiatedTypeParameters`/`instantiatedTypePackParameters` counts and corresponding singular paths, independently of alias declaration parameters. `name`, `hasProperty`, `propertyLocations` and `definitionLocation` query stored metadata. Locations use zero-based four-tuples; a missing property location is `null`. `scopes` can assert `minimum` or exact `count`, alias locations using `scope` or `scopeAt`, and `importedModules` records with scope/name/module.

Diagnostics accept `messageContains`, `messageExcludes`, `endLine`, `moduleMatchesCheck: true`, per-type-field `fieldOptions`, and `fieldLocations` presence/beginning line. `everyError.messageExcludes` preserves a loop's substring predicate. Decoration walks the checked AST using the AST-only branches of pinned PrettyPrinter and the actual inferred cells from TypeAttach conventions. It never replays source tokens or comments. Table and type-table separators are synthesized commas without trailing separators; statement semicolons use the distinct `AstStat.hasSemicolon` fact. Keywords and delimiters advance only where the corresponding pinned branch does, including conditional expressions, assignments, aliases, functions, calls, groups and indices.

The emitter converts the source AST's editor UTF-16 positions to UTF-8 byte columns at the test boundary. Literal and inferred singleton bytes use pinned StringUtils escaping and quote selection, then valid UTF-8 output is decoded to the text API's JavaScript string. Invalid UTF-8 output bytes (for example `"\128"` or `"\255"`) fail explicitly rather than being replaced with U+FFFD. Source literals and explicit singleton annotations retain embedded NUL as the pinned `\000` escape; inferred singleton and AstName rehydration follows TypeAttach's `strlen`/`c_str` boundary and ends at the first NUL. This also applies to inferred table property names; the actual checked property key retains its full bytes. Supporting an invalid-byte decoration assertion requires a byte-valued result API, not changed upstream expectations or permanent exclusion. Exact native-byte probes distinguish this boundary from UTF8ToString/JSON decoding.

Supported Luau expression, statement, explicit type and pack branches have source-backed native printer comparisons, including nested, empty, multiline, unusual spelling and Unicode cases. Inferred Unicode singleton tests additionally compare the pinned zero-location TypeAttach rehydration convention. Prepared-AST proofs explicitly distinguish official-parser acceptance from Sparkdown grammar acceptance: the mixed variadic function-type list is proved on a prepared AST, and qualified type-reference printer probes retain real missing-import errors. Type-function emission tests retain the checker's explicit-annotation errors. These are decoration proofs, not claims that the parser or checker accepts every source. Attributes, interpolated-string/error/Sparkdown nodes, declaration functions/extern statements, signed64 integer ASTs, parenthesis-free calls and cyclic annotation kinds remain explicit unsupported boundaries; no applicable conformance case is permanently excluded by them. This helper is test-only and does not change author-facing formatting.

### Setup and isolation

Each check creates a fresh frontend, fixture, module graph and arenas. Successful `definitions: string[]` are parsed independently by the verified official parser at the manifest pin, then loaded through the TypeScript frontend's prepared-AST definition API. This parser is a test oracle only; production never imports it. `globals: { foo: "(number) -> string" }` installs independently parsed typed globals without rewriting the snippet. All setup syntax diagnostics retain their own module names and ranges; invalid setup cannot be hidden by an entry snippet's unparsed record. Literal NUL input follows the pinned lexer's EOF behavior; malformed declarations after that byte are not necessarily parsed. Explicit-length native controls cover ordinary, quoted and commented NUL input separately from textual escaped NUL literals.

`moduleSources` maps exact names to exact source strings and supplies dependencies for the check's `module` entry. Every support source receives the compiler parse check, and require paths rooted at `game` or `script.Parent` follow the pinned fixture resolver. Fresh diagnostics include checked dependencies in LIFO dependency postorder, preserving each module's parse errors followed by actual checker insertion order. Sibling iteration uses pinned DenseHashSet bucket ordering for Emscripten4.0.10 wasm32 libc++ (the attested test oracle target): UTF-8 Murmur2 hashes, uint64 Fibonacci mixing, linear probing and ascending-bucket rehashing at 3/4 capacity. Other native standard libraries have implementation-defined string hashes; this is explicit target fidelity, not universal platform ordering. This is `Fixture::check`/fresh `Frontend::check`, not cached `getCheckResult` source sorting. Product-comparison tests sort their own copies before source-position deduplication. Unused sources and unchanged cached dependencies in an intentional shared sequence contribute no fresh checker errors; their module queries remain available. Shared sessions retain compiled sources and exact require traces. The entry and explicitly supplied support sources are marked dirty, along with every transitive importer, following pinned `Frontend::markDirty`. Invalidated importers recheck their retained sources against current dependency interfaces. Replacing a trace removes former dependency edges; clearing modules also clears retained sources and traces while preserving builtin/global bindings. A cyclic require graph fails explicitly here, and runs in Luau's own checker; a missing dependency is handled by the actual checker. In Luau's own checker a new module in a shared sequence rechecks every module, except the main module, which is registered, empty, before a check's sources. These fresh-only fixture results differ from the official product backend's complete-snapshot diagnostic contract.

Only own enumerable string entries in `moduleSources` are supplied sources, matching `Object.entries` in execution and validation. Inherited or non-enumerable properties do not reserve entry names. Own enumerable duplicates still fail, including `__proto__` and null-prototype maps.

Module-qualified `diagnosticType` indices select that module's raw parse errors followed by its checker insertion order, including cached modules. Unqualified indices instead select the fresh result's reachable checked modules in fixture order. They need not have the same index when dependencies contribute errors. Neither selector sorts the diagnostics by source position.

The test-only module tracer follows pinned `Analysis/src/RequireTracer.cpp` and `tests/Fixture.cpp`: it records a map of exact AST nodes before checking, including both require arguments and full calls, instead of peeling arbitrary call arguments. Roots are `game`, `workspace` and `script`; tracked local initializers, groups, named/string indices, Parent and game:GetService propagate the fixture's context. Assignment invalidates a local's initializer for the entire trace, including earlier calls. A type assertion suppresses traversal beneath it; `typeof` annotations remain traversable. Unknown roots and computed non-method calls stay unresolved. Present empty-name sentinels are distinct from missing entries; the actual solver reports `UnknownRequire` and returns its builtin error type for the empty name. Nested calls preserve upstream preorder: `require(require(game.A))` has an unresolved outer full-call entry and a resolved inner entry, so argument and full-call queries can differ. Dependency collection uses the traced graph, even when the checker subsequently rejects a call's argument count. A private 24-case differential executes the actual pinned Parser and RequireTracer with the Fixture.cpp resolver model; it is not full native checker evidence. UTF-8 string path bytes are decoded into `moduleSources` text keys without NUL truncation, BOM consumption or Unicode normalization. Twelve additional native tracer byte controls cover leading/repeated/trailing BOM, composed/decomposed spellings and non-BMP paths for indexing and GetService; actual-checker controls separately cover embedded NUL and invalid UTF-8 rejection. Invalid UTF-8 byte paths fail explicitly because this contract has Unicode keys.

`hiddenTypes: true` installs the pinned hidden aliases, including the builtin `fun` alias, in that check's environment. `retainFullTypeGraphs: false` clones error types into each reachable module's interface arena, discards internal arena ownership and query maps, and retains public return/export/diagnostic queries. Internal graph queries and decoration fail after discard. JavaScript garbage collection cannot reproduce C++ freed-pointer lifetime failures.

An intentional upstream same-fixture sequence uses case `shareFixture: true`, with `clearModules: true` on the transition. It retains the fixture's builtin/global bindings while clearing actual module graphs; unrelated cases and ordinary checks remain fresh. The builtin mutation regression therefore survives the transition instead of being masked by creating another fixture.

### Requested flag settings

The frontend has fixed new-solver semantics rather than mutable FastFlags. Only these proven equivalents are accepted; opposite values are rejected:

| Flag | Value | Evidence in the TypeScript checker |
| --- | --- | --- |
| DebugLuauForceOldSolver | false | Frontend.check invokes the new solver |
| DebugLuauMagicTypes | false | Fixture setup installs no internal magic aliases |
| LuauAvoidTrivialPhis | true | DataFlowGraph.joinScopes skips identical definitions |
| LuauStrictVisitInstantiatedType | true | ConstraintGenerator records failed references; TypeChecker2 visits instantiated arguments and checks failed generic references |
| LuauNewTypePathErrorMessages | true | TypeChecker2.explainReasonings uses metadata-aware traversal/rendering, including the enclosing-negation diagnostic branch |
| LuauFixSuperNegationTypePaths | true | Subtyping's super-negation leaf branches attach the Negated path component, matching the pinned true branches |

`LuauExportValueSyntax=true` has a narrower audited equivalence: the actual AST must contain a const declaration and no value export in the entry or supplied dependencies. Pinned Parser.cpp::parseAssignment/parseCompoundAssignment use reportLValueError for const assignment when true; readLuauAst implements that same diagnostic path unconditionally. The const ports execute their exact readonly diagnostics and inferred-type assertions. Requests without the audited const setup fail explicitly, and so does a snippet with a value export: Sparkdown leaves `export local`, `export const` and `export function` out until Luau switches them on, and reads the word `export` before them as an incomplete statement (`DIVERGENCES.md`, "No `export local`, `export const` or `export function`").

Other recorded requests (including annotation warnings, experimental if-local, compound assignment seeding and iterative search), and opposite values for fixed settings, fail with their exact name/value until their behavior or configuration is implemented or separately scoped. Per-area activation Tasks #888–#895 retain that work; metadata is not evidence of a tested setting. Numeric limits remain unsupported.

A case upstream asserts nothing about still has a check with an empty `expect`: once its file is switched on, the checker has to run on it.

## Skips and records

A case's `skip` says why its type assertions never run:

- `{ newSolver: NEW_SOLVER_GUARD_REASON }` for a case under `DOES_NOT_PASS_NEW_SOLVER_GUARD`, whose expectations are the old solver's and are not ported. A case that returns before checking on the new solver is skipped with `newSolver` and the upstream reason. So is a case whose body upstream puts in `#if 0`, leaving a compiled test that checks nothing; it keeps the body's snippet and the new solver's expectations. When the guard covers only a block within a case, the checks in that block are marked `doesNotPassNewSolver: true` instead, and the rest of the case runs.
- `{ notApplicable: "..." }`, with the specific reason, for a case that cannot apply to Sparkdown.
- `{ disabledUpstream: true }` for a case upstream never compiles, in an `#if 0` region or a comment.

A check within a case that cannot apply to Sparkdown, when the case's other checks can, carries `notApplicable` with the specific reason instead: its snippet still gets the parse check, and only its own assertions never run.

A snippet Sparkdown cannot parse yet carries a record of why: `unparsed: { defect: N }` names the filed Bug, and `unparsed: { divergence: "..." }` names the `packages/sparkdown/docs/runtime/DIVERGENCES.md` section, by its heading, that documents why it never will. The parse check then expects the snippet to fail, so the test fails, and the record has to go, once the snippet parses. A snippet that fails to parse for any other reason is a defect, to be fixed or filed.

A source in `moduleSources` that Sparkdown cannot parse is recorded in the check's `unparsedModules`, by its module name and with the same two kinds of record. The other sources and the snippet itself must still parse, and the record has to go once that source parses. The case reports as skipped, like one with an `unparsed` snippet.

A snippet Luau's own parser rejects, such as `return t.` or an `if` expression with no `else`, carries `malformed` with what upstream writes wrong. The parse check then expects Sparkdown to report a syntax diagnostic too, and the case's assertions still run, since Luau's error counts include the parse errors. A malformed snippet Sparkdown reads without complaint has no record, and the error sits in `expect` for the checker to report (see below).

A case with a skip or an unparsed snippet still runs its parse check, then reports as skipped.

## The parse check

Sparkdown's grammar recovers from Luau it cannot read without a diagnostic: it reads the rest of the line as narrative text, or closes the enclosing block early. So the harness reads the syntax tree of the compiled snippet as well as the validator's diagnostics, and reports as a `SyntaxError`, in the snippet's own lines and columns:

- each diagnostic the syntax validator gives the snippet (malformed strings, numbers, escapes and comments, in Luau's wording);
- each node the parser could not finish;
- each node inside the snippet that is not Luau, such as narrative text or a divert, outside the text of strings and comments (the Luau inside a backtick string's braces is read like any other);
- each pair of braces in a string that Sparkdown reads as an expression and Luau does not: interpolation in a double-quoted string, which Luau reads as text, and the `{{name}}` call shorthand, which Luau reads as text in a double-quoted string and rejects in a backtick string; a snippet with one records the divergence by its heading, `` `"..."` interpolates; `'...'` does not ``;
- the function `run` wraps the snippet in closing before the snippet ends.

The parse check asks only whether Sparkdown reads the snippet as Luau. An error Luau's parser reports for a reason the grammar does not look for, such as a `const` assigned a second time, is recorded in `expect` as a `SyntaxError` like any other error, for the checker to report.
