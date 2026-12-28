# Sparkdown compiler architecture

This document specifies the layered module architecture of the Sparkdown compiler (`packages/sparkdown/src/compiler/`) and its compiler-independent route planner (`packages/sparkdown/src/route/`), delivered across I-3721 through I-3727 alongside the ESLint size and complexity ceilings of I-3461.

`packages/sparkdown/test/compiler/compilerArchitecture.test.ts` and `test/eslint.config.test.mjs` hold this document to the live source tree and `eslint.config.js`: every directory, public barrel, stage collaborator, retired folder, isolation boundary and size ceiling documented here is checked automatically.

## Overview

`SparkdownCompiler` is a thin coordinator facade (`<= 250` non-blank lines) that delegates all parsing, incremental lowering, story assembly, context building, program materialization, project validation, session caching and definition inspection to bounded collaborators arranged in a unidirectional four-stage compile pipeline.

```mermaid
flowchart TD
  SC["SparkdownCompiler.ts: Thin coordinator facade"]
  CST["CompileSessionTracker: Compile result cache, edit tracking, change summaries"]
  DIS["DefinitionInspectorService: Definition inspection, synth inspection and source edits"]

  W["Stage 1 - CompilerWorkspace: Workspace files, document registry, structure queries"]
  S["Stage 2 - StoryAssembler: ProgramResolver, ChunkStore, Ink story assembly, statement memos"]
  M["Stage 3 - ProgramMaterializer: SparkProgram channels, compiled assets, morph collection"]
  C["IncrementalContextBuilder: Incremental define and variable context"]
  V["Stage 4 - ProgramValidationStage + ProjectValidationRunner: Tables, rules, lints and the input of the type check"]

  SC --> CST
  SC --> DIS
  SC --> W
  SC --> S
  SC --> M
  SC --> V
  M --> C
  M --> V
```

## Layered directory map

| Layer | Directory | Responsibility |
| --- | --- | --- |
| Sibling package | `packages/sparkdown/src/route/` | Compiler-independent route planning (`planRoute`, faithful/fallback simulation); depends only on data-only `compiler/types/programAddress`. |
| Leaf data | `packages/sparkdown/src/compiler/types/` | Pure compiler data contracts (`programTypes`, `documentTypes`, `diagnosticTypes`, `configTypes`, `inspectionTypes`, `programAddress`). |
| Leaf protocol | `packages/sparkdown/src/compiler/messages/` | Compiler RPC and lifecycle message contracts; imports only `compiler/types` and type-only `SimulationError` / `SimulationFailure` from `src/route`. |
| Leaf builtins | `packages/sparkdown/src/compiler/builtins/` | Builtin definition prelude data and struct default inheritance. |
| Leaf syntax | `packages/sparkdown/src/compiler/syntax/` | Pure grammar/CST traversal, parser setup, directives, cues, declarations, literals and story-block helpers. |
| Leaf diagnostics | `packages/sparkdown/src/compiler/diagnostics/` | The helper behind every `*.diagnostics.ts` text table ([diagnostic text](diagnostics.md)), diagnostic formatting, profiler instrumentation, pass-work counters and string distance utilities. |
| Static analysis | `packages/sparkdown/src/compiler/typecheck/luau/` | MIT-ported upstream Luau new-solver typechecker, whose syntax types and readers the bridge uses and whose solver only tests run, `LICENSE-luau.txt` and prepared JSON definitions (`definitions/builtin.json`, `definitions/type-functions.json`). Imports only sibling `./*` files inside `typecheck/luau/`. |
| Static analysis | `packages/sparkdown/src/compiler/typecheck/bridge/` | Sparkdown CST-to-Luau AST reader (`readLuauAst.ts` facade and concept modules), instance-scoped `LuauDocumentCache`, `LuauDocumentChecker`, `SparkdownTypechecker`, export equivalence and AST printing. |
| Static analysis | `packages/sparkdown/src/compiler/lint/` | Pure Luau and script linting over `compiler/types`, `compiler/syntax`, `compiler/diagnostics` and `compiler/typecheck`. |
| Static analysis | `packages/sparkdown/src/compiler/lower/` | Syntax-tree to Ink AST lowering, expression/statement lowerers, define readers and statement memoization; accesses `typecheck` only through a narrow AST/reader port. |
| Static analysis | `packages/sparkdown/src/compiler/morph/` | Morph schema reading, validation, inheritance and diagnostic collection over `compiler/syntax`, `compiler/lower` and pure `src/morph/` helpers. |
| Documents | `packages/sparkdown/src/compiler/documents/` | Incremental document registry (`SparkdownDocumentRegistry`), `SparkdownCombinedAnnotator`, per-document annotators and fast-tier syntax validation. |
| Pipeline stage 1 | `packages/sparkdown/src/compiler/workspace/` | Workspace file tracking, document ownership, config wiring, preview snapshots and structure queries (`CompilerWorkspace`). |
| Pipeline stage 2 | `packages/sparkdown/src/compiler/story/` | Ink story assembly, `ProgramResolver`, `ChunkStore`, run-wrapper handling and statement memo lifecycle (`StoryAssembler`). |
| Pipeline stage 3 | `packages/sparkdown/src/compiler/context/` | Incremental context building and default inheritance (`IncrementalContextBuilder`). |
| Pipeline stage 3 | `packages/sparkdown/src/compiler/materialize/` | Populates `SparkProgram` channels, compiled assets and morph inputs (`ProgramMaterializer`). |
| Pipeline stage 4 | `packages/sparkdown/src/compiler/validators/` | Declarative validation tables, local syntax rules, script rules, statement validators, `ProjectValidationRunner`, `ProgramValidationStage` and listed `opaque/` passes. |
| Inspection | `packages/sparkdown/src/compiler/inspector/` | Definition and synth inspection and source-level definition editing (`DefinitionInspectorService`). |
| Root coordinator | `packages/sparkdown/src/compiler/` | `SparkdownCompiler.ts`, `CompileSessionTracker.ts`, `compiledPrelude.ts` and root barrel `index.ts`. |

## Stage collaborators

| Collaborator | Path | Owned state and responsibilities |
| --- | --- | --- |
| `SparkdownCompiler` | `packages/sparkdown/src/compiler/SparkdownCompiler.ts` | Thin coordinator facade wiring the four pipeline stages, session tracker, inspector and compiler events (`<= 250` non-blank lines, zero `validate*` members). |
| `CompileSessionTracker` | `packages/sparkdown/src/compiler/CompileSessionTracker.ts` | Owns canonical compile result cache, edit-version tracking, preview version sequencing and change-summary stamping. |
| `CompilerWorkspace` | `packages/sparkdown/src/compiler/workspace/CompilerWorkspace.ts` | Owns workspace file table, `SparkdownDocumentRegistry`, config, prelude metadata, preview snapshots and document structure queries. |
| `StoryAssembler` | `packages/sparkdown/src/compiler/story/StoryAssembler.ts` | Owns `ProgramResolver`, `ChunkStore`, statement memo host and Ink story assembly across workspace scripts. |
| `IncrementalContextBuilder` | `packages/sparkdown/src/compiler/context/IncrementalContextBuilder.ts` | Owns incremental define and variable context snapshots rebuilt from story contributions without `@lezer/common` or Ink `Story` coupling. |
| `ProgramMaterializer` | `packages/sparkdown/src/compiler/materialize/ProgramMaterializer.ts` | Populates `SparkProgram` output channels, compiled assets, context and morph sources through its workspace host and narrow validator table ports. |
| `ProjectValidationRunner` | `packages/sparkdown/src/compiler/validators/ProjectValidationRunner.ts` | Owns incremental derived tables, statement validators, pass-work stats and `ProjectReadView` evaluation. |
| `ProgramValidationStage` | `packages/sparkdown/src/compiler/validators/ProgramValidationStage.ts` | Orchestrates validation passes (including `validators/opaque/` passes for linting, collecting the documents to type check and morph diagnostics) and writes settled diagnostics onto `SparkProgram`. |
| `DefinitionInspectorService` | `packages/sparkdown/src/compiler/inspector/DefinitionInspectorService.ts` | Owns registered definition inspections, synth field inspection/diagnostics and source-span definition edits. |

## Public domain barrels

External packages outside `packages/sparkdown/` import Sparkdown compiler and route APIs exclusively through public barrels enforced by `eslint.config.js`:

- `packages/sparkdown/src/route/index.ts` (`@impower/sparkdown/src/route`)
- `packages/sparkdown/src/compiler/index.ts` (`@impower/sparkdown/src/compiler`)
- `packages/sparkdown/src/compiler/types/index.ts`
- `packages/sparkdown/src/compiler/messages/index.ts`
- `packages/sparkdown/src/compiler/builtins/index.ts`
- `packages/sparkdown/src/compiler/syntax/index.ts`
- `packages/sparkdown/src/compiler/diagnostics/index.ts`
- `packages/sparkdown/src/compiler/documents/index.ts`
- `packages/sparkdown/src/compiler/workspace/index.ts`
- `packages/sparkdown/src/compiler/inspector/index.ts`
- `packages/sparkdown/src/compiler/context/index.ts`
- `packages/sparkdown/src/compiler/story/index.ts`
- `packages/sparkdown/src/compiler/lower/index.ts`
- `packages/sparkdown/src/compiler/morph/index.ts`
- `packages/sparkdown/src/compiler/validators/index.ts`
- `packages/sparkdown/src/compiler/typecheck/index.ts`

`packages/sparkdown/src/compiler/lint/` is internal to the compiler and has no public barrel.

## Ported upstream Luau isolation

The MIT-ported upstream Luau new-solver typechecker lives exclusively under `packages/sparkdown/src/compiler/typecheck/luau/` alongside `packages/sparkdown/src/compiler/typecheck/luau/LICENSE-luau.txt`, `packages/sparkdown/src/compiler/typecheck/luau/definitions/builtin.json` and `packages/sparkdown/src/compiler/typecheck/luau/definitions/type-functions.json`.

- Every module inside `typecheck/luau/` imports only sibling `./*` modules within `typecheck/luau/`. It has zero imports of Sparkdown modules, `typecheck/bridge/`, `@lezer/common`, or external packages.
- Sparkdown's own Luau bridge lives under `packages/sparkdown/src/compiler/typecheck/bridge/`, re-exported through `packages/sparkdown/src/compiler/typecheck/index.ts`.
- The CST-to-Luau AST reader is decomposed by concept across `readLuauAst.ts` (public bridge facade), `luauReadTypes.ts`, `luauLexUtils.ts`, `LuauTokenizer.ts`, `luauDocumentCache.ts`, `LuauParserState.ts`, `readLuauTypes.ts`, `readLuauStrings.ts`, `readLuauExpressions.ts`, `readLuauStatements.ts` and `readLuauUnits.ts`.

## Classes, functions and instance-scoped state

- **Classes** own long-lived mutable state or incremental caches (`SparkdownCompiler`, `CompileSessionTracker`, `CompilerWorkspace`, `StoryAssembler`, `IncrementalContextBuilder`, `ProgramMaterializer`, `ProgramValidationStage`, `ProjectValidationRunner`, `DefinitionInspectorService`, `SparkdownDocumentRegistry`, `SparkdownCombinedAnnotator`, `LuauDocumentCache`, `SparkdownTypechecker`).
- **Pure functions** implement stateless transforms, CST readers, validators, lints and morph checks (`compiler/syntax/`, `compiler/lint/`, `compiler/morph/`, `compiler/lower/`, `compiler/validators/{syntax,script,statement,tables,project}/`).
- **No module-global mutable edit caches**: incremental line-index and lookahead token caching lives inside `LuauDocumentCache` (`packages/sparkdown/src/compiler/typecheck/bridge/luauDocumentCache.ts`), owned per document state by `SparkdownDocumentRegistry` and passed through annotators, lowering and validation.
- **One cohesive concept per file**: legacy catch-all directories (`classes/`, `constants/`, `utils/`, `lower/utils/`) are retired and must not be reintroduced under `packages/sparkdown/src/compiler/`.

## Enforced ESLint boundaries and ceilings

`eslint.config.js` enforces the following rules with `--no-inline-config` (inline disable comments cannot lift any rule):

1. **Blanket compiler size and complexity ceilings** on `packages/sparkdown/src/compiler/**/*.{ts,mts,cts,js,mjs,cjs}`, ignoring only `packages/sparkdown/src/compiler/typecheck/luau/**`:
   - `max-lines`: `900` (skipping blank lines and comments)
   - `max-lines-per-function`: `100` (skipping blank lines and comments)
   - `complexity`: `25`
   - `max-params`: `7`
   - `SparkdownCompiler.ts` overrides `max-lines` to `250`.
2. **Route isolation**: `packages/sparkdown/src/route/**` enforces the same size/complexity ceilings and forbids importing from `compiler/` aside from data-only `compiler/types/programAddress`; `compiler/**` forbids importing from `route/` aside from type-only `SimulationError` and `SimulationFailure` in `compiler/messages/`.
3. **External barrel enforcement**: files outside `packages/sparkdown/` cannot relative-import or deep-import past `@impower/sparkdown/src/route`, `@impower/sparkdown/src/compiler`, or the 14 public compiler domain barrels.
4. **Strict `typecheck/luau/**` isolation**: forbids every import outside sibling `./*` files (and any `..` segment).
5. **Per-domain directional boundaries**: `types`, `messages`, `builtins`, `syntax`, `diagnostics`, `documents`, `lower` (with narrow `typecheck/luau/{Ast,Location}` and `typecheck/bridge/{readLuauAst,LuauUnitNodes,closureReading,luauStatementError,syntaxErrorRange,luauDocumentCache}` port), `lint`, `morph`, `typecheck` (with strict `typecheck/luau/**` override), `workspace`, `story`, `materialize`, `validators` (with listed `opaque/` exceptions), `context`, `inspector`, `CompileSessionTracker.ts`, and `SparkdownCompiler.ts` (reverse boundary plus no `validate*` member rule).
