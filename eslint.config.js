import { builtinModules } from "node:module";
import tsParser from "@typescript-eslint/parser";
import yml from "eslint-plugin-yml";
import sparkdownGrammar from "./packages/eslint-plugin-sparkdown-grammar/src/index.ts";

const SCRIPT_FILES = ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"];

const GRAMMAR_SOURCES = {
  story: "definitions/yaml/sparkdown.language-grammar.yaml",
  luau: "definitions/yaml/sparkdown-luau.language-grammar.yaml",
};

const importFormSyntax = (source, message) =>
  [
    `ImportDeclaration[source.value=${source}]`,
    `ExportNamedDeclaration[source.value=${source}]`,
    `ExportAllDeclaration[source.value=${source}]`,
    `TSImportEqualsDeclaration[moduleReference.expression.value=${source}]`,
    `ImportExpression[source.value=${source}]`,
    `ImportExpression[source.quasis.0.value.raw=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.quasis.0.value.raw=${source}]`,
    `TSImportType[argument.literal.value=${source}]`,
  ].map((selector) => ({ selector, message }));

const RADIX_SYNTAX = importFormSyntax(
  "/^@radix-ui[^a-z0-9-]/",
  "Import @radix-ui/* only inside packages/impower-ui; use the @impower/impower-ui component that wraps the primitive instead.",
);

const IMPOWER_UI_SRC_SYNTAX = importFormSyntax(
  "/(^|\\/)packages\\/impower-ui\\/src(\\/|$)/",
  "Import impower-ui through its package entries (@impower/impower-ui/components, /layout and the rest of packages/impower-ui/package.json exports), never by relative path into packages/impower-ui/src.",
);

const ROUTE_FILES = ["packages/sparkdown/src/route/**"];

const ROUTE_SIZE_RULES = {
  "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": [
    "error",
    { max: 100, skipBlankLines: true, skipComments: true },
  ],
  complexity: ["error", 25],
  "max-params": ["error", 7],
};

const ROUTE_ISOLATION_MESSAGE =
  "packages/sparkdown/src/route stays independent of the compiler: import no compiler stages, classes or utilities there (only data-only compiler/types/programAddress).";

const ROUTE_ISOLATION_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])compiler(?:[\\\\/](?!types[\\\\/]programAddress(?:\\.[cm]?[jt]s)?$).*|$)/",
  ROUTE_ISOLATION_MESSAGE,
);

const COMPILER_ALL_FILES = ["packages/sparkdown/src/compiler/**"];

const COMPILER_SIZE_RULES = {
  "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": [
    "error",
    { max: 100, skipBlankLines: true, skipComments: true },
  ],
  complexity: ["error", 25],
  "max-params": ["error", 7],
};

const COMPILER_ENFORCED_SIZE_FILES = [
  "packages/sparkdown/src/compiler/{types,messages,builtins,syntax,diagnostics,inspector,context}/**/*.{ts,mts,cts,js,mjs,cjs}",
];

const COMPILER_TYPES_FILES = ["packages/sparkdown/src/compiler/types/**"];

const COMPILER_MESSAGE_FILES = ["packages/sparkdown/src/compiler/messages/**"];

const COMPILER_BUILTINS_FILES = ["packages/sparkdown/src/compiler/builtins/**"];

const COMPILER_SYNTAX_FILES = ["packages/sparkdown/src/compiler/syntax/**"];

const COMPILER_DIAGNOSTICS_FILES = [
  "packages/sparkdown/src/compiler/diagnostics/**",
];

const COMPILER_ROOT_BARREL_PATTERN =
  "(?:^|[\\\\/])compiler(?:[\\\\/]index(?:\\.[cm]?[jt]s)?|[\\\\/]?)?$|(?:^|[\\\\/])\\.\\.(?:[\\\\/]index(?:\\.[cm]?[jt]s)?)?$";

const COMPILER_LEAF_MORPH_PATTERN =
  "(^|[\\\\/])compiler[\\\\/]morph([\\\\/]|$)|^(?:\\.[\\\\/])?\\.\\.[\\\\/]morph([\\\\/]|$)|^(?:\\.[\\\\/])?(?:\\.\\.[\\\\/]){2,}morph(?:[\\\\/](?!types(?:\\.[cm]?[jt]s)?$|hash(?:\\.[cm]?[jt]s)?$|look(?:\\.[cm]?[jt]s)?$).*)?$";

const COMPILER_LEAF_SHARED_PATTERN =
  "(^|[\\\\/])(SparkdownCompiler|compiledPrelude|ProgramResolver|ChunkStore|collectMorphDiagnostics|morphSchema|bindMorph|validateMorph|readMorphBody|normalizeMorphKeyframes)(\\.[cm]?[jt]s)?$";

const compilerLeafSyntax = (forbiddenDomains, message) =>
  importFormSyntax(
    `/${COMPILER_LEAF_SHARED_PATTERN}|(^|[\\\\/])(${forbiddenDomains})([\\\\/]|$)|${COMPILER_LEAF_MORPH_PATTERN}|${COMPILER_ROOT_BARREL_PATTERN}/`,
    message,
  );

const COMPILER_TYPES_SYNTAX = compilerLeafSyntax(
  "messages|builtins|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/types is the compiler leaf type layer: import no other compiler domain, compiler root barrel, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs there.",
);

const COMPILER_MESSAGES_SYNTAX = compilerLeafSyntax(
  "builtins|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/messages defines compiler protocol contracts: import only compiler/types (and type-only SimulationError/SimulationFailure from src/route), never other compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_BUILTINS_SYNTAX = compilerLeafSyntax(
  "messages|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/builtins is a compiler leaf layer: import only compiler/types and program bytecode data, never other compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_SYNTAX_LAYER_SYNTAX = compilerLeafSyntax(
  "messages|builtins|diagnostics|documents|lower|lint|typecheck|workspace|story|context|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/syntax is a pure syntax and parser layer: import only compiler/types and non-compiler helpers, never higher compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_DIAGNOSTICS_SYNTAX = compilerLeafSyntax(
  "messages|builtins|documents|lower|lint|typecheck|workspace|story|context|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/diagnostics sits directly above compiler/types and compiler/syntax: import neither higher compiler domains, messages, builtins, SparkdownCompiler, ProgramResolver, ChunkStore nor inkjs there.",
);

const COMPILER_NO_ROUTE_MESSAGE =
  "packages/sparkdown/src/compiler must not import from packages/sparkdown/src/route (aside from type-only SimulationError/SimulationFailure in compiler message definitions).";

const COMPILER_NO_ROUTE_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])route([\\\\/]|$)/",
  COMPILER_NO_ROUTE_MESSAGE,
);

const COMPILER_ROUTE_BARREL_SOURCE =
  "/^(?:@impower\\/sparkdown\\/src\\/|(?:\\.\\.[\\\\/])+)route$/";

const COMPILER_MESSAGES_ROUTE_SYNTAX = [
  ...importFormSyntax(
    "/^(?!(?:@impower\\/sparkdown\\/src\\/|(?:\\.\\.[\\\\/])+)route$).*?(?:^|[\\\\/])route(?:[\\\\/]|$)/",
    COMPILER_NO_ROUTE_MESSAGE,
  ),
  ...[
    `ImportDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}][specifiers.length=0]`,
    `ImportDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}]:has(ImportDefaultSpecifier, ImportNamespaceSpecifier)`,
    `ImportDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}]:has(ImportSpecifier:not([imported.name=/^(SimulationError|SimulationFailure)$/]))`,
    `ImportDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}][importKind!="type"]:has(ImportSpecifier[importKind!="type"])`,
    `ExportNamedDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `ExportAllDeclaration[source.value=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `TSImportEqualsDeclaration[moduleReference.expression.value=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `ImportExpression[source.value=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `ImportExpression[source.quasis.0.value.raw=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `CallExpression[callee.name="require"][arguments.0.quasis.0.value.raw=${COMPILER_ROUTE_BARREL_SOURCE}]`,
    `TSImportType[argument.literal.value=${COMPILER_ROUTE_BARREL_SOURCE}]:not([qualifier.name=/^(SimulationError|SimulationFailure)$/])`,
  ].map((selector) => ({ selector, message: COMPILER_NO_ROUTE_MESSAGE })),
];

const ROUTE_BARREL_SYNTAX = importFormSyntax(
  "/^(?!@impower\\/sparkdown\\/src\\/route$).*?(?:^|[\\\\/])sparkdown[\\\\/]src[\\\\/](?:.+[\\\\/])?route(?:[\\\\/]|$)/",
  "Import Sparkdown route planning through its public barrel (@impower/sparkdown/src/route), never by relative path or deep internal subpath.",
);

const COMPILER_BARREL_SYNTAX = importFormSyntax(
  "/^(?!@impower\\/sparkdown\\/src\\/compiler(?:\\/(?:types|messages|builtins|syntax|diagnostics|documents|workspace|inspector|context|story|lower|morph|validators|typecheck))?$).*?(?:^|[\\\\/])sparkdown[\\\\/]src[\\\\/](?!inkjs[\\\\/])(?:.+[\\\\/])?compiler(?:[\\\\/]|$)/",
  "Import Sparkdown compiler APIs through @impower/sparkdown/src/compiler or a public compiler domain barrel (@impower/sparkdown/src/compiler/{types,messages,builtins,syntax,diagnostics,documents,workspace,inspector,context,story,lower,morph,validators,typecheck}), never by relative path or deep internal subpath.",
);

const VALIDATOR_FILES = ["packages/sparkdown/src/compiler/validators/**"];

const VALIDATOR_BOUNDARY_EXCEPTIONS = [
  "packages/sparkdown/src/compiler/validators/OpaquePass.ts",
  "packages/sparkdown/src/compiler/validators/ProjectValidationRunner.ts",
  "packages/sparkdown/src/compiler/validators/FastTierCopy.ts",
  "packages/sparkdown/src/compiler/validators/ScriptRuleHost.ts",
  "packages/sparkdown/src/compiler/validators/opaque/**",
];

const COMPILER_FILES = ["packages/sparkdown/src/compiler/SparkdownCompiler.ts"];

const COMPILER_SYNTAX = [
  `ClassDeclaration[id.name="SparkdownCompiler"] > ClassBody > :matches(MethodDefinition, PropertyDefinition, TSAbstractMethodDefinition)[key.name=/^validate/]`,
].map((selector) => ({
  selector,
  message:
    "SparkdownCompiler declares no validate* member: a check is a validator, a table or a project check registered in packages/sparkdown/src/compiler/validators/registry.ts, or an OpaquePass in packages/sparkdown/src/compiler/validators/opaque.",
}));

const COMPILER_REVERSE_SYNTAX = importFormSyntax(
  "/^@lezer\\/common([\\\\/].*)?$|^@impower\\/textmate-grammar-tree([\\\\/].*)?$|(^|[\\\\/])(inkjs|lower|morph|lint|typecheck)([\\\\/]|$)/",
  "SparkdownCompiler.ts is a thin coordinator facade: delegate syntax-tree, Ink-AST, lowering, morph, lint and typechecker work to its stage classes instead of importing @lezer/common, @impower/textmate-grammar-tree, inkjs, compiler/lower, morph, compiler/lint or compiler/typecheck directly.",
);

const forbiddenBarrelExportSyntax = (source, symbolPattern, message) =>
  [
    `ImportDeclaration[source.value=${source}][specifiers.length=0]`,
    `ImportDeclaration[source.value=${source}]:has(ImportDefaultSpecifier, ImportNamespaceSpecifier)`,
    `ImportDeclaration[source.value=${source}]:has(ImportSpecifier[imported.name=${symbolPattern}], ImportSpecifier[imported.value=${symbolPattern}])`,
    `ExportNamedDeclaration[source.value=${source}]:has(ExportSpecifier[local.name=${symbolPattern}], ExportSpecifier[local.value=${symbolPattern}])`,
    `ExportAllDeclaration[source.value=${source}]`,
    `TSImportEqualsDeclaration[moduleReference.expression.value=${source}]`,
    `ImportExpression[source.value=${source}]`,
    `ImportExpression[source.quasis.0.value.raw=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.quasis.0.value.raw=${source}]`,
    `TSImportType[argument.literal.value=${source}]:not([qualifier])`,
    `TSImportType[argument.literal.value=${source}][qualifier.name=${symbolPattern}]`,
  ].map((selector) => ({ selector, message }));

const WORKSPACE_FILES = ["packages/sparkdown/src/compiler/workspace/**"];

const WORKSPACE_SYNTAX = importFormSyntax(
  `/(^|[\\\\/])(SparkdownCompiler|compiledPrelude|StoryAssembler|IncrementalContextBuilder|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(story|context|validators|inspector|inkjs|lower|morph|lint|typecheck)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
  "A file under packages/sparkdown/src/compiler/workspace owns workspace files, documents and structure queries: import neither SparkdownCompiler, sibling compiler stages, inkjs, compiler/lower, morph, compiler/lint, compiler/typecheck, ProgramResolver nor ChunkStore there.",
);

const STORY_FILES = ["packages/sparkdown/src/compiler/story/**"];

const STORY_SYNTAX = importFormSyntax(
  `/(^|[\\\\/])(SparkdownCompiler|compiledPrelude|CompilerWorkspace|IncrementalContextBuilder|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|context|validators|inspector|morph|lint|typecheck)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
  "A file under packages/sparkdown/src/compiler/story assembles stories and chunks through its host contract: import neither SparkdownCompiler, sibling compiler stages, morph, compiler/lint nor compiler/typecheck there.",
);

const VALIDATOR_MESSAGE =
  "A file under packages/sparkdown/src/compiler/validators reaches the project only through the ProjectReadView it is handed: import neither SparkProgram, SparkdownCompiler, sibling compiler stages, the document registry, inkjs, ProgramResolver, ChunkStore nor @lezer/common there. An OpaquePass file is the listed exception.";

const VALIDATOR_TYPES_SOURCE =
  "/(?:^|[\\\\/])types(?:[\\\\/](?:programTypes|index)(?:\\.[cm]?[jt]s)?|[\\\\/]?)?$/";

const VALIDATOR_DOCUMENTS_BARREL_SOURCE =
  "/(?:^|[\\\\/])documents(?:[\\\\/]index(?:\\.[cm]?[jt]s)?|[\\\\/]?)?$/";

const VALIDATOR_SYNTAX = [
  ...importFormSyntax(
    `/^@lezer\\/common([\\\\/].*)?$|(^|[\\\\/])(SparkProgram|SparkdownCompiler|compiledPrelude|SparkdownDocumentRegistry|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|inspector|inkjs)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
    VALIDATOR_MESSAGE,
  ),
  ...forbiddenBarrelExportSyntax(
    VALIDATOR_TYPES_SOURCE,
    "/^SparkProgram$/",
    VALIDATOR_MESSAGE,
  ),
  ...forbiddenBarrelExportSyntax(
    VALIDATOR_DOCUMENTS_BARREL_SOURCE,
    "/^SparkdownDocumentRegistry$/",
    VALIDATOR_MESSAGE,
  ),
];

const VALIDATOR_OPAQUE_SYNTAX = importFormSyntax(
  `/(^|[\\\\/])(SparkdownCompiler|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|inspector|inkjs)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
  "An OpaquePass file under packages/sparkdown/src/compiler/validators reaches other stages only through its host contract: import neither SparkdownCompiler, sibling compiler stages, inkjs, ProgramResolver nor ChunkStore there.",
);

const CONTEXT_BUILDER_FILES = ["packages/sparkdown/src/compiler/context/**"];

const CONTEXT_BUILDER_SYNTAX = importFormSyntax(
  `/^@lezer\\/common([\\\\/].*)?$|(^|[\\\\/])(SparkdownCompiler|compiledPrelude|SparkdownDocumentRegistry|CompilerWorkspace|StoryAssembler|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore|Story)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|documents|lower|lint|typecheck|workspace|story|validators|inspector|inkjs)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
  "A file under packages/sparkdown/src/compiler/context builds the context from the sources it is handed: import neither SparkdownCompiler, sibling compiler stages, the document registry, @lezer/common nor Ink's Story there.",
);

const INSPECTOR_FILES = ["packages/sparkdown/src/compiler/inspector/**"];

const INSPECTOR_SYNTAX = importFormSyntax(
  `/(^|[\\\\/])(SparkdownCompiler|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProjectValidationRunner|ProgramValidationStage|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|validators|inkjs)([\\\\/]|$)|${COMPILER_ROOT_BARREL_PATTERN}/`,
  "A file under packages/sparkdown/src/compiler/inspector inspects definitions from the host and programs it is handed: import neither SparkdownCompiler, sibling compiler stages, ProgramResolver, ChunkStore, inkjs nor compiler/validators there.",
);

const INTERPRETER_FILES = [
  "packages/spark-engine/src/game/modules/interpreter/**/*.ts",
];

const INTERPRETER_SIZE_RULES = {
  "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": [
    "error",
    { max: 100, skipBlankLines: true, skipComments: true },
  ],
  complexity: ["error", 25],
  "max-params": ["error", 7],
};

const INTERPRETER_COLLABORATOR_FILES = [
  "packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline}/**",
];

const INTERPRETER_COLLABORATOR_SYNTAX = importFormSyntax(
  "/(^|\\/)(InterpreterModule|Game|Module|Connection|AssetModule|AudioModule|UIModule|WorldModule|CoreModule|SynthBuffer)(\\.[cm]?[jt]s)?$|(^|\\/)core\\/classes\\/messages(\\/|$)/",
  "A pure collaborator under packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline} must stay isolated from live engine and transport classes: import neither InterpreterModule, Game, Module, Connection, AssetModule nor sibling Module/RPC message classes there.",
);

const INTERPRETER_FACADE_FILES = [
  "packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts",
];

const INTERPRETER_FACADE_MESSAGE =
  "InterpreterModule.ts is a thin coordinator facade: delegate display scanning, directive reading and cue resolution to InterpreterContextView, StoryLineParser, BeatQueueStore and BeatTimelineCompiler instead of importing @impower/sparkdown/src/display/*, readDirective or readCue directly.";

const COMPILER_SYNTAX_BARREL_SOURCE =
  "/^@impower\\/sparkdown\\/src\\/compiler\\/syntax$/";

const INTERPRETER_FACADE_SYNTAX = [
  ...importFormSyntax(
    "/^@impower\\/sparkdown\\/src\\/display(\\/|$)|(^|\\/)(sparkdown\\/src\\/display)(\\/|$)|(^|\\/)(readDirective|readCue)(\\.[cm]?[jt]s)?$/",
    INTERPRETER_FACADE_MESSAGE,
  ),
  ...[
    `ImportDeclaration[source.value=${COMPILER_SYNTAX_BARREL_SOURCE}]:has(ImportSpecifier[imported.name=/^(readDirective|readCue)$/])`,
    `ImportDeclaration[source.value=${COMPILER_SYNTAX_BARREL_SOURCE}]:has(ImportNamespaceSpecifier)`,
    `ExportNamedDeclaration[source.value=${COMPILER_SYNTAX_BARREL_SOURCE}]:has(ExportSpecifier[local.name=/^(readDirective|readCue)$/])`,
    `ExportAllDeclaration[source.value=${COMPILER_SYNTAX_BARREL_SOURCE}]`,
    `TSImportType[argument.literal.value=${COMPILER_SYNTAX_BARREL_SOURCE}][qualifier.name=/^(readDirective|readCue)$/]`,
  ].map((selector) => ({ selector, message: INTERPRETER_FACADE_MESSAGE })),
];

const ASSETS_MODULE_SIZE_RULES = {
  "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": ["error", { max: 100, skipBlankLines: true, skipComments: true }],
  complexity: ["error", 25],
  "max-params": ["error", 7],
};

const ASSETS_COLLABORATOR_SYNTAX = importFormSyntax(
  "/(^|\\/)(AssetModule|Game|UIModule|AudioModule|WorldModule|InterpreterModule|CoreModule)(\\.[cm]?[jt]s)?$/",
  "Collaborators under packages/spark-engine/src/game/modules/assets/{resolve,predict,pins} must not import AssetModule, sibling Module classes, or Game; pass cross-module access through narrow structural ports.",
);

const ASSETS_PURE_MESSAGE_MESSAGE =
  "Pure asset collaborators under packages/spark-engine/src/game/modules/assets/{resolve,predict} must not import Connection, Module, or request/notification message classes (aside from type-only DrawAheadPicture).";

const DRAW_AHEAD_MESSAGE_SOURCE = "/(^|\\/)DrawAheadMessage(\\.[cm]?[jt]s)?$/";

const ASSETS_PURE_SYNTAX = [
  ...importFormSyntax(
    "/^@impower\\/jsonrpc(\\/.*)?$|(^|\\/)(Connection|Module|(?!DrawAheadMessage(?:\\.[cm]?[jt]s)?$)[A-Za-z0-9_]+Message)(\\.[cm]?[jt]s)?$/",
    ASSETS_PURE_MESSAGE_MESSAGE,
  ),
  ...[
    `ImportDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}][specifiers.length=0]`,
    `ImportDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}]:has(ImportDefaultSpecifier, ImportNamespaceSpecifier)`,
    `ImportDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}]:has(ImportSpecifier:not([imported.name="DrawAheadPicture"]))`,
    `ImportDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}][importKind!="type"]:has(ImportSpecifier[importKind!="type"])`,
    `ExportNamedDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `ExportAllDeclaration[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `TSImportEqualsDeclaration[moduleReference.expression.value=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `ImportExpression[source.value=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `ImportExpression[source.quasis.0.value.raw=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `CallExpression[callee.name="require"][arguments.0.quasis.0.value.raw=${DRAW_AHEAD_MESSAGE_SOURCE}]`,
    `TSImportType[argument.literal.value=${DRAW_AHEAD_MESSAGE_SOURCE}]:not([qualifier.name="DrawAheadPicture"])`,
  ].map((selector) => ({ selector, message: ASSETS_PURE_MESSAGE_MESSAGE })),
];

const ASSET_MODULE_REVERSE_SYNTAX = importFormSyntax(
  "/(^|\\/)(loadingBeats|pictureRuns|previewWindow)(\\.[cm]?[jt]s)?$/",
  "AssetModule.ts delegates preloading and lookahead math to AssetItemResolver, SceneAssetPredictor, and AssetPinCoordinator; do not import loadingBeats, pictureRuns, or previewWindow directly in AssetModule.ts.",
);

const HOST_FREE_FILES = ["packages/spark-debug-adapter/**"];

const NODE_BUILTINS = builtinModules.filter((name) => /^[a-z][a-z0-9_]*$/.test(name));

const HOST_FREE_SYNTAX = importFormSyntax(
  `/^(vscode|node:.*|(${NODE_BUILTINS.join("|")})([^a-z0-9_-].*)?)$/`,
  "packages/spark-debug-adapter runs in a browser page as well as the extension host: import neither vscode nor a Node built-in there; take host services through a constructor option.",
);

const AUDIO_ENFORCED_FILES = [
  "packages/spark-engine/src/game/modules/audio/{classes,catalog,plan,transport}/**/*.ts",
];

const AUDIO_COLLABORATOR_FILES = [
  "packages/spark-engine/src/game/modules/audio/{catalog,plan,transport}/**",
];

const AUDIO_PURE_FILES = [
  "packages/spark-engine/src/game/modules/audio/{catalog,plan}/**",
];

const AUDIO_CATALOG_FILES = [
  "packages/spark-engine/src/game/modules/audio/catalog/**",
];

const AUDIO_MODULE_FILES = [
  "packages/spark-engine/src/game/modules/audio/classes/AudioModule.ts",
];

const AUDIO_UPWARD_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])(AudioModule|InterpreterModule|AssetModule|UIModule|WorldModule|CoreModule|DEFAULT_MODULES|Coordinator|Game)(\\.[cm]?[jt]s)?$/",
  "Collaborators under packages/spark-engine/src/game/modules/audio/{catalog,plan,transport} stay isolated from coordinators: import neither AudioModule, sibling Modules, Coordinator nor Game there; take narrow structural ports instead.",
);

const AUDIO_PURE_SYNTAX = importFormSyntax(
  "/^(node:)?timers([\\\\/].*)?$|(^|[\\\\/])(Connection|Module|Clock|SynthBuffer|AudioPlaybackTransport)(\\.[cm]?[jt]s)?$|(^|[\\\\/])transport([\\\\/]|$)|(^|[\\\\/])classes[\\\\/]messages([\\\\/]|$)|Message(\\.[cm]?[jt]s)?$/",
  "Pure collaborators under packages/spark-engine/src/game/modules/audio/{catalog,plan} run without wire, timer, synthesis or transport side effects: import neither AudioPlaybackTransport, Connection, Module, Clock, timers, SynthBuffer nor message classes there.",
);

const AUDIO_CATALOG_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])AudioChannelPlanner(\\.[cm]?[jt]s)?$|(^|[\\\\/])plan([\\\\/]|$)/",
  "AudioAssetCatalog is the leaf lookup layer under packages/spark-engine/src/game/modules/audio/catalog: import neither AudioChannelPlanner nor modules/audio/plan there.",
);

const AUDIO_REVERSE_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])(SynthBuffer|parseTones|synthesizeSound)(\\.[cm]?[jt]s)?$/",
  "AudioModule.ts is a thin coordinator: delegate tone parsing to AudioAssetCatalog and SynthBuffer synthesis to AudioPlaybackTransport instead of importing SynthBuffer, parseTones or synthesizeSound directly.",
);

const FORM_CONTROL_MESSAGE =
  "Render form controls only inside packages/impower-ui; use its Switch, Select, TextField or ChoiceGroup instead of a bare <input>, <select> or <textarea>.";

const FORM_CONTROL_SYNTAX = [
  {
    selector:
      'JSXOpeningElement[name.name=/^(select|textarea)$/], JSXOpeningElement[name.name="input"]:not(:has(JSXAttribute[name.name="type"][value.value="file"]))',
    message: FORM_CONTROL_MESSAGE,
  },
];

const BUTTON_DIALOG_MESSAGE =
  'Render buttons, dialogs and menus only inside packages/impower-ui; use its Button, Dialog, DockedDialog, Popover or Dropdown instead of a bare <button> or a hand-written role="dialog", "menu" or "menuitem".';

const BUTTON_DIALOG_ROLES = "/^(dialog|menu|menuitem)$/";

const BUTTON_DIALOG_SYNTAX = [
  {
    selector: [
      'JSXOpeningElement[name.name="button"]',
      `JSXAttribute[name.name="role"][value.value=${BUTTON_DIALOG_ROLES}]`,
      `JSXAttribute[name.name="role"] > JSXExpressionContainer > Literal[value=${BUTTON_DIALOG_ROLES}]`,
      `JSXAttribute[name.name="role"] > JSXExpressionContainer > TemplateLiteral[expressions.length=0] > TemplateElement[value.raw=${BUTTON_DIALOG_ROLES}]`,
    ].join(", "),
    message: BUTTON_DIALOG_MESSAGE,
  },
];

export default [
  {
    ignores: ["**/dist/**", "**/out/**", "**/.tmp/**", "**/coverage/**"],
  },
  ...yml.configs["flat/base"],
  {
    files: Object.values(GRAMMAR_SOURCES),
    plugins: {
      "sparkdown-grammar": sparkdownGrammar,
    },
    settings: { "sparkdown-grammar": GRAMMAR_SOURCES },
    rules: { ...sparkdownGrammar.configs.recommended.rules },
  },
  {
    files: SCRIPT_FILES,
    languageOptions: { parser: tsParser },
  },
  {
    files: SCRIPT_FILES,
    ignores: ["packages/impower-ui/**", "packages/sparkdown/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
      ],
    },
  },
  {
    files: ["packages/impower-ui/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
      ],
    },
  },
  {
    files: ["packages/sparkdown/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-syntax": ["error", ...RADIX_SYNTAX],
    },
  },
  {
    files: ROUTE_FILES,
    rules: {
      ...ROUTE_SIZE_RULES,
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_ISOLATION_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_ALL_FILES,
    ignores: COMPILER_MESSAGE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_ENFORCED_SIZE_FILES,
    rules: {
      ...COMPILER_SIZE_RULES,
    },
  },
  {
    files: COMPILER_TYPES_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_TYPES_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_MESSAGE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_MESSAGES_ROUTE_SYNTAX,
        ...COMPILER_MESSAGES_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_BUILTINS_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_BUILTINS_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_SYNTAX_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_SYNTAX_LAYER_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_DIAGNOSTICS_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_DIAGNOSTICS_SYNTAX,
      ],
    },
  },
  {
    files: HOST_FREE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...HOST_FREE_SYNTAX,
      ],
    },
  },
  {
    files: WORKSPACE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...WORKSPACE_SYNTAX,
      ],
    },
  },
  {
    files: STORY_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...STORY_SYNTAX,
      ],
    },
  },
  {
    files: VALIDATOR_FILES,
    ignores: VALIDATOR_BOUNDARY_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_SYNTAX,
      ],
    },
  },
  {
    files: VALIDATOR_BOUNDARY_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_OPAQUE_SYNTAX,
      ],
    },
  },
  {
    files: CONTEXT_BUILDER_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...CONTEXT_BUILDER_SYNTAX,
      ],
    },
  },
  {
    files: INSPECTOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...INSPECTOR_SYNTAX,
      ],
    },
  },
  {
    files: COMPILER_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_SYNTAX,
        ...COMPILER_REVERSE_SYNTAX,
      ],
      "max-lines": ["error", { max: 350, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: INTERPRETER_FILES,
    rules: {
      ...INTERPRETER_SIZE_RULES,
    },
  },
  {
    files: INTERPRETER_COLLABORATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...INTERPRETER_COLLABORATOR_SYNTAX,
      ],
    },
  },
  {
    files: INTERPRETER_FACADE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...INTERPRETER_FACADE_SYNTAX,
      ],
    },
  },
  {
    files: ["impower-dev/**/*.{tsx,jsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...FORM_CONTROL_SYNTAX,
        ...BUTTON_DIALOG_SYNTAX,
      ],
    },
  },
  {
    files: ["impower-dev/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...IMPOWER_UI_SRC_SYNTAX,
      ],
    },
  },
  {
    files: ["impower-dev/src/**/*.{tsx,jsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...IMPOWER_UI_SRC_SYNTAX,
        ...FORM_CONTROL_SYNTAX,
        ...BUTTON_DIALOG_SYNTAX,
      ],
    },
  },
  {
    files: ["packages/spark-engine/src/game/modules/assets/**/*.ts"],
    rules: ASSETS_MODULE_SIZE_RULES,
  },
  {
    files: ["packages/spark-engine/src/game/modules/assets/pins/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...ASSETS_COLLABORATOR_SYNTAX,
      ],
    },
  },
  {
    files: ["packages/spark-engine/src/game/modules/assets/{resolve,predict}/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...ASSETS_COLLABORATOR_SYNTAX,
        ...ASSETS_PURE_SYNTAX,
      ],
    },
  },
  {
    files: ["packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...ASSET_MODULE_REVERSE_SYNTAX,
      ],
    },
  },
  {
    files: AUDIO_ENFORCED_FILES,
    rules: {
      "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 100, skipBlankLines: true, skipComments: true }],
      complexity: ["error", 25],
      "max-params": ["error", 7],
    },
  },
  {
    files: AUDIO_COLLABORATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...AUDIO_UPWARD_SYNTAX,
      ],
    },
  },
  {
    files: AUDIO_PURE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...AUDIO_UPWARD_SYNTAX,
        ...AUDIO_PURE_SYNTAX,
      ],
    },
  },
  {
    files: AUDIO_CATALOG_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...AUDIO_UPWARD_SYNTAX,
        ...AUDIO_PURE_SYNTAX,
        ...AUDIO_CATALOG_SYNTAX,
      ],
    },
  },
  {
    files: AUDIO_MODULE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...AUDIO_REVERSE_SYNTAX,
      ],
    },
  },
];
