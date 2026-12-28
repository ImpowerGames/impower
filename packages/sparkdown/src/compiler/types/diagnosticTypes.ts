import type { RangeValue } from "@codemirror/state";
import type { AmendMode } from "./definitionTypes";
import type { ErrorType, SourceMetadata } from "./Error";

export const OUTSIDE_VARARG_MESSAGE = "Cannot use '...' outside of a vararg function";

export const LOWERING_CODE = "lowering";
export const VALIDATION_CODE = "validation";
export const SYNTAX_ERROR_CODE = "SyntaxError";
export const STORE_VARARGS_CODE = "store-varargs";
export const DEFINE_VARARGS_CODE = "define-varargs";
export const UNCLOSED_BLOCK_CODE = "unclosed-block";
export const UNEXPECTED_END_CODE = "unexpected-end";
export const UNCLOSED_SCENE_CODE = "unclosed-scene";
export const UNCLOSED_BRANCH_CODE = "unclosed-branch";
export const DUPLICATE_NAME_CODE = "duplicate-name";
export const BUILTIN_TYPE_NAME_CODE = "builtin-type-name";
export const BUILTIN_TYPE_CALL_CODE = "builtin-type-call";

export const UNRESOLVED_VARIABLE_CODE = "unresolved-variable";
export const UNRESOLVED_PATH_CODE = "unresolved-path";
export const ARGUMENT_COUNT_CODE = "argument-count";
export const KEYFRAMES_MIXED_CODE = "keyframes-mixed";
export const UNKNOWN_PROPERTY_CODE = "unknown-property";
export const OUT_OF_RANGE_CODE = "out-of-range";
export const LIST_GAP_CODE = "list-gap";
export const REDUNDANT_DECLARE_CODE = "redundant-declare";
export const REDEFINITION_CODE = "redefinition";
export const OPEN_MARK_IN_TABLE_CODE = "open-mark-in-table";
export const IGNORED_STATEMENT_CODE = "ignored-statement";
export const IGNORED_ANNOTATION_CODE = "ignored-annotation";
export const IGNORED_LIST_FIELD_CODE = "ignored-list-field";
export const KEYWORD_LINE_CODE = "text-after-keyword";

export const TOP_LEVEL_STATEMENT_CODE = "top-level-statement";
export const DECLARATION_PLACEMENT_CODE = "declaration-placement";
export const NO_START_SCENE_CODE = "no-start-scene";
export const START_SCENE_PARAMETERS_CODE = "start-scene-parameters";

export const UNRESOLVED_NAME_CODES: ReadonlySet<string> = new Set([UNRESOLVED_VARIABLE_CODE, UNRESOLVED_PATH_CODE]);

export const PLACEMENT_CODES: ReadonlySet<string> = new Set([TOP_LEVEL_STATEMENT_CODE, DECLARATION_PLACEMENT_CODE]);

export const START_SCENE_CODES: ReadonlySet<string> = new Set([NO_START_SCENE_CODE, START_SCENE_PARAMETERS_CODE]);

export const PROJECT_DECIDED_CODES: ReadonlySet<string> = new Set([
  KEYFRAMES_MIXED_CODE,
  IGNORED_LIST_FIELD_CODE,
]);

export interface UnknownPropertyData {
  unknownProperty: { name: string; suggestion?: string; declareBefore?: string };
  expect: string;
}

export const unknownPropertyOf = (data: unknown): UnknownPropertyData["unknownProperty"] | undefined => {
  const found = (data as Partial<UnknownPropertyData> | null | undefined)?.unknownProperty;
  return typeof found?.name === "string" ? found : undefined;
};

export interface KeywordLineData {
  headerLinesAbove?: number;
  misreads?: "the scene" | "lines outside it";
}

export interface OpenMarkInTableData {
  openMarkInTable: { name: string };
  expect: string;
}

export interface RedundantDeclareData {
  redundantDeclare: { name: string };
  expect: string;
}

export const redundantDeclareOf = (data: unknown): RedundantDeclareData["redundantDeclare"] | undefined => {
  const found = (data as Partial<RedundantDeclareData> | null | undefined)?.redundantDeclare;
  return typeof found?.name === "string" ? found : undefined;
};

export interface RedefinitionData {
  redefinition: { write: AmendMode; before: string };
  expect: string;
}

export const redefinitionOf = (data: unknown): RedefinitionData["redefinition"] | undefined => {
  const found = (data as Partial<RedefinitionData> | null | undefined)?.redefinition;
  return typeof found?.write === "string" && typeof found?.before === "string" ? found : undefined;
};

export function redefinitionEdit(
  { write, before }: RedefinitionData["redefinition"],
  text: string,
  at: number,
): { from: number; to: number; insert: string } | undefined {
  const from = at - before.length;
  return from >= 0 && text.startsWith(before, from) ? { from, to: at, insert: `${write} ` } : undefined;
}

export interface ListedLayoutData {
  listedLayout: { paths: string[][]; before: string; after: string };
  expect: string;
}

export const listedLayoutOf = (data: unknown): ListedLayoutData["listedLayout"] | undefined => {
  const found = (data as Partial<ListedLayoutData> | null | undefined)?.listedLayout;
  return Array.isArray(found?.paths) && typeof found.before === "string" && typeof found.after === "string" ? found : undefined;
};

export interface UnresolvedNameData {
  unresolved: string;
}

export const unresolvedVariable = (name: string): { message: string; detail: { code: string; data: UnresolvedNameData } } => ({
  message: `Cannot find variable named \`${name}\``,
  detail: { code: UNRESOLVED_VARIABLE_CODE, data: { unresolved: name } },
});

export const unresolvedNameOf = (data: unknown): string | undefined => {
  const name = (data as Partial<UnresolvedNameData> | null | undefined)?.unresolved;
  return typeof name === "string" ? name : undefined;
};

export interface ArgumentCountData {
  called: string;
}

export const argumentCount = (called: string): { code: string; data: ArgumentCountData } => ({ code: ARGUMENT_COUNT_CODE, data: { called } });

export const FAST_TIER_ORIGIN = "fast-tier";

const PROJECT_ORIGINS_BEFORE_TYPES = [
  "parse",
  "start-scene",
  "resolve",
  "unreachable-branches",
  "builtin-global-collisions",
  "chunks",
  "files",
  "shared-luau-names",
  "declaration-locations",
  "scene-assets",
  "context",
  "engine-channels",
  "image-things",
  "style-images",
  "morph-channel",
  "references",
  "amend-targets",
  "define-kinds",
  "definition-headers",
  "definition-properties",
  "definition-values",
  "picture-defines",
  "picture-references",
  "picture-vocabulary",
  "picture-cycles",
  "redefinitions",
  "morph-clauses",
  "using-lines",
  "clear-animations",
  "unseen-hides",
  "morphs",
  "write-targets",
  "showing-names",
  "storyTags",
  "style-image-values",
  "typewriter-effects",
  "at-rule-lists",
  "clear-targets",
  "open-paths",
  "slot-cycles",
  "slot-kinds",
  "initial-layouts",
  "variant-layouts",
  "speaker-names",
  "entry-templates",
  "component-uses",
  "asset-collisions",
  "lints",
] as const;

const PROJECT_ORIGINS_FROM_TYPES = [
  "typecheck-mode",
  "definition-ranges",
  "types",
  "synth-fields",
  "unsupported-construct",
  "declaration-warnings",
  "declaration-errors",
  "compile-throw",
] as const;

export type DiagnosticOrigin =
  | typeof FAST_TIER_ORIGIN
  | (typeof PROJECT_ORIGINS_BEFORE_TYPES)[number]
  | (typeof PROJECT_ORIGINS_FROM_TYPES)[number];

export const DIAGNOSTIC_ORIGINS: readonly DiagnosticOrigin[] = [
  FAST_TIER_ORIGIN,
  ...PROJECT_ORIGINS_BEFORE_TYPES,
  ...PROJECT_ORIGINS_FROM_TYPES,
];

export const COVERS_LUAU_SYNTAX: ReadonlySet<DiagnosticOrigin> = new Set(PROJECT_ORIGINS_BEFORE_TYPES);

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Location {
  uri: string;
  range: Range;
}

export enum DiagnosticSeverity {
  Error = 1,
  Warning = 2,
  Information = 3,
  Hint = 4,
}

export enum DiagnosticTag {
  Unnecessary = 1,
  Deprecated = 2,
}

export interface CodeDescription {
  href: string;
}

export interface DiagnosticRelatedInformation {
  location: Location;
  message: string;
}

export interface AssetCollision {
  type: string;
  table: string;
  name: string;
  files: readonly { uri: string; path: string }[];
}

export type MarkupKind = "plaintext" | "markdown";

export interface MarkupContent {
  kind: MarkupKind;
  value: string;
}

export type DiagnosticLevel = "error" | "warning" | "information" | "hint";

export type BlankValue = string | number | readonly string[];

export type BlankValues = Readonly<Record<string, BlankValue>>;

declare const reported: unique symbol;

export interface Reported {
  readonly [reported]: true;
  readonly code: string;
  readonly severity: DiagnosticLevel;
  readonly message: MarkupContent;
  readonly values: BlankValues;
  readonly note?: string;
}

export type UnconvertedText = string | MarkupContent;

export type PlainText = Extract<UnconvertedText, string>;

export type Worded<Unconverted extends object> =
  | ({ report: Reported } & { [Field in keyof Unconverted]?: undefined })
  | ({ report?: undefined } & Unconverted);

export interface SparkDiagnostic {
  range: Range;
  severity?: DiagnosticSeverity;
  code?: number | string;
  codeDescription?: CodeDescription;
  source?: string;
  message: string | MarkupContent;
  tags?: DiagnosticTag[];
  relatedInformation?: DiagnosticRelatedInformation[];
  data?: any;
  origin?: DiagnosticOrigin;
  construct?: string;
}

export interface OutcomeSpan {
  from: number;
  to: number;
}

export interface SuppressionScope<Span = OutcomeSpan> {
  within: Span;
  spans: readonly Span[];
  sameWords?: readonly Span[];
}

export const mapScope = <A, B>({ within, spans, sameWords }: SuppressionScope<A>, place: (span: A) => B): SuppressionScope<B> => ({
  within: place(within),
  spans: spans.map(place),
  ...(sameWords ? { sameWords: sameWords.map(place) } : {}),
});

export interface RelatedPlace {
  location: Location;
  message?: PlainText;
}

export type Outcome =
  | ({
      kind: "diagnostic";
      from: number;
      to: number;
      supersedes?: readonly string[];
      onlySuperseding?: true;
      keepsSupersededSeverity?: true;
      suppressedBy?: readonly string[];
      suppressedAt?: SuppressionScope;
      relatedInformation?: RelatedPlace[];
      tags?: DiagnosticTag[];
      data?: object;
    } & Worded<{ code: string; severity: DiagnosticSeverity; message: UnconvertedText }>)
  | { kind: "suppress"; from: number; to: number; code: string }
  | { kind: "color"; from: number; to: number };

export interface PlacedOutcome {
  uri: string;
  range: Range;
  validator: string;
  outcome: Outcome;
}

export type RuleDiagnostic = {
  rule?: string;
  supersedes?: readonly string[];
  suppressedBy?: readonly string[];
  suppressedAt?: SuppressionScope;
  tags?: DiagnosticTag[];
  data?: object;
  messageLinesAbove?: number;
} & Worded<{ severity: DiagnosticSeverity; message: UnconvertedText }>;

export interface AnnotatedRangeValue<T> extends RangeValue {
  type: T;
}

export type ValidationMark = { rule?: RuleDiagnostic } & Worded<{
  message?: PlainText;
  severity?: "error" | "warning" | "info";
  code?: string;
}>;

export type InkDiagnostic = {
  source: SourceMetadata | null;
  tags?: number[];
  messageLinesInChunk?: true;
} & Worded<{ message: PlainText; code?: string; severity: ErrorType }>;

export interface LoweredBlockLike {
  diagnostics?: InkDiagnostic[];
  onlyDeclares?: boolean;
}

export type LuauSyntaxDiagnostic = {
  start: Position;
  end: Position;
  ofString?: true;
} & Worded<{ message: PlainText }>;

export type PassWorkUnit =
  | "statements"
  | "top-level nodes"
  | "keys"
  | "files"
  | "marks"
  | "flow runs";

export interface PassWork {
  readonly unit: PassWorkUnit;
  evaluated: number;
  reused: number;
  readonly evaluatedIn: Record<string, number>;
}

export type PassWorkReading = Readonly<Record<string, Readonly<PassWork>>>;

export interface PassWorkRecorder {
  pass(name: string, unit: PassWorkUnit): PassWork;
}

export interface DeferredStoryDiagnostic {
  readonly uri: string;
  readonly diagnostic: SparkDiagnostic;
  readonly suppressIfErrorInLines?: {
    readonly startLine: number;
    readonly endLine: number;
    readonly matchMessage?: string;
  };
  readonly suppressIfErrorMeets?: boolean;
}
