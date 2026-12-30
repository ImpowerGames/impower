import { builtinModules } from "node:module";
import tsParser from "@typescript-eslint/parser";
import yml from "eslint-plugin-yml";
import sparkdownGrammar from "./packages/eslint-plugin-sparkdown-grammar/src/index.ts";
import { diagnosticTableConfigs } from "./scripts/diagnostic-lint-rules.mjs";
import { readBaseline, sizeLimitConfigs } from "./scripts/size-limits.mjs";

const SCRIPT_FILES = ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"];

const GRAMMAR_SOURCES = {
  story: "definitions/yaml/sparkdown.language-grammar.yaml",
  luau: "definitions/yaml/sparkdown-luau.language-grammar.yaml",
  topics: "definitions/yaml/grammar",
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
  "packages/sparkdown/src/compiler/**/*.{ts,mts,cts,js,mjs,cjs}",
];

const COMPILER_SIZE_IGNORES = [
  "packages/sparkdown/src/compiler/typecheck/luau/**",
];

const COMPILER_MESSAGE_FILES = ["packages/sparkdown/src/compiler/messages/**"];

const COMPILER_BARREL_SUFFIX =
  "(?:[\\\\/](?:\\.[\\\\/])*(?:index(?:\\.[cm]?[jt]s)?|\\.?))?$";

const COMPILER_ROOT_BARREL_DEEP3_PATTERN = `(?:^|[\\\\/])compiler${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*\\.\\.(?:[\\\\/](?:\\.[\\\\/])*\\.\\.){2,}${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.(?:[\\\\/]\\.\\.){2,}[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.[\\\\/]\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*${COMPILER_BARREL_SUFFIX}`;

const COMPILER_ROOT_BARREL_DEEP_PATTERN = `(?:^|[\\\\/])compiler${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*\\.\\.(?:[\\\\/](?:\\.[\\\\/])*\\.\\.)+${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.(?:[\\\\/]\\.\\.)+[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*${COMPILER_BARREL_SUFFIX}`;

const COMPILER_ROOT_BARREL_SHALLOW_PATTERN = `${COMPILER_ROOT_BARREL_DEEP_PATTERN}|^(?:\\.[\\\\/])*\\.\\.${COMPILER_BARREL_SUFFIX}|(?:^|[\\\\/])\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.${COMPILER_BARREL_SUFFIX}`;

const COMPILER_ROOT_BARREL_ROOT_PATTERN = `(?:^|[\\\\/])compiler${COMPILER_BARREL_SUFFIX}|^\\.${COMPILER_BARREL_SUFFIX}|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.${COMPILER_BARREL_SUFFIX}`;

const COMPILER_LEAF_MORPH_PATTERN =
  "(?:^|[\\\\/])compiler[\\\\/]morph(?:[\\\\/]|$)|^(?:\\.[\\\\/])*\\.\\.[\\\\/]morph(?:[\\\\/]|$)|(?:^|[\\\\/])morph(?:[\\\\/](?!types(?:\\.[cm]?[jt]s)?$|hash(?:\\.[cm]?[jt]s)?$|look(?:\\.[cm]?[jt]s)?$).*)?$";

const COMPILER_LEAF_SHARED_PATTERN =
  "(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|ProgramResolver|ChunkStore|collectMorphDiagnostics|morphSchema|bindMorph|validateMorph|readMorphBody|normalizeMorphKeyframes)(\\.[cm]?[jt]s)?$";

const compilerLeafSyntax = (forbiddenDomains, message) => (rootBarrelPattern) =>
  importFormSyntax(
    `/${COMPILER_LEAF_SHARED_PATTERN}|(^|[\\\\/])(${forbiddenDomains})([\\\\/]|$)|${COMPILER_LEAF_MORPH_PATTERN}|${rootBarrelPattern}/`,
    message,
  );

const COMPILER_TYPES_SYNTAX = compilerLeafSyntax(
  "messages|builtins|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|materialize|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/types is the compiler leaf type layer: import no other compiler domain, compiler root barrel, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs there.",
);

const COMPILER_MESSAGES_SYNTAX = compilerLeafSyntax(
  "builtins|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|materialize|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/messages defines compiler protocol contracts: import only compiler/types (and type-only SimulationError/SimulationFailure from src/route), never other compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_BUILTINS_SYNTAX = compilerLeafSyntax(
  "messages|syntax|diagnostics|documents|lower|lint|typecheck|workspace|story|context|materialize|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/builtins is a compiler leaf layer: import only compiler/types and program bytecode data, never other compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_SYNTAX_LAYER_SYNTAX = compilerLeafSyntax(
  "messages|builtins|diagnostics(?![\\\\/]defineDiagnostics\\.ts$)|documents|lower|lint|typecheck|workspace|story|context|materialize|validators|inspector|inkjs",
  "packages/sparkdown/src/compiler/syntax is a pure syntax and parser layer: import only compiler/types, compiler/diagnostics/defineDiagnostics.ts and non-compiler helpers, never higher compiler domains, SparkdownCompiler, ProgramResolver, ChunkStore or inkjs.",
);

const COMPILER_DIAGNOSTICS_SYNTAX = compilerLeafSyntax(
  "messages|builtins|documents|lower(?![\\\\/][\\w\\\\/]+\\.diagnostics\\.ts$)|lint|typecheck|workspace|story|context|materialize|validators(?![\\\\/][\\w\\\\/]+\\.diagnostics\\.ts$)|inspector|inkjs",
  "packages/sparkdown/src/compiler/diagnostics sits directly above compiler/types and compiler/syntax: import neither higher compiler domains (the *.diagnostics.ts tables of compiler/lower and compiler/validators aside), messages, builtins, SparkdownCompiler, ProgramResolver, ChunkStore nor inkjs there.",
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
  "/^(?!@impower\\/sparkdown\\/src\\/compiler(?:\\/(?:types|messages|builtins|syntax|diagnostics|documents|workspace|inspector|context|story|lower|morph|validators|typecheck))?$).*?(?:^|[\\\\/])sparkdown[\\\\/]src[\\\\/](?!inkjs[\\\\/]compiler(?:[\\\\/](?!.*\\.\\.[\\\\/])|$))(?:.+[\\\\/])?compiler(?:[\\\\/]|$)/",
  "Import Sparkdown compiler APIs through @impower/sparkdown/src/compiler or a public compiler domain barrel (@impower/sparkdown/src/compiler/{types,messages,builtins,syntax,diagnostics,documents,workspace,inspector,context,story,lower,morph,validators,typecheck}), never by relative path or deep internal subpath.",
);

const VALIDATOR_FILES = ["packages/sparkdown/src/compiler/validators/**"];
const VALIDATOR_SHALLOW_FILES = ["packages/sparkdown/src/compiler/validators/*"];

const VALIDATOR_SHALLOW_EXCEPTIONS = [
  "packages/sparkdown/src/compiler/validators/OpaquePass.ts",
  "packages/sparkdown/src/compiler/validators/ProjectValidationRunner.ts",
  "packages/sparkdown/src/compiler/validators/ProgramValidationStage.ts",
  "packages/sparkdown/src/compiler/validators/FastTierCopy.ts",
  "packages/sparkdown/src/compiler/validators/ScriptRuleHost.ts",
  "packages/sparkdown/src/compiler/validators/validationWalkers.ts",
];

const VALIDATOR_DEEP_EXCEPTIONS = [
  "packages/sparkdown/src/compiler/validators/opaque/**",
];

const VALIDATOR_BOUNDARY_EXCEPTIONS = [
  ...VALIDATOR_SHALLOW_EXCEPTIONS,
  ...VALIDATOR_DEEP_EXCEPTIONS,
];

const COMPILER_FILES = ["packages/sparkdown/src/compiler/SparkdownCompiler.ts"];
const COMPILER_SESSION_TRACKER_FILES = [
  "packages/sparkdown/src/compiler/CompileSessionTracker.ts",
];

const COMPILER_SESSION_TRACKER_SYNTAX = importFormSyntax(
  `/^@lezer\\/common([\\\\/].*)?$|^@impower\\/textmate-grammar-tree([\\\\/].*)?$|(^|[\\\\/])(SparkdownCompiler|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|materialize|validators|inspector|inkjs|lower|morph|lint|typecheck)([\\\\/]|$)|${COMPILER_ROOT_BARREL_ROOT_PATTERN}/`,
  "CompileSessionTracker.ts tracks compile session caching and change summaries only: import neither SparkdownCompiler, compiler stage modules, @lezer/common, @impower/textmate-grammar-tree, inkjs, compiler/lower, morph, compiler/lint, compiler/typecheck nor the compiler root barrel there.",
);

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
    `TSImportType[argument.literal.value=${source}] > TSQualifiedName Identifier[name=${symbolPattern}]`,
  ].map((selector) => ({ selector, message }));

const DOCUMENTS_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|materialize|inspector)([\\\\/]|$)|(^|[\\\\/])(?<!lower[\\\\/])context([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/documents owns document parsing, fast-tier syntax validation and per-document annotators: import neither SparkdownCompiler, upper pipeline stages (workspace, story, context, materialize, inspector), ProjectValidationRunner, ProgramValidationStage, ProgramResolver, ChunkStore nor the compiler root barrel there.",
  );

const LOWER_CONTEXT_DEEP3_PATTERN =
  "(?:^|[\\\\/])compiler[\\\\/]context(?:[\\\\/]|$)|(?:^|[\\\\/])context[\\\\/]|^(?:\\.[\\\\/])*\\.\\.(?:[\\\\/](?:\\.[\\\\/])*\\.\\.){2,}[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/].*[\\\\/]\\.\\.[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/]\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$";

const LOWER_CONTEXT_DEEP_PATTERN =
  "(?:^|[\\\\/])compiler[\\\\/]context(?:[\\\\/]|$)|(?:^|[\\\\/])context[\\\\/]|^(?:\\.[\\\\/])*\\.\\.(?:[\\\\/](?:\\.[\\\\/])*\\.\\.)+[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/]\\.\\.[\\\\/].*[\\\\/]\\.\\.[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/][^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$";

const LOWER_CONTEXT_SHALLOW_PATTERN =
  "(?:^|[\\\\/])compiler[\\\\/]context(?:[\\\\/]|$)|(?:^|[\\\\/])context[\\\\/]|^(?:\\.[\\\\/])*\\.\\.(?:[\\\\/](?:\\.[\\\\/])*\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|(?:^|[\\\\/])\\.\\.[\\\\/].*[\\\\/]\\.\\.[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$|^(?:\\.[\\\\/])*[^\\\\/.][^\\\\/]*[\\\\/]\\.\\.[\\\\/]\\.\\.(?:[\\\\/]\\.\\.)*[\\\\/](?:\\.[\\\\/])*context(?:\\.[cm]?[jt]s)?$";

const LOWER_SYNTAX = (rootBarrelPattern, contextPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|SparkdownDocumentRegistry|SparkdownDocument|CompilationAnnotator|SparkdownCombinedAnnotator|SparkdownAnnotator|LoweredScript|DefineTypeNameIndex|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|builtins|documents|workspace|story|materialize|validators|inspector|morph|lint)([\\\\/]|$)|(^|[\\\\/])typecheck(?![\\\\/](?:luau[\\\\/](?:Ast|Location)|bridge[\\\\/](?:readLuauAst|LuauUnitNodes|closureReading|luauStatementError|syntaxErrorRange|luauDocumentCache))(?:\\.[cm]?[jt]s)?$)([\\\\/]|$)|${contextPattern}|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/lower lowers syntax trees into Ink AST and statement memos through compiler/types, compiler/syntax, compiler/diagnostics and the narrow typecheck Luau AST/reader port (typecheck/luau/{Ast,Location} and typecheck/bridge/{readLuauAst,LuauUnitNodes,closureReading,luauStatementError,syntaxErrorRange,luauDocumentCache}): import neither SparkdownCompiler, ProgramResolver, ChunkStore, compiler/documents, compiler/workspace, compiler/story, compiler/context, compiler/materialize, compiler/validators, compiler/inspector, compiler/morph, compiler/lint, other compiler/typecheck modules nor the compiler root barrel there.",
  );

const LINT_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|SparkdownDocumentRegistry|SparkdownDocument|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|builtins|documents|lower|morph|workspace|story|context|materialize|validators|inspector|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/lint performs pure Luau and script linting over compiler/types, compiler/syntax, compiler/diagnostics and compiler/typecheck: import neither SparkdownCompiler, compiler/documents, compiler/lower, compiler/morph, pipeline stages (workspace, story, context, materialize, validators, inspector), inkjs, ProgramResolver, ChunkStore nor the compiler root barrel there.",
  );

const MORPH_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|SparkdownDocumentRegistry|SparkdownDocument|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|builtins|documents|lint|typecheck|workspace|story|materialize|validators|inspector|inkjs)([\\\\/]|$)|(^|[\\\\/])(?<!lower[\\\\/])context([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/morph validates morph definitions through compiler/types, compiler/syntax, compiler/diagnostics, compiler/lower and pure morph helpers: import neither SparkdownCompiler, compiler/documents, compiler/lint, compiler/typecheck, pipeline stages (workspace, story, context, materialize, validators, inspector), inkjs, ProgramResolver, ChunkStore nor the compiler root barrel there.",
  );

const TYPECHECK_LUAU_FILES = [
  "packages/sparkdown/src/compiler/typecheck/luau/**",
];

const TYPECHECK_LUAU_SYNTAX = importFormSyntax(
  "/^(?!\\.[\\\\/])|(?:^|[\\\\/])\\.\\.(?:[\\\\/]|$)/",
  "packages/sparkdown/src/compiler/typecheck/luau is the MIT-ported upstream Luau typechecker: import only sibling modules inside typecheck/luau (./*), never Sparkdown modules, parent paths or external packages.",
);

const TYPECHECK_BRIDGE_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|SparkdownDocumentRegistry|SparkdownDocument|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|builtins|documents|lower|lint|morph|workspace|story|context|materialize|validators|inspector|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/typecheck/bridge adapts Sparkdown CSTs to the ported typecheck/luau solver through typecheck/luau, compiler/types, compiler/syntax and compiler/diagnostics: import neither SparkdownCompiler, compiler/documents, compiler/lower, compiler/lint, compiler/morph, pipeline stages (workspace, story, context, materialize, validators, inspector), inkjs, ProgramResolver, ChunkStore nor the compiler root barrel there.",
  );

const WORKSPACE_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(story|context|materialize|validators|inspector|inkjs|lower|morph|lint|typecheck)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/workspace owns workspace files, documents and structure queries: import neither SparkdownCompiler, sibling compiler stages, inkjs, compiler/lower, morph, compiler/lint, compiler/typecheck, ProgramResolver nor ChunkStore there.",
  );

const STORY_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|context|materialize|validators(?![\\\\/][\\w\\\\/]+\\.diagnostics\\.ts$)|inspector|morph|lint|typecheck)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/story assembles stories and chunks through its host contract: import neither SparkdownCompiler, sibling compiler stages (a validator's *.diagnostics.ts table aside), morph, compiler/lint nor compiler/typecheck there.",
  );

const MATERIALIZE_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|inspector|inkjs|lower|lint|typecheck)([\\\\/]|$)|(^|[\\\\/])validators(?![\\\\/](?:contracts|tables[\\\\/]morphs|statement[\\\\/]startScene)(?:\\.[cm]?[jt]s)?$)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/materialize populates SparkProgram channels through its host and narrow validator contract/table ports (validators/contracts, validators/tables/morphs, validators/statement/startScene): import neither SparkdownCompiler, compiler/workspace, compiler/story, compiler/inspector, other compiler/validators modules, inkjs, compiler/lower, compiler/lint, compiler/typecheck, ProgramResolver nor ChunkStore there.",
  );

const VALIDATOR_MESSAGE =
  "A file under packages/sparkdown/src/compiler/validators reaches the project only through the ProjectReadView it is handed: import neither SparkProgram, SparkdownCompiler, sibling compiler stages, the document registry, inkjs, ProgramResolver, ChunkStore nor @lezer/common there. An OpaquePass file is the listed exception.";

const VALIDATOR_TYPES_SOURCE =
  "/(?:^|[\\\\/])types(?:[\\\\/](?:\\.[\\\\/])*(?:programTypes(?:\\.[cm]?[jt]s)?|index(?:\\.[cm]?[jt]s)?|\\.?))?$/";

const VALIDATOR_DOCUMENTS_BARREL_SOURCE =
  "/(?:^|[\\\\/])documents(?:[\\\\/](?:\\.[\\\\/])*(?:index(?:\\.[cm]?[jt]s)?|\\.?))?$/";

const VALIDATOR_SYNTAX = (rootBarrelPattern) => [
  ...importFormSyntax(
    `/^@lezer\\/common([\\\\/].*)?$|(^|[\\\\/])(SparkProgram|SparkdownCompiler|CompileSessionTracker|compiledPrelude|SparkdownDocumentRegistry|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|materialize|inspector|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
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

const VALIDATOR_OPAQUE_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|DefinitionInspectorService|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|materialize|inspector|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
    "An OpaquePass file under packages/sparkdown/src/compiler/validators reaches other stages only through its host contract: import neither SparkdownCompiler, sibling compiler stages, inkjs, ProgramResolver nor ChunkStore there.",
  );

const CONTEXT_BUILDER_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/^@lezer\\/common([\\\\/].*)?$|(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|SparkdownDocumentRegistry|CompilerWorkspace|StoryAssembler|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|DefinitionInspectorService|ProgramResolver|ChunkStore|Story)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(messages|documents|lower|lint|typecheck|workspace|story|materialize|validators|inspector|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/context builds the context from the sources it is handed: import neither SparkdownCompiler, sibling compiler stages, the document registry, @lezer/common nor Ink's Story there.",
  );

const INSPECTOR_SYNTAX = (rootBarrelPattern) =>
  importFormSyntax(
    `/(^|[\\\\/])(SparkdownCompiler|CompileSessionTracker|compiledPrelude|CompilerWorkspace|StoryAssembler|IncrementalContextBuilder|ProgramMaterializer|ProjectValidationRunner|ProgramValidationStage|ProgramResolver|ChunkStore)(\\.[cm]?[jt]s)?$|(^|[\\\\/])(workspace|story|context|materialize|validators|inkjs)([\\\\/]|$)|${rootBarrelPattern}/`,
    "A file under packages/sparkdown/src/compiler/inspector inspects definitions from the host and programs it is handed: import neither SparkdownCompiler, sibling compiler stages, ProgramResolver, ChunkStore, inkjs nor compiler/validators there.",
  );

const compilerDomainConfigs = (domain, routeSyntax, buildSyntax) => [
  {
    files: [`packages/sparkdown/src/compiler/${domain}/**`],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...routeSyntax,
        ...buildSyntax(COMPILER_ROOT_BARREL_DEEP3_PATTERN),
      ],
    },
  },
  {
    files: [`packages/sparkdown/src/compiler/${domain}/*/*`],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...routeSyntax,
        ...buildSyntax(COMPILER_ROOT_BARREL_DEEP_PATTERN),
      ],
    },
  },
  {
    files: [`packages/sparkdown/src/compiler/${domain}/*`],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...routeSyntax,
        ...buildSyntax(COMPILER_ROOT_BARREL_SHALLOW_PATTERN),
      ],
    },
  },
];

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
  "/(^|\\/)(InterpreterModule|Game|Module|Connection|AssetModule|AudioModule|UIModule|WorldModule|CoreModule|SynthBuffer|ToneSampleCache)(\\.[cm]?[jt]s)?$|(^|\\/)core\\/classes\\/messages(\\/|$)/",
  "A pure collaborator under packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline} must stay isolated from live engine and transport classes: import neither InterpreterModule, Game, Module, Connection, AssetModule nor sibling Module/RPC message classes there.",
);

const INTERPRETER_FACADE_FILES = [
  "packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts",
];

const INTERPRETER_FACADE_MESSAGE =
  "InterpreterModule.ts is a thin coordinator facade: delegate display scanning, directive reading and cue resolution to InterpreterContextView, StoryLineParser, BeatQueueStore and BeatTimelineCompiler instead of importing @impower/sparkdown/src/display/*, readDirective or readCue directly.";

const COMPILER_SYNTAX_BARREL_SOURCE =
  `/^@impower\\/sparkdown\\/src\\/compiler\\/syntax${COMPILER_BARREL_SUFFIX}/`;

const INTERPRETER_FACADE_SYNTAX = [
  ...importFormSyntax(
    "/^@impower\\/sparkdown\\/src\\/display(\\/|$)|(^|\\/)(sparkdown\\/src\\/display)(\\/|$)|(^|\\/)(readDirective|readCue)(\\.[cm]?[jt]s)?$/",
    INTERPRETER_FACADE_MESSAGE,
  ),
  ...forbiddenBarrelExportSyntax(
    COMPILER_SYNTAX_BARREL_SOURCE,
    "/^(readDirective|readCue)$/",
    INTERPRETER_FACADE_MESSAGE,
  ),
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
  "/(^|\\/)(loadingBeats|pictureRuns|predictedBeats)(\\.[cm]?[jt]s)?$/",
  "AssetModule.ts delegates preloading and lookahead math to AssetItemResolver, SceneAssetPredictor, and AssetPinCoordinator; do not import loadingBeats, pictureRuns, or predictedBeats directly in AssetModule.ts.",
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
  "/^(node:)?timers([\\\\/].*)?$|(^|[\\\\/])(Connection|Module|Clock|SynthBuffer|ToneSampleCache|AudioPlaybackTransport)(\\.[cm]?[jt]s)?$|(^|[\\\\/])transport([\\\\/]|$)|(^|[\\\\/])classes[\\\\/]messages([\\\\/]|$)|Message(\\.[cm]?[jt]s)?$/",
  "Pure collaborators under packages/spark-engine/src/game/modules/audio/{catalog,plan} run without wire, timer, synthesis or transport side effects: import neither AudioPlaybackTransport, Connection, Module, Clock, timers, SynthBuffer, ToneSampleCache nor message classes there.",
);

const AUDIO_CATALOG_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])AudioChannelPlanner(\\.[cm]?[jt]s)?$|(^|[\\\\/])plan([\\\\/]|$)/",
  "AudioAssetCatalog is the leaf lookup layer under packages/spark-engine/src/game/modules/audio/catalog: import neither AudioChannelPlanner nor modules/audio/plan there.",
);

const AUDIO_REVERSE_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])(SynthBuffer|ToneSampleCache|parseTones|synthesizeSound)(\\.[cm]?[jt]s)?$/",
  "AudioModule.ts is a thin coordinator: delegate tone parsing to AudioAssetCatalog and synthesis to AudioPlaybackTransport instead of importing SynthBuffer, ToneSampleCache, parseTones or synthesizeSound directly.",
);

const UI_FILES = ["packages/spark-engine/src/game/modules/ui/**"];

const UI_FOUNDATION_FILES = [
  "packages/spark-engine/src/game/modules/ui/{state,inspect,tree,media,reactive,compose,channels,navigation}/**",
];

const UI_NAVIGATOR_FILES = [
  "packages/spark-engine/src/game/modules/ui/navigation/LayoutNavigator.ts",
];

const UI_WIRING_FILES = [
  "packages/spark-engine/src/game/modules/ui/wiring/**",
];

const UI_COORDINATOR_FILES = [
  "packages/spark-engine/src/game/modules/ui/classes/UIModule.ts",
];

const UI_RECORD_FILES = [
  "packages/spark-engine/src/game/modules/ui/state/UIStateStore.ts",
  "packages/spark-engine/src/game/modules/ui/inspect/LayoutCatalog.ts",
  "packages/spark-engine/src/game/modules/ui/channels/CastRecorder.ts",
  "packages/spark-engine/src/game/modules/ui/channels/StreamRecorder.ts",
];

const uiUpwardSource = (...modules) =>
  `/(^|[\\\\/])(${modules.join("|")})(\\.[cm]?[jt]s)?$|(^|[\\\\/])sparkdown[\\\\/]src[\\\\/](ts-vm|program)([\\\\/]|$)/`;

const UI_ABOVE = ["UIModule", "AudioModule", "InterpreterModule", "WorldModule", "CoreModule", "DEFAULT_MODULES", "Coordinator", "Module"];

const UI_FOUNDATION_MESSAGE =
  "Collaborators under packages/spark-engine/src/game/modules/ui/{state,inspect,tree,media,reactive,compose,channels,navigation} stand below UIModule: import neither UIModule, sibling Modules, Coordinator, Game nor the story VM's own modules there; take narrow structural ports and @impower/sparkdown/src/vm instead.";

const UI_FOUNDATION_SYNTAX = importFormSyntax(uiUpwardSource(...UI_ABOVE, "AssetModule", "Game"), UI_FOUNDATION_MESSAGE);

const UI_VM_RUNTIME_FILES = [
  "packages/spark-engine/src/game/modules/ui/reactive/VmBindingRuntime.ts",
];

const typesOnlySyntax = (source, message) =>
  [
    `ImportDeclaration[source.value=${source}][specifiers.length=0]`,
    `ImportDeclaration[source.value=${source}][importKind!="type"]:has(ImportDefaultSpecifier, ImportNamespaceSpecifier)`,
    `ImportDeclaration[source.value=${source}][importKind!="type"]:has(ImportSpecifier[importKind!="type"])`,
    `ExportNamedDeclaration[source.value=${source}][exportKind!="type"]`,
    `ExportAllDeclaration[source.value=${source}][exportKind!="type"]`,
    `TSImportEqualsDeclaration[moduleReference.expression.value=${source}][importKind!="type"]`,
    `ImportExpression[source.value=${source}]`,
    `ImportExpression[source.quasis.0.value.raw=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${source}]`,
    `CallExpression[callee.name="require"][arguments.0.quasis.0.value.raw=${source}]`,
  ].map((selector) => ({ selector, message }));

const UI_VM_TYPES_ONLY_SYNTAX = typesOnlySyntax(
  "/(^|[\\\\/])sparkdown[\\\\/]src[\\\\/]vm([\\\\/]|$)/",
  "Under packages/spark-engine/src/game/modules/ui only reactive/VmBindingRuntime.ts imports @impower/sparkdown/src/vm at run time: take its types with `import type`, and reach the story VM through VmBindingRuntime.",
);

const UI_NAVIGATOR_SYNTAX = [
  ...importFormSyntax(uiUpwardSource(...UI_ABOVE, "Game"), UI_FOUNDATION_MESSAGE),
  ...typesOnlySyntax(
    "/(^|[\\\\/])AssetModule(\\.[cm]?[jt]s)?$/",
    "LayoutNavigator.ts names AssetModule in its port only: take its type with `import type` there.",
  ),
];

const UI_WIRING_SYNTAX = [
  ...importFormSyntax(
    uiUpwardSource(...UI_ABOVE, "AssetModule"),
    "Files under packages/spark-engine/src/game/modules/ui/wiring build the collaborators for UIModule: import neither UIModule, sibling Modules, Coordinator nor the story VM's own modules there; take what a collaborator needs through UIHost instead.",
  ),
  ...typesOnlySyntax(
    "/(^|[\\\\/])Game(\\.[cm]?[jt]s)?$/",
    "Files under packages/spark-engine/src/game/modules/ui/wiring reach the game through UIHost: take the type of Game with `import type` there.",
  ),
];

const UI_REVERSE_MESSAGE =
  "UIModule.ts coordinates the collaborators under packages/spark-engine/src/game/modules/ui: leave morph baking to MorphCoordinator, style subjects to StyleImageController and the layout nodes to LayoutCatalog and the reactive folder instead of importing MorphBakeService, styleSubjects or the node types there.";

const UI_REVERSE_SYNTAX = [
  ...importFormSyntax(
    "/(^|[\\\\/])(MorphBakeService|styleSubjects?)(\\.[cm]?[jt]s)?$/",
    UI_REVERSE_MESSAGE,
  ),
  ...forbiddenBarrelExportSyntax(
    "/^@impower\\/sparkdown\\/src\\/compiler\\/types$/",
    "/^(Sparkle|Body|Layout|Component|Style|Animation|Theme|Element|Stream|If|For|Match|Slot|Fill)Node$/",
    UI_REVERSE_MESSAGE,
  ),
];

const UI_RECORD_SYNTAX = [
  ...importFormSyntax(
    "/^@impower[\\\\/]jsonrpc([\\\\/].*)?$|(^|[\\\\/])(Connection|Element|ElementTree)(\\.[cm]?[jt]s)?$|(^|[\\\\/])classes[\\\\/]messages([\\\\/]|$)|(^|[\\\\/])messages[\\\\/]|Message(\\.[cm]?[jt]s)?$/",
    "UIStateStore.ts, LayoutCatalog.ts, CastRecorder.ts and StreamRecorder.ts hold records and program facts only: import neither Connection, message classes, Element nor ElementTree there.",
  ),
  ...typesOnlySyntax(
    "/(^|[\\\\/])([A-Za-z]+Channels?|HeldRooms|StreamEntryViews)(\\.[cm]?[jt]s)?$/",
    "UIStateStore.ts, LayoutCatalog.ts, CastRecorder.ts and StreamRecorder.ts hold records and program facts only: the channels load message classes and elements, so take their types with `import type` there.",
  ),
];

const GAME_CORE_FILES = ["packages/spark-engine/src/game/core/**"];

const GAME_VM_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])sparkdown[\\\\/]src[\\\\/]ts-vm([\\\\/]|$)/",
  "Files under packages/spark-engine/src/game/core reach the story through the VM's surface: import nothing from packages/sparkdown/src/ts-vm there; take @impower/sparkdown/src/vm instead.",
);

const GAME_COLLABORATOR_FILES = [
  "packages/spark-engine/src/game/core/{program,execution,route,saves,preview,debug}/**",
];

const GAME_PURE_FILES = [
  "packages/spark-engine/src/game/core/route/PreviewRoutePresenter.ts",
  "packages/spark-engine/src/game/core/saves/SaveValueEditor.ts",
];

const GAME_UPWARD_SYNTAX = importFormSyntax(
  "/(^|[\\\\/])(Game|GameSurface|gameCollaborators)(\\.[cm]?[jt]s)?$/",
  "Collaborators under packages/spark-engine/src/game/core/{program,execution,route,saves,preview,debug} hold no reference back to the game that owns them: import neither Game, GameSurface nor gameCollaborators there; take the Vm, the ProgramView or a narrow structural port instead.",
);

const GAME_COORDINATOR_FILES = [
  "packages/spark-engine/src/game/core/classes/{Game,GameSurface,gameCollaborators,gameContext}.ts",
];

const GAME_REVERSE_MESSAGE =
  "Game.ts, GameSurface.ts, gameCollaborators.ts and gameContext.ts coordinate the collaborators under packages/spark-engine/src/game/core/{program,execution,route,saves,preview,debug}: leave route planning, save value listing, breakpoint resolution and story positions to them instead of importing planRoute, planRouteFallback, routeResume, listedSaveValues, startingValueListing, programBreakpoints or storyPositions directly.";

const GAME_REVERSE_SYNTAX = [
  ...importFormSyntax(
    "/(^|[\\\\/])(planRoute|planRouteFallback|routeResume|routeResumePoints|listedSaveValues|startingValueListing|programBreakpoints|storyPositions)(\\.[cm]?[jt]s)?$/",
    GAME_REVERSE_MESSAGE,
  ),
  ...forbiddenBarrelExportSyntax(
    "/^@impower\\/sparkdown\\/src\\/route$/",
    "/^(planRoute|planRouteFallback)$/",
    GAME_REVERSE_MESSAGE,
  ),
];

const GAME_PURE_SYNTAX = importFormSyntax(
  "/^@impower\\/jsonrpc([\\\\/].*)?$|(^|[\\\\/])(Connection|DEFAULT_MODULES|[A-Za-z]*Module|[A-Za-z0-9_]+Message)(\\.[cm]?[jt]s)?$|(^|[\\\\/])messages([\\\\/]|$)/",
  "PreviewRoutePresenter.ts and SaveValueEditor.ts under packages/spark-engine/src/game/core compute plain data from the program and the story VM: import neither Connection, Module classes nor message classes there.",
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

const VITEST_TEST_FILES = [
  "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
];

const VITEST_RETRY_EXEMPT_TEST_FILES = [
  "packages/sparkdown/test/corpus/corpusRecorder.test.ts",
];

const VITEST_CONFIG_FILES = [
  "**/{vitest,vite}.config.{ts,mts,cts,js,mjs,cjs}",
  "**/vitest.workspace.{ts,mts,cts,js,mjs,cjs}",
];

const VITEST_RETRY_MESSAGE =
  "Vitest test-level retries are forbidden: make the test deterministic instead of masking flakes with retry.";

const VITEST_RUNNER_NAMES = "/^(test|it|describe|suite)$/";

const VITEST_RUNNER_CALLEE = [
  `Identifier[name=${VITEST_RUNNER_NAMES}]`,
  `MemberExpression[object.type="Identifier"][object.name=${VITEST_RUNNER_NAMES}]`,
  `MemberExpression[object.type="MemberExpression"][object.object.type="Identifier"][object.object.name=${VITEST_RUNNER_NAMES}]`,
  `CallExpression[callee.type="MemberExpression"][callee.object.type="Identifier"][callee.object.name=${VITEST_RUNNER_NAMES}]`,
  `CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.type="Identifier"][callee.object.object.name=${VITEST_RUNNER_NAMES}]`,
].join(", ");

const RETRY_PROPERTY_KEY =
  'Property[computed=false][key.type="Identifier"][key.name="retry"], Property[key.type="Literal"][key.value="retry"]';

const TEST_PROPERTY_KEY =
  'Property[computed=false][key.type="Identifier"][key.name="test"], Property[key.type="Literal"][key.value="test"]';

const VITEST_TEST_RETRY_SYNTAX = [
  `CallExpression:has(> :matches(${VITEST_RUNNER_CALLEE}).callee) > ObjectExpression.arguments:nth-child(2) > :matches(${RETRY_PROPERTY_KEY})`,
  `CallExpression[callee.type="MemberExpression"][callee.object.type="Identifier"][callee.object.name=/^(vi|vitest)$/][callee.property.name="setConfig"] > ObjectExpression.arguments:first-child > :matches(${RETRY_PROPERTY_KEY})`,
].map((selector) => ({ selector, message: VITEST_RETRY_MESSAGE }));

const VITEST_CONFIG_RETRY_SYNTAX = [
  ...VITEST_TEST_RETRY_SYNTAX,
  ...[
    `ObjectExpression > :matches(${TEST_PROPERTY_KEY}) > ObjectExpression.value > :matches(${RETRY_PROPERTY_KEY})`,
    'AssignmentExpression[left.type="MemberExpression"][left.computed=false][left.property.name="retry"][left.object.type="MemberExpression"][left.object.computed=false][left.object.property.name="test"]',
    'AssignmentExpression[left.type="MemberExpression"][left.computed=true][left.property.type="Literal"][left.property.value="retry"][left.object.type="MemberExpression"][left.object.computed=false][left.object.property.name="test"]',
    'AssignmentExpression[left.type="MemberExpression"][left.computed=false][left.property.name="retry"][left.object.type="Identifier"][left.object.name="test"]',
    'AssignmentExpression[left.type="MemberExpression"][left.computed=true][left.property.type="Literal"][left.property.value="retry"][left.object.name="test"]',
  ].map((selector) => ({ selector, message: VITEST_RETRY_MESSAGE })),
];

const COMPILER_DIRECTORY = "packages/sparkdown/src/compiler/";

const STATEMENT_LIST_FILE = `${COMPILER_DIRECTORY}syntax/cstTraversal.ts`;

const STATEMENT_READER_DIRECTORIES = [
  "packages/sparkdown-language-server/src/",
  "packages/sparkdown-document-views/src/",
  "packages/sparkdown-screenplay/src/",
  "packages/codemirror-vscode-lsp-client/src/",
];

const STATEMENT_LIST_DIRECTORIES = [COMPILER_DIRECTORY, ...STATEMENT_READER_DIRECTORIES];

const PARENT_OF_PARENT =
  'MemberExpression[property.name="parent"]:matches([object.property.name="parent"], [object.expression.property.name="parent"], [object.name="parent"])';

const TESTING_NODES = [
  'UnaryExpression[operator="!"]',
  'LogicalExpression[operator=/^(&&|[|][|])$/]',
  "BinaryExpression[operator=/^[!=]==?$/]:matches([right.value=null], [right.name=undefined])",
  "IfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "ForStatement",
  "ConditionalExpression",
];

const STATEMENT_LIST_SYNTAX = [
  'MemberExpression[property.name="topNode"]',
  'MemberExpression[computed=true][property.value="topNode"]',
  'ObjectPattern > Property[key.name="topNode"]',
  'MemberExpression[property.name="isTop"]:matches([object.property.name="type"], [object.name="type"])',
  ...TESTING_NODES.flatMap((test) => [
    `${test} > ${PARENT_OF_PARENT}:not(.consequent, .alternate)`,
    `${test} > ChainExpression:not(.consequent, .alternate) > ${PARENT_OF_PARENT}`,
  ]),
  'BinaryExpression[right.value="sparkdown"] > MemberExpression[property.name="name"]',
  'BinaryExpression[right.value="sparkdown"] > ChainExpression > MemberExpression[property.name="name"]',
  'BinaryExpression[left.name="name"][right.value="sparkdown"]',
].map((selector) => ({
  selector,
  message:
    "Read the script's statements through packages/sparkdown/src/compiler/syntax/cstTraversal.ts: topLevelNodes for the list, isStatement, isTopLevelNode or statementHolding for membership, nodeAfter, nodeBefore or nodePast for a walk. No other file of the compiler, the language server, the document views, the screenplay export or the editor's language client reads the root of the syntax tree or compares a node's parent with it.",
}));

const withStatementListRules = (configs) =>
  configs.flatMap((config) => {
    const baseRules = config.rules?.["no-restricted-syntax"];
    const patterns = config.files?.map((pattern) => [pattern].flat()) ?? [];
    const readsStatements = ([first]) => STATEMENT_LIST_DIRECTORIES.some((directory) => first.startsWith(directory));
    if (!baseRules || !patterns.length || !patterns.every(readsStatements)) {
      return [config];
    }
    return [
      { ...config, rules: { ...config.rules, "no-restricted-syntax": [...baseRules, ...STATEMENT_LIST_SYNTAX] } },
      {
        files: patterns.map((pattern) => [...pattern, STATEMENT_LIST_FILE]),
        ...(config.ignores ? { ignores: config.ignores } : {}),
        rules: { "no-restricted-syntax": baseRules },
      },
    ];
  });

const withVitestRetryRules = (configs) =>
  configs.flatMap((config) => {
    const baseRules = config.rules?.["no-restricted-syntax"];
    if (!baseRules || !Array.isArray(config.files)) {
      return [config];
    }
    return [
      config,
      ...VITEST_TEST_FILES.map((testPattern) => ({
        files: config.files.map((filePattern) => [filePattern, testPattern]),
        ignores: [
          ...(config.ignores ?? []),
          ...VITEST_RETRY_EXEMPT_TEST_FILES,
          ...VITEST_CONFIG_FILES,
        ],
        rules: {
          "no-restricted-syntax": [...baseRules, ...VITEST_TEST_RETRY_SYNTAX],
        },
      })),
      ...VITEST_CONFIG_FILES.map((configPattern) => ({
        files: config.files.map((filePattern) => [filePattern, configPattern]),
        ...(config.ignores ? { ignores: config.ignores } : {}),
        rules: {
          "no-restricted-syntax": [...baseRules, ...VITEST_CONFIG_RETRY_SYNTAX],
        },
      })),
    ];
  });

export default withStatementListRules(withVitestRetryRules([
  {
    ignores: ["**/dist/**", "**/out/**", "**/.tmp/**", "**/coverage/**"],
  },
  ...yml.configs["flat/base"],
  {
    files: [GRAMMAR_SOURCES.story, GRAMMAR_SOURCES.luau, `${GRAMMAR_SOURCES.topics}/*.yaml`],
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
  ...sizeLimitConfigs(readBaseline()),
  ...diagnosticTableConfigs(SCRIPT_FILES),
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
    files: STATEMENT_READER_DIRECTORIES.map((directory) => `${directory}**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`),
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
    ignores: COMPILER_SIZE_IGNORES,
    rules: {
      ...COMPILER_SIZE_RULES,
    },
  },
  ...compilerDomainConfigs("types", COMPILER_NO_ROUTE_SYNTAX, COMPILER_TYPES_SYNTAX),
  ...compilerDomainConfigs("messages", COMPILER_MESSAGES_ROUTE_SYNTAX, COMPILER_MESSAGES_SYNTAX),
  ...compilerDomainConfigs("builtins", COMPILER_NO_ROUTE_SYNTAX, COMPILER_BUILTINS_SYNTAX),
  ...compilerDomainConfigs("syntax", COMPILER_NO_ROUTE_SYNTAX, COMPILER_SYNTAX_LAYER_SYNTAX),
  ...compilerDomainConfigs("diagnostics", COMPILER_NO_ROUTE_SYNTAX, COMPILER_DIAGNOSTICS_SYNTAX),
  ...compilerDomainConfigs("documents", COMPILER_NO_ROUTE_SYNTAX, DOCUMENTS_SYNTAX),
  {
    files: ["packages/sparkdown/src/compiler/lower/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...LOWER_SYNTAX(COMPILER_ROOT_BARREL_DEEP3_PATTERN, LOWER_CONTEXT_DEEP3_PATTERN),
      ],
    },
  },
  {
    files: ["packages/sparkdown/src/compiler/lower/*/*"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...LOWER_SYNTAX(COMPILER_ROOT_BARREL_DEEP_PATTERN, LOWER_CONTEXT_DEEP_PATTERN),
      ],
    },
  },
  {
    files: ["packages/sparkdown/src/compiler/lower/*"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...LOWER_SYNTAX(COMPILER_ROOT_BARREL_SHALLOW_PATTERN, LOWER_CONTEXT_SHALLOW_PATTERN),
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
  ...compilerDomainConfigs("lint", COMPILER_NO_ROUTE_SYNTAX, LINT_SYNTAX),
  ...compilerDomainConfigs("morph", COMPILER_NO_ROUTE_SYNTAX, MORPH_SYNTAX),
  ...compilerDomainConfigs("typecheck", COMPILER_NO_ROUTE_SYNTAX, TYPECHECK_BRIDGE_SYNTAX),
  {
    files: TYPECHECK_LUAU_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...TYPECHECK_LUAU_SYNTAX,
      ],
    },
  },
  ...compilerDomainConfigs("workspace", COMPILER_NO_ROUTE_SYNTAX, WORKSPACE_SYNTAX),
  ...compilerDomainConfigs("story", COMPILER_NO_ROUTE_SYNTAX, STORY_SYNTAX),
  ...compilerDomainConfigs("materialize", COMPILER_NO_ROUTE_SYNTAX, MATERIALIZE_SYNTAX),
  {
    files: VALIDATOR_FILES,
    ignores: VALIDATOR_BOUNDARY_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_SYNTAX(COMPILER_ROOT_BARREL_DEEP_PATTERN),
      ],
    },
  },
  {
    files: VALIDATOR_SHALLOW_FILES,
    ignores: VALIDATOR_BOUNDARY_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_SYNTAX(COMPILER_ROOT_BARREL_SHALLOW_PATTERN),
      ],
    },
  },
  {
    files: VALIDATOR_DEEP_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_OPAQUE_SYNTAX(COMPILER_ROOT_BARREL_DEEP_PATTERN),
      ],
    },
  },
  {
    files: VALIDATOR_SHALLOW_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...VALIDATOR_OPAQUE_SYNTAX(COMPILER_ROOT_BARREL_SHALLOW_PATTERN),
      ],
    },
  },
  ...compilerDomainConfigs("context", COMPILER_NO_ROUTE_SYNTAX, CONTEXT_BUILDER_SYNTAX),
  ...compilerDomainConfigs("inspector", COMPILER_NO_ROUTE_SYNTAX, INSPECTOR_SYNTAX),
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
      "max-lines": ["error", { max: 250, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: COMPILER_SESSION_TRACKER_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...COMPILER_NO_ROUTE_SYNTAX,
        ...COMPILER_SESSION_TRACKER_SYNTAX,
      ],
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
  {
    files: UI_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
      ],
    },
  },
  {
    files: UI_FOUNDATION_FILES,
    rules: {
      "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 100, skipBlankLines: true, skipComments: true }],
      complexity: ["error", 25],
      "max-params": ["error", 7],
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_FOUNDATION_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
      ],
    },
  },
  {
    files: UI_VM_RUNTIME_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_FOUNDATION_SYNTAX,
      ],
    },
  },
  {
    files: UI_RECORD_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_FOUNDATION_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
        ...UI_RECORD_SYNTAX,
      ],
    },
  },
  {
    files: UI_NAVIGATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_NAVIGATOR_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
      ],
    },
  },
  {
    files: UI_WIRING_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_WIRING_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
      ],
    },
  },
  {
    files: UI_COORDINATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...UI_REVERSE_SYNTAX,
        ...UI_VM_TYPES_ONLY_SYNTAX,
      ],
    },
  },
  {
    files: GAME_CORE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...GAME_VM_SYNTAX,
      ],
    },
  },
  {
    files: GAME_COLLABORATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...GAME_VM_SYNTAX,
        ...GAME_UPWARD_SYNTAX,
      ],
    },
  },
  {
    files: GAME_PURE_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...GAME_VM_SYNTAX,
        ...GAME_UPWARD_SYNTAX,
        ...GAME_PURE_SYNTAX,
      ],
    },
  },
  {
    files: GAME_COORDINATOR_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RADIX_SYNTAX,
        ...ROUTE_BARREL_SYNTAX,
        ...COMPILER_BARREL_SYNTAX,
        ...GAME_VM_SYNTAX,
        ...GAME_REVERSE_SYNTAX,
      ],
    },
  },
]));
