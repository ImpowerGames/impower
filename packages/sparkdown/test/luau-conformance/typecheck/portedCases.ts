import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { KEYWORDS } from "../../../src/compiler/typecheck/bridge/luauReadTypes";
import { Location, Position } from "../../../src/compiler/typecheck/luau/Location";
import {
  checkLuau,
  createLuauCheckSession,
  describeDiagnostic,
  FIXTURE_SETUPS,
  NotImplemented,
  OFFICIAL_PATH_STEPS,
  parseDefinitions,
  SOURCE_TYPES,
  type CheckedType,
  type CheckLuauOptions,
  type FixtureSetup,
  type LuauCheckResult,
  type LuauMode,
  type LuauToStringOptions,
  type TypePathStep,
  type TypeSelector,
  type LocationTuple,
  type SourceType,
} from "../typecheckTestHarness";
import {
  checkOfficialLuau,
  loadOfficialDefinitions,
  type OfficialCheckResult,
  type OfficialSelector,
  type OfficialType,
  type OfficialTypeFacts,
} from "../officialCheck";
import { FixtureFailure } from "../officialFixture";

export type Assertion =
  | {
      loaded: boolean;
      parseErrors?: number | string[];
      sourceModule?: { name?: string; humanReadableName?: string };
    }
  | { internalTypes: { atMost: number } }
  | { interfaceTypes: { atMost: number } }
  | { printCalls: number }
  | { errors: number | "some" }
  | {
      error: number | { at: [line: number, column: number] };
      code?: string;
      message?: string | { oneOf: string[] };
      messageContains?: string;
      messageExcludes?: string;
      location?: [number, number, number, number];
      line?: number;
      endLine?: number;
      fields?: Record<string, unknown>;
      fieldOptions?: Record<string, LuauToStringOptions>;
      fieldLocations?: Record<string, { present?: boolean; line?: number }>;
      moduleMatchesCheck?: true;
      mismatch?: { wanted: TypeSelector; given: TypeSelector };
    }
  | { anyError: string }
  | { noError: string }
  | { everyError: { line?: number; messageExcludes?: string } }
  | { decoratedSource: string }
  | {
      scopes: {
        minimum?: number;
        count?: number;
        importedModules?: { scope: number; name: string; module: string }[];
        aliases?: ((
          | { scope: number; scopeAt?: never }
          | { scopeAt: [number, number]; scope?: never }
        ) & { name: string; location: LocationTuple })[];
      };
    }
  | (TypeSelector & {
      equals?: string;
      notEquals?: string;
      options?: LuauToStringOptions;
      kind?: string;
      sameAs?: TypeSelector;
      notSameAs?: TypeSelector;
      printedSameAs?: TypeSelector;
      subtypeOf?: TypeSelector;
      isSubtype?: boolean;
      results?: string[];
      typeParameters?: number;
      properties?: number;
      arguments?: { length?: number; tail?: boolean; tailKind?: string };
      returns?: { length?: number; tail?: boolean; tailKind?: string };
      flattenedArguments?: {
        length?: number;
        tail?: boolean;
        tailKind?: string;
      };
      flattenedReturns?: { length?: number; tail?: boolean; tailKind?: string };
      hasSelf?: boolean;
      polarity?: "Mixed" | "Positive" | "Negative" | "Unknown";
      instantiatedTypeParameters?: number;
      instantiatedTypePackParameters?: number;
      generics?: number;
      genericPacks?: number;
      name?: string;
      definitionLocation?: LocationTuple;
      hasProperty?: string[];
      propertyLocations?: Record<
        string,
        { location?: LocationTuple | null; typeLocation?: LocationTuple | null }
      >;
      absent?: true;
      documentation?: string | null;
      bindingDocumentation?: string | null;
      propertyDocumentation?: Record<string, string | null>;
      definition?: {
        module?: string;
        location?: LocationTuple;
        nameLocation?: LocationTuple;
        varargLocation?: LocationTuple | null;
      };
      tableState?: TableState;
      arena?: "interface";
      levelUnchanged?: true;
      upperBoundContributors?: number;
    });

type TypeAssertion = Extract<Assertion, TypeSelector>;

const TABLE_STATES = ["Sealed", "Unsealed", "Free", "Generic"] as const;
export type TableState = (typeof TABLE_STATES)[number];

export type Unparsed = { defect: number } | { divergence: string };

export interface PortedCheck {
  source: string;
  module?: string;
  mode?: LuauMode;
  fixture?: string;
  definitions?: string[];
  globals?: Record<string, string>;
  moduleSources?: Record<string, string>;
  hiddenTypes?: true;
  setup?: FixtureSetup[];
  sourceTypes?: Record<string, SourceType>;
  retainFullTypeGraphs?: false;
  clearModules?: true;
  ignoreMissingAnnotations?: true;
  unparsed?: Unparsed;
  unparsedModules?: Record<string, Unparsed>;
  malformed?: string;
  doesNotPassNewSolver?: true;
  notApplicable?: string;
  internalError?: string;
  internalErrorCalls?: number;
  load?: undefined;
  expect: Assertion[];
}

export interface PortedLoad {
  load: string;
  fixture?: string;
  source?: undefined;
  expect: Assertion[];
}

export type PortedStep = PortedCheck | PortedLoad;

const isLoad = (step: PortedStep): step is PortedLoad =>
  step.load !== undefined;

const LOAD_KEYS = ["load", "fixture", "expect"];

export type CaseSkip =
  | { newSolver: string }
  | { notApplicable: string }
  | { disabledUpstream: true };

export const NEW_SOLVER_GUARD_REASON =
  "does not pass on Luau's new solver upstream";

export type PortedCase = {
  name: string;
  fixture?: string;
  flags?: Record<string, boolean>;
  shareFixture?: true;
  limits?: Record<string, number>;
  frontendFirst?: true;
  skip?: CaseSkip;
} & (
  | ({ checks?: undefined } & PortedStep)
  | { checks: PortedStep[]; source?: undefined; load?: undefined }
);

export function checksOf(c: PortedCase): PortedStep[] {
  if (c.checks) return c.checks;
  const {
    name: _name,
    fixture: _fixture,
    flags: _flags,
    shareFixture: _shared,
    limits: _limits,
    frontendFirst: _frontendFirst,
    skip: _skip,
    checks: _checks,
    ...check
  } = c;
  return [check];
}

export const CHECKED_AREAS: readonly string[] = [
  "TypeInfer.primitives.test.cpp",
  "TypeInfer.const.test.cpp",
  "TypeInfer.negations.test.cpp",
  "TypeInfer.anyerror.test.cpp",
  "TypeInfer.unknownnever.test.cpp",
  "TypeInfer.singletons.test.cpp",
  "TypeInfer.annotations.test.cpp",
];

export const OFFICIAL_AREAS: readonly string[] = [
  "NonStrictTypeChecker.test.cpp",
  "NonstrictMode.test.cpp",
  "TypeInfer.test.cpp",
  "TypeInfer.annotations.test.cpp",
  "TypeInfer.aliases.test.cpp",
  "TypeInfer.anyerror.test.cpp",
  "TypeInfer.builtins.test.cpp",
  "TypeInfer.cfa.test.cpp",
  "TypeInfer.classes.test.cpp",
  "TypeInfer.const.test.cpp",
  "TypeInfer.definitions.test.cpp",
  "TypeInfer.externTypes.test.cpp",
  "TypeInfer.functions.test.cpp",
  "TypeInfer.generics.test.cpp",
  "TypeInfer.intersectionTypes.test.cpp",
  "TypeInfer.loops.test.cpp",
  "TypeInfer.metatableOOP.test.cpp",
  "TypeInfer.modules.test.cpp",
  "TypeInfer.negations.test.cpp",
  "TypeInfer.operators.test.cpp",
  "TypeInfer.primitives.test.cpp",
  "TypeInfer.provisional.test.cpp",
  "TypeInfer.refinements.test.cpp",
  "TypeInfer.singletons.test.cpp",
  "TypeInfer.tables.test.cpp",
  "TypeInfer.tryUnify.test.cpp",
  "TypeInfer.typeInstantiations.test.cpp",
  "TypeInfer.typePacks.test.cpp",
  "TypeInfer.typestates.test.cpp",
  "TypeInfer.unionTypes.test.cpp",
  "TypeInfer.unknownnever.test.cpp",
];

function areaIsForced(file: string, variable: string | undefined): boolean {
  const forced = variable?.split(",").map((f) => f.trim()) ?? [];
  return forced.includes("all") || forced.includes(file);
}

export function areaIsOfficial(
  file: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    OFFICIAL_AREAS.includes(file) ||
    areaIsForced(file, env["LUAU_OFFICIAL_AREAS"])
  );
}

export function areaIsChecked(
  file: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    CHECKED_AREAS.includes(file) ||
    areaIsOfficial(file, env) ||
    areaIsForced(file, env["LUAU_TYPECHECK_AREAS"])
  );
}

export function checkersOf(
  file: string,
  env: Record<string, string | undefined> = process.env,
): { check: typeof checkLuau; label: string }[] {
  if (!areaIsOfficial(file, env)) return [{ check: checkLuau, label: "" }];
  const official = { check: checkOfficialLuau, label: "" };
  return CHECKED_AREAS.includes(file) ||
    areaIsForced(file, env["LUAU_TYPECHECK_AREAS"])
    ? [official, { check: checkLuau, label: " (TypeScript checker)" }]
    : [official];
}

export interface ManifestCase {
  name: string;
  fixture?: string;
  doesNotPassNewSolver?: true | "partly";
  disabledUpstream?: string;
}

export interface Manifest {
  pin: string;
  errorKinds: string[];
  files: Record<string, ManifestCase[]>;
}

const HERE = dirname(fileURLToPath(import.meta.url));

let manifestCache: Manifest | undefined;
export function loadManifest(): Manifest {
  manifestCache ??= JSON.parse(
    readFileSync(join(HERE, "..", "upstream", "typecheck-cases.json"), "utf8"),
  ) as Manifest;
  return manifestCache;
}

let divergenceCache: string[] | undefined;
export function divergenceHeadings(): string[] {
  divergenceCache ??= readFileSync(
    join(HERE, "../../../docs/runtime/DIVERGENCES.md"),
    "utf8",
  )
    .split(/\r?\n/)
    .filter((line) => line.startsWith("### "))
    .map((line) => line.slice("### ".length).trim());
  return divergenceCache;
}

export const LUAU_TYPE_KINDS: readonly string[] = [
  "BoundType",
  "ErrorType",
  "FreeType",
  "GenericType",
  "PrimitiveType",
  "SingletonType",
  "BlockedType",
  "PendingExpansionType",
  "FunctionType",
  "TableType",
  "MetatableType",
  "ExternType",
  "AnyType",
  "UnionType",
  "IntersectionType",
  "LazyType",
  "UnknownType",
  "NeverType",
  "NegationType",
  "NoRefineType",
  "TypeFunctionInstanceType",
];

type KeysOf<T> = T extends unknown ? keyof T : never;

function keyList<T>(keys: Record<KeysOf<T>, true>): string[] {
  return Object.keys(keys);
}

const ASSERTION_KEYS = {
  loaded: keyList<Extract<Assertion, { loaded: unknown }>>({
    loaded: true,
    parseErrors: true,
    sourceModule: true,
  }),
  internalTypes: keyList<Extract<Assertion, { internalTypes: unknown }>>({
    internalTypes: true,
  }),
  interfaceTypes: keyList<Extract<Assertion, { interfaceTypes: unknown }>>({
    interfaceTypes: true,
  }),
  printCalls: keyList<Extract<Assertion, { printCalls: unknown }>>({
    printCalls: true,
  }),
  errors: keyList<Extract<Assertion, { errors: unknown }>>({ errors: true }),
  error: keyList<Extract<Assertion, { error: unknown }>>({
    error: true,
    code: true,
    message: true,
    messageContains: true,
    messageExcludes: true,
    location: true,
    line: true,
    endLine: true,
    fields: true,
    fieldOptions: true,
    fieldLocations: true,
    moduleMatchesCheck: true,
    mismatch: true,
  }),
  anyError: keyList<Extract<Assertion, { anyError: unknown }>>({
    anyError: true,
  }),
  noError: keyList<Extract<Assertion, { noError: unknown }>>({ noError: true }),
  everyError: keyList<Extract<Assertion, { everyError: unknown }>>({
    everyError: true,
  }),
  decoratedSource: keyList<Extract<Assertion, { decoratedSource: unknown }>>({
    decoratedSource: true,
  }),
  scopes: keyList<Extract<Assertion, { scopes: unknown }>>({ scopes: true }),
  type: keyList<Extract<Assertion, TypeSelector>>({
    type: true,
    global: true,
    globalAlias: true,
    alias: true,
    exportedAlias: true,
    importedAlias: true,
    builtin: true,
    overloadAt: true,
    diagnosticType: true,
    typeAt: true,
    expectedTypeAt: true,
    argumentAnnotationAt: true,
    moduleReturn: true,
    path: true,
    module: true,
    normalized: true,
    equals: true,
    notEquals: true,
    options: true,
    kind: true,
    sameAs: true,
    notSameAs: true,
    printedSameAs: true,
    subtypeOf: true,
    isSubtype: true,
    results: true,
    typeParameters: true,
    properties: true,
    arguments: true,
    returns: true,
    flattenedArguments: true,
    flattenedReturns: true,
    hasSelf: true,
    polarity: true,
    instantiatedTypeParameters: true,
    instantiatedTypePackParameters: true,
    generics: true,
    genericPacks: true,
    name: true,
    definitionLocation: true,
    hasProperty: true,
    propertyLocations: true,
    absent: true,
    documentation: true,
    bindingDocumentation: true,
    propertyDocumentation: true,
    definition: true,
    tableState: true,
    arena: true,
    levelUnchanged: true,
    upperBoundContributors: true,
  }),
};

const PATH_STEPS = keyList<TypePathStep>({
  property: true,
  argument: true,
  result: true,
  indexer: true,
  typeParameter: true,
  generic: true,
  genericPack: true,
  instantiatedTypeParameter: true,
  instantiatedTypePackParameter: true,
  parent: true,
  metatable: true,
  table: true,
});
const FLAG_STEPS: readonly string[] = OFFICIAL_PATH_STEPS;

const TO_STRING_OPTIONS = keyList<LuauToStringOptions>({
  exhaustive: true,
  useLineBreaks: true,
  functionTypeArguments: true,
  hideTableKind: true,
  hideNamedFunctionTypeParameters: true,
  hideFunctionSelfArgument: true,
  hideTableAliasExpansions: true,
  useQuestionMarks: true,
  ignoreSyntheticName: true,
  maxTableLength: true,
  maxTypeLength: true,
});

function assertionShape(a: Assertion): keyof typeof ASSERTION_KEYS {
  if ("loaded" in a) return "loaded";
  if ("internalTypes" in a) return "internalTypes";
  if ("interfaceTypes" in a) return "interfaceTypes";
  if ("printCalls" in a) return "printCalls";
  if ("errors" in a) return "errors";
  if ("error" in a) return "error";
  if ("anyError" in a) return "anyError";
  if ("noError" in a) return "noError";
  if ("everyError" in a) return "everyError";
  if ("decoratedSource" in a) return "decoratedSource";
  if ("scopes" in a) return "scopes";
  return "type";
}

function selectorProblems(s: TypeSelector, where: string): string[] {
  if (!s || typeof s !== "object") return [`${where} must be a type selector`];
  const subjects = SUBJECT_KEYS.filter((k) => k in s);
  const problems: string[] = [];
  if (subjects.length !== 1)
    problems.push(
      `${where} names ${subjects.length} of type, alias, typeAt and moduleReturn; it needs exactly one`,
    );
  if ("moduleReturn" in s && s.moduleReturn !== true)
    problems.push(`${where} moduleReturn must be true`);
  for (const key of [
    "type",
    "global",
    "globalAlias",
    "alias",
    "exportedAlias",
    "module",
  ]) {
    const value = (s as unknown as Record<string, unknown>)[key];
    if (value !== undefined && (typeof value !== "string" || !value))
      problems.push(`${where} ${key} must be a nonempty string`);
  }
  for (const key of [
    "typeAt",
    "expectedTypeAt",
    "overloadAt",
    "argumentAnnotationAt",
  ]) {
    const value = (s as unknown as Record<string, unknown>)[key];
    if (
      value !== undefined &&
      (!Array.isArray(value) || value.length !== 2 || !value.every(nonnegative))
    )
      problems.push(`${where} ${key} must be a nonnegative position`);
  }
  if (
    "importedAlias" in s &&
    (!Array.isArray(s.importedAlias) ||
      s.importedAlias.length !== 2 ||
      !s.importedAlias.every((v) => typeof v === "string" && v.length))
  )
    problems.push(`${where} importedAlias must name an import and alias`);
  if (
    "diagnosticType" in s &&
    (!Array.isArray(s.diagnosticType) ||
      s.diagnosticType.length !== 2 ||
      !nonnegative(s.diagnosticType[0]) ||
      typeof s.diagnosticType[1] !== "string" ||
      !s.diagnosticType[1])
  )
    problems.push(`${where} diagnosticType must name an index and field`);
  if (
    "builtin" in s &&
    ![
      "number",
      "string",
      "boolean",
      "nil",
      "any",
      "unknown",
      "never",
      "function",
      "table",
      "class",
      "error",
    ].includes(s.builtin)
  )
    problems.push(`${where} builtin is unknown`);
  if ("module" in s && LOAD_SUBJECTS.some((subject) => subject in s))
    problems.push(
      `${where} takes no module; ${LOAD_SUBJECTS.join(", ")} belong to the fixture, not to a module`,
    );
  if (s.normalized !== undefined && s.normalized !== true)
    problems.push(`${where} normalized must be true`);
  if (s.path !== undefined && !Array.isArray(s.path))
    return [...problems, `${where} path must be an array`];
  for (const step of s.path ?? []) {
    if (!step || typeof step !== "object") {
      problems.push(`${where} has an invalid path step`);
      continue;
    }
    const keys = Object.keys(step);
    if (keys.length !== 1 || !PATH_STEPS.includes(keys[0]!)) {
      problems.push(
        `${where} has a path step ${JSON.stringify(step)} that is not one of ${PATH_STEPS.join(", ")}`,
      );
    } else {
      const key = keys[0]!,
        value = (step as unknown as Record<string, unknown>)[key];
      if (
        key === "property"
          ? typeof value !== "string"
          : key === "indexer"
            ? !["key", "result"].includes(String(value))
            : FLAG_STEPS.includes(key)
              ? value !== true
              : !nonnegative(value)
      )
        problems.push(`${where} path step ${key} has an invalid value`);
    }
  }
  return problems;
}

const SUBJECT_KEYS = [
  "type",
  "global",
  "globalAlias",
  "alias",
  "typeAt",
  "expectedTypeAt",
  "argumentAnnotationAt",
  "moduleReturn",
  "exportedAlias",
  "importedAlias",
  "builtin",
  "overloadAt",
  "diagnosticType",
];
const SELECTOR_KEYS = [...SUBJECT_KEYS, "path", "module", "normalized"];
const NAMED_SUBJECTS = ["type", "global", "globalAlias", "alias", "exportedAlias"];
const LOAD_SUBJECTS = ["global", "globalAlias", "builtin"];
const UNNORMALIZED_FACTS = [
  "documentation",
  "bindingDocumentation",
  "propertyDocumentation",
  "definition",
  "tableState",
  "arena",
  "levelUnchanged",
  "upperBoundContributors",
];
const NEEDS_CHECK = [
  "arena",
  "upperBoundContributors",
  "mismatch",
  "moduleMatchesCheck",
  "levelUnchanged",
  "subtypeOf",
];
const LOAD_SHAPES = [
  "loaded",
  "errors",
  "error",
  "anyError",
  "noError",
  "everyError",
  "type",
];

function plainSelectorProblems(selector: unknown, where: string): string[] {
  const problems = selectorProblems(selector as TypeSelector, where);
  const extra = object(selector)
    ? Object.keys(selector).filter((key) => !SELECTOR_KEYS.includes(key))
    : [];
  if (extra.length)
    problems.push(`${where} has non-selector keys ${extra.join(", ")}`);
  return problems;
}

function officialFactProblems(t: TypeAssertion, where: string): string[] {
  const problems: string[] = [];
  const path = Array.isArray(t.path) ? t.path : [];
  const last = path[path.length - 1];
  const text = (value: unknown) => typeof value === "string" && !!value;
  if (t.absent !== undefined) {
    const others = Object.keys(t).filter(
      (key) => key !== "absent" && !SELECTOR_KEYS.includes(key),
    );
    if (t.absent !== true) problems.push(`${where} absent must be true`);
    if (others.length || t.normalized)
      problems.push(
        `${where} says the type is absent and also states ${[...others, ...(t.normalized ? ["normalized"] : [])].join(", ")}`,
      );
    if (
      path.length
        ? !(object(last) && ("property" in last || "indexer" in last))
        : !NAMED_SUBJECTS.some((key) => key in t)
    )
      problems.push(
        `${where} absent takes one of ${NAMED_SUBJECTS.join(", ")}, or a path that ends in a property or an indexer`,
      );
  }
  const facts = t.normalized ? UNNORMALIZED_FACTS.filter((key) => key in t) : [];
  if (facts.length)
    problems.push(
      `${where} normalized selects a new type, which does not keep ${facts.join(", ")}`,
    );
  for (const key of ["documentation", "bindingDocumentation"] as const)
    if (t[key] !== undefined && t[key] !== null && !text(t[key]))
      problems.push(`${where} ${key} must be a symbol, or null for none`);
  if (
    t.bindingDocumentation !== undefined &&
    (path.length || !("type" in t || "global" in t))
  )
    problems.push(
      `${where} bindingDocumentation takes a type or global without a path`,
    );
  if (
    t.propertyDocumentation !== undefined &&
    (!object(t.propertyDocumentation) ||
      !Object.keys(t.propertyDocumentation).length ||
      !Object.values(t.propertyDocumentation).every(
        (value) => value === null || text(value),
      ))
  )
    problems.push(
      `${where} propertyDocumentation must map properties to a symbol, or null for none`,
    );
  if (
    t.definition !== undefined &&
    (!object(t.definition) ||
      !Object.keys(t.definition).length ||
      Object.entries(t.definition).some(([key, value]) =>
        key === "module"
          ? !text(value)
          : key === "varargLocation"
            ? value !== null && !tuple(value)
            : !["location", "nameLocation"].includes(key) || !tuple(value),
      ))
  )
    problems.push(
      `${where} definition must give a module, location, nameLocation or varargLocation`,
    );
  if (t.tableState !== undefined && !TABLE_STATES.includes(t.tableState))
    problems.push(
      `${where} tableState must be one of ${TABLE_STATES.join(", ")}`,
    );
  if (t.arena !== undefined && t.arena !== "interface")
    problems.push(`${where} arena must be "interface"`);
  if (
    t.upperBoundContributors !== undefined &&
    (!nonnegative(t.upperBoundContributors) || !t.upperBoundContributors)
  )
    problems.push(`${where} upperBoundContributors must be a positive count`);
  if (
    t.levelUnchanged !== undefined &&
    (t.levelUnchanged !== true || !("global" in t))
  )
    problems.push(
      `${where} levelUnchanged must be true, on a global the fixture has before the check`,
    );
  return problems;
}

function loadProblems(load: PortedLoad, where: string): string[] {
  const problems: string[] = [];
  const unknown = Object.keys(load).filter((key) => !LOAD_KEYS.includes(key));
  if (unknown.length)
    problems.push(
      `${where} loads definitions, which takes no ${unknown.join(", ")}`,
    );
  if (typeof load.load !== "string")
    problems.push(`${where} load must be the definitions' source`);
  if (!load.expect[0] || !("loaded" in load.expect[0]))
    problems.push(
      `${where} loads definitions, so its first assertion must be loaded`,
    );
  load.expect.forEach((a, i) => {
    const at = `${where} assertion ${i}`;
    if (!object(a)) return;
    const shape = assertionShape(a);
    if (!LOAD_SHAPES.includes(shape)) {
      problems.push(`${at} asks a definition load for ${shape}`);
      return;
    }
    if (i > 0 && shape === "loaded")
      problems.push(`${at} states loaded a second time`);
    for (const key of NEEDS_CHECK)
      if (key in a) problems.push(`${at} ${key} needs a check`);
    if (shape !== "type") return;
    for (const selector of [a, ...comparedSelectors(a as TypeAssertion)])
      if (
        object(selector) &&
        !LOAD_SUBJECTS.some((subject) => subject in selector)
      )
        problems.push(
          `${at} selects from a checked module; after a load only ${LOAD_SUBJECTS.join(", ")} can be selected`,
        );
  });
  return problems;
}

function comparedSelectors(t: TypeAssertion): TypeSelector[] {
  return [t.sameAs, t.notSameAs, t.printedSameAs, t.subtypeOf].filter(
    (selector) => selector !== undefined,
  );
}

function sourcesOf(step: PortedStep): string[] {
  if (isLoad(step)) return [step.load];
  return [
    step.source,
    ...[step.definitions ?? []].flat(),
    ...Object.entries(step.globals ?? {}).flat(),
    ...Object.values(step.moduleSources ?? {}),
  ];
}

function absentName(a: TypeAssertion): string | undefined {
  const path = Array.isArray(a.path) ? a.path : [];
  const last: unknown = path[path.length - 1];
  if (path.length)
    return object(last) && last["property"]
      ? String(last["property"])
      : undefined;
  const [, name] =
    Object.entries(a).find(([key]) => NAMED_SUBJECTS.includes(key)) ?? [];
  return name === undefined ? undefined : String(name);
}

function absentNameProblems(steps: PortedStep[], where: string): string[] {
  const text = steps.flatMap(sourcesOf).join("\n");
  const words = new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g));
  const named = (name: string) =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      ? words.has(name) && !KEYWORDS.has(name)
      : text.includes(name);
  return steps
    .flatMap((step) => step.expect)
    .filter((a): a is TypeAssertion => object(a) && "absent" in a)
    .map(absentName)
    .filter((name) => name !== undefined && !named(name))
    .map((name) => `${where} says ${name} is absent, but no source names it`);
}

function unparsedProblems(record: Unparsed, where: string): string[] {
  if (!object(record) || !("defect" in record || "divergence" in record))
    return [`${where} must record a defect or a divergence`];
  if (
    "defect" in record &&
    !(Number.isInteger(record.defect) && record.defect > 0)
  )
    return [`${where} records an unparsed defect that is not an issue number`];
  if (
    "divergence" in record &&
    !divergenceHeadings().includes(record.divergence)
  )
    return [
      `${where} names a divergence "${record.divergence}" that is not a heading in DIVERGENCES.md`,
    ];
  return [];
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
function tuple(value: unknown): boolean {
  return Array.isArray(value) && value.length === 4 && value.every(nonnegative);
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function optionProblems(options: unknown, where: string): string[] {
  if (!object(options)) return [`${where} must be toString options`];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(options))
    if (!TO_STRING_OPTIONS.includes(key))
      problems.push(`${where} has unknown option ${key}`);
    else if (
      key.startsWith("max") ? !nonnegative(value) : typeof value !== "boolean"
    )
      problems.push(`${where} option ${key} has invalid value`);
  return problems;
}

function assertionProblems(
  a: Assertion,
  where: string,
  errorKinds: ReadonlySet<string>,
): string[] {
  if (!a || typeof a !== "object") return [`${where} must be an assertion`];
  const problems: string[] = [];
  const shape = assertionShape(a);
  const unknown = Object.keys(a).filter(
    (key) => !ASSERTION_KEYS[shape].includes(key),
  );
  if (unknown.length)
    problems.push(
      `${where} has keys ${unknown.join(", ")} that a ${shape} assertion does not take`,
    );
  if ("error" in a && a.code !== undefined && !errorKinds.has(a.code))
    problems.push(`${where} names ${a.code}, which is not a Luau error kind`);
  if ("anyError" in a && !errorKinds.has(a.anyError))
    problems.push(
      `${where} names ${a.anyError}, which is not a Luau error kind`,
    );
  if ("noError" in a && !errorKinds.has(a.noError))
    problems.push(
      `${where} names ${a.noError}, which is not a Luau error kind`,
    );
  if ("decoratedSource" in a && typeof a.decoratedSource !== "string")
    problems.push(`${where} decoratedSource must be a string`);
  if (
    "everyError" in a &&
    (!object(a.everyError) ||
      !Object.keys(a.everyError).length ||
      Object.keys(a.everyError).some(
        (k) => !["line", "messageExcludes"].includes(k),
      ) ||
      (a.everyError.line !== undefined && !nonnegative(a.everyError.line)) ||
      (a.everyError.messageExcludes !== undefined &&
        typeof a.everyError.messageExcludes !== "string"))
  ) {
    problems.push(
      `${where} everyError must contain only a nonnegative integer line`,
    );
  }
  if ("loaded" in a) {
    if (typeof a.loaded !== "boolean")
      problems.push(`${where} loaded must be boolean`);
    if (
      a.parseErrors !== undefined &&
      !nonnegative(a.parseErrors) &&
      !(
        Array.isArray(a.parseErrors) &&
        a.parseErrors.every((message) => typeof message === "string")
      )
    )
      problems.push(`${where} parseErrors must be a count or the messages`);
    if (
      a.loaded === true &&
      a.parseErrors !== undefined &&
      (Array.isArray(a.parseErrors) ? a.parseErrors.length : a.parseErrors)
    )
      problems.push(`${where} says definitions with parse errors loaded`);
    if (
      a.sourceModule !== undefined &&
      (!object(a.sourceModule) ||
        !Object.keys(a.sourceModule).length ||
        Object.entries(a.sourceModule).some(
          ([key, value]) =>
            !["name", "humanReadableName"].includes(key) ||
            typeof value !== "string" ||
            !value,
        ))
    )
      problems.push(
        `${where} sourceModule must give a name or humanReadableName`,
      );
  }
  for (const key of ["internalTypes", "interfaceTypes"] as const) {
    const bound: unknown = (a as Record<string, unknown>)[key];
    if (
      shape === key &&
      (!object(bound) ||
        Object.keys(bound).join() !== "atMost" ||
        !nonnegative(bound["atMost"]) ||
        !bound["atMost"])
    )
      problems.push(`${where} ${key} must give a positive atMost`);
  }
  if (
    "printCalls" in a &&
    shape === "printCalls" &&
    (!nonnegative(a.printCalls) || !a.printCalls)
  )
    problems.push(`${where} printCalls must be a positive count`);
  if ("error" in a && a.mismatch !== undefined) {
    if (
      !object(a.mismatch) ||
      Object.keys(a.mismatch).sort().join() !== "given,wanted"
    )
      problems.push(`${where} mismatch must select a wanted and a given type`);
    else
      for (const side of ["wanted", "given"] as const)
        problems.push(
          ...plainSelectorProblems(
            a.mismatch[side],
            `${where} mismatch ${side}`,
          ),
        );
  }
  if (shape === "type") {
    const t = a as TypeAssertion;
    problems.push(...selectorProblems(t, where));
    problems.push(...officialFactProblems(t, where));
    for (const key of [
      "sameAs",
      "notSameAs",
      "printedSameAs",
      "subtypeOf",
    ] as const)
      if (t[key] !== undefined)
        problems.push(...plainSelectorProblems(t[key], `${where} ${key}`));
    if (t.subtypeOf !== undefined && typeof t.isSubtype !== "boolean")
      problems.push(`${where} subtypeOf needs a boolean isSubtype`);
    if (t.isSubtype !== undefined && t.subtypeOf === undefined)
      problems.push(`${where} isSubtype needs a subtypeOf selector`);
    if (
      t.kind !== undefined &&
      ![
        ...LUAU_TYPE_KINDS,
        "TypePack",
        "VariadicTypePack",
        "GenericTypePack",
        "FreeTypePack",
        "BoundTypePack",
        "ErrorTypePack",
      ].includes(t.kind)
    )
      problems.push(`${where} names ${t.kind}, which is not a Luau type class`);
    const badOptions = Object.keys(t.options ?? {}).filter(
      (o) => !TO_STRING_OPTIONS.includes(o),
    );
    if (badOptions.length)
      problems.push(
        `${where} has toString options ${badOptions.join(", ")} that Luau does not have`,
      );
    if (
      t.options &&
      t.equals === undefined &&
      t.notEquals === undefined &&
      t.printedSameAs === undefined
    )
      problems.push(
        `${where} has toString options but nothing printed to compare`,
      );
    if (t.options && object(t.options))
      for (const [key, value] of Object.entries(t.options))
        if (
          TO_STRING_OPTIONS.includes(key) &&
          (key.startsWith("max")
            ? !nonnegative(value)
            : typeof value !== "boolean")
        )
          problems.push(`${where} option ${key} has invalid value`);
    for (const key of [
      "typeParameters",
      "properties",
      "instantiatedTypeParameters",
      "instantiatedTypePackParameters",
      "generics",
      "genericPacks",
    ] as const)
      if (t[key] !== undefined && !nonnegative(t[key]))
        problems.push(`${where} ${key} must be a nonnegative integer`);
    for (const key of ["equals", "notEquals", "name"] as const)
      if (t[key] !== undefined && typeof t[key] !== "string")
        problems.push(`${where} ${key} must be a string`);
    if (t.hasSelf !== undefined && typeof t.hasSelf !== "boolean")
      problems.push(`${where} hasSelf must be boolean`);
    if (
      t.polarity !== undefined &&
      !["Mixed", "Positive", "Negative", "Unknown"].includes(t.polarity)
    )
      problems.push(`${where} polarity is unknown`);
    for (const key of [
      "arguments",
      "returns",
      "flattenedArguments",
      "flattenedReturns",
    ] as const) {
      const value = t[key];
      if (value === undefined) continue;
      if (
        !object(value) ||
        !Object.keys(value).length ||
        Object.keys(value).some(
          (k) => !["length", "tail", "tailKind"].includes(k),
        ) ||
        (value.length !== undefined && !nonnegative(value.length)) ||
        (value.tail !== undefined && typeof value.tail !== "boolean") ||
        (value.tailKind !== undefined &&
          ![
            "TypePack",
            "VariadicTypePack",
            "GenericTypePack",
            "FreeTypePack",
            "ErrorTypePack",
            "BlockedTypePack",
            "BoundTypePack",
          ].includes(value.tailKind))
      )
        problems.push(
          `${where} ${key} must contain a head length or tail presence`,
        );
    }
    if (t.definitionLocation !== undefined && !tuple(t.definitionLocation))
      problems.push(`${where} definitionLocation must be a location`);
    if (
      t.hasProperty !== undefined &&
      (!Array.isArray(t.hasProperty) ||
        !t.hasProperty.every((v) => typeof v === "string" && v.length))
    )
      problems.push(`${where} hasProperty must list names`);
    if (t.propertyLocations !== undefined) {
      if (!object(t.propertyLocations))
        problems.push(`${where} propertyLocations must map names to locations`);
      else
        for (const [name, properties] of Object.entries(t.propertyLocations))
          if (
            !name ||
            !object(properties) ||
            !Object.keys(properties).length ||
            Object.entries(properties).some(
              ([key, value]) =>
                !["location", "typeLocation"].includes(key) ||
                (value !== null && !tuple(value)),
            )
          )
            problems.push(`${where} property ${name} has invalid locations`);
    }
  }
  if ("error" in a) {
    if (
      !nonnegative(a.error) &&
      !(
        object(a.error) &&
        Object.keys(a.error).join() === "at" &&
        Array.isArray(a.error.at) &&
        a.error.at.length === 2 &&
        a.error.at.every(nonnegative)
      )
    )
      problems.push(`${where} error must be an index or a start position`);
    for (const key of ["line", "endLine"] as const)
      if (a[key] !== undefined && !nonnegative(a[key]))
        problems.push(`${where} ${key} must be a nonnegative integer`);
    for (const key of ["messageContains", "messageExcludes"] as const)
      if (a[key] !== undefined && typeof a[key] !== "string")
        problems.push(`${where} ${key} must be a string`);
    if (a.moduleMatchesCheck !== undefined && a.moduleMatchesCheck !== true)
      problems.push(`${where} moduleMatchesCheck must be true`);
    if (a.fieldOptions !== undefined) {
      if (!object(a.fieldOptions))
        problems.push(`${where} fieldOptions must map type fields to options`);
      else
        for (const [field, options] of Object.entries(a.fieldOptions)) {
          problems.push(...optionProblems(options, `${where} field ${field}`));
          if (!a.fields || !(field in a.fields))
            problems.push(
              `${where} fieldOptions ${field} has no field expectation`,
            );
        }
    }
    if (a.fieldLocations !== undefined) {
      if (!object(a.fieldLocations))
        problems.push(`${where} fieldLocations must map fields to facts`);
      else
        for (const [field, facts] of Object.entries(a.fieldLocations))
          if (
            !field ||
            !object(facts) ||
            !Object.keys(facts).length ||
            Object.keys(facts).some((k) => !["present", "line"].includes(k)) ||
            (facts.present !== undefined &&
              typeof facts.present !== "boolean") ||
            (facts.line !== undefined && !nonnegative(facts.line))
          )
            problems.push(`${where} field ${field} has invalid location facts`);
    }
  }
  if ("scopes" in a) {
    if (
      !object(a.scopes) ||
      !Object.keys(a.scopes).length ||
      (a.scopes.minimum !== undefined && !nonnegative(a.scopes.minimum)) ||
      (a.scopes.count !== undefined && !nonnegative(a.scopes.count)) ||
      Object.keys(a.scopes).some(
        (k) => !["minimum", "count", "aliases", "importedModules"].includes(k),
      )
    )
      problems.push(`${where} scopes must have a nonnegative minimum`);
    if (
      a.scopes?.importedModules !== undefined &&
      (!Array.isArray(a.scopes.importedModules) ||
        a.scopes.importedModules.some(
          (f) =>
            !object(f) ||
            Object.keys(f).some(
              (k) => !["scope", "name", "module"].includes(k),
            ) ||
            !nonnegative(f.scope) ||
            typeof f.name !== "string" ||
            !f.name ||
            typeof f.module !== "string" ||
            !f.module,
        ))
    )
      problems.push(`${where} scopes importedModules has invalid binding`);
    if (a.scopes?.aliases !== undefined) {
      if (!Array.isArray(a.scopes.aliases))
        problems.push(`${where} scopes aliases must be an array`);
      else
        for (const fact of a.scopes.aliases)
          if (
            !object(fact) ||
            Object.keys(fact).some(
              (k) => !["scope", "scopeAt", "name", "location"].includes(k),
            ) ||
            typeof fact.name !== "string" ||
            !fact.name ||
            !tuple(fact.location) ||
            Number("scope" in fact) + Number("scopeAt" in fact) !== 1 ||
            (fact.scope !== undefined && !nonnegative(fact.scope)) ||
            (fact.scopeAt !== undefined &&
              (!Array.isArray(fact.scopeAt) ||
                fact.scopeAt.length !== 2 ||
                !fact.scopeAt.every(nonnegative)))
          )
            problems.push(
              `${where} scopes alias has invalid selector or location`,
            );
    }
  }
  return problems;
}

function checkProblems(
  check: PortedCheck,
  where: string,
  errorKinds: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  if (typeof check.source !== "string") problems.push(`${where} has no source`);
  if (
    check.definitions !== undefined &&
    (!Array.isArray(check.definitions) ||
      !check.definitions.every((v) => typeof v === "string"))
  )
    problems.push(`${where} definitions must be source strings`);
  for (const key of ["moduleSources", "globals"] as const) {
    const value = check[key];
    if (
      value !== undefined &&
      (!object(value) ||
        Object.entries(value).some(
          ([name, source]) =>
            !name ||
            typeof source !== "string" ||
            (key === "globals" && !/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)),
        ))
    )
      problems.push(`${where} ${key} must map valid names to source strings`);
  }
  if (
    check.moduleSources &&
    object(check.moduleSources) &&
    Object.entries(check.moduleSources).some(
      ([name]) => name === (check.module ?? "MainModule"),
    )
  )
    problems.push(`${where} moduleSources duplicates its entry module`);
  if (
    check.setup !== undefined &&
    (!Array.isArray(check.setup) ||
      !check.setup.length ||
      check.setup.some((name) => !FIXTURE_SETUPS.includes(name)))
  )
    problems.push(`${where} setup must list ${FIXTURE_SETUPS.join(", ")}`);
  if (
    check.sourceTypes !== undefined &&
    (!object(check.sourceTypes) ||
      Object.entries(check.sourceTypes).some(
        ([name, type]) =>
          !SOURCE_TYPES.includes(type as SourceType) ||
          !(
            name === (check.module ?? "MainModule") ||
            Object.keys(check.moduleSources ?? {}).includes(name)
          ),
      ))
  )
    problems.push(
      `${where} sourceTypes must give the check's modules one of ${SOURCE_TYPES.join(", ")}`,
    );
  if (check.hiddenTypes !== undefined && check.hiddenTypes !== true)
    problems.push(`${where} hiddenTypes must be true`);
  if (
    check.retainFullTypeGraphs !== undefined &&
    check.retainFullTypeGraphs !== false
  )
    problems.push(`${where} retainFullTypeGraphs must be false`);
  if (check.clearModules !== undefined && check.clearModules !== true)
    problems.push(`${where} clearModules must be true`);
  if (check.unparsed) problems.push(...unparsedProblems(check.unparsed, where));
  if (check.unparsedModules !== undefined) {
    const known = object(check.moduleSources)
      ? Object.keys(check.moduleSources)
      : [];
    if (
      !object(check.unparsedModules) ||
      !Object.keys(check.unparsedModules).length ||
      Object.keys(check.unparsedModules).some((name) => !known.includes(name))
    )
      problems.push(
        `${where} unparsedModules must name modules of its moduleSources; the check's own source uses unparsed`,
      );
    else
      for (const [name, record] of Object.entries(check.unparsedModules))
        problems.push(...unparsedProblems(record, `${where} module ${name}`));
  }
  if (check.internalError !== undefined) {
    if (typeof check.internalError !== "string" || !check.internalError)
      problems.push(`${where} internalError must be the message Luau stops with`);
    if (check.expect.length)
      problems.push(
        `${where} expects an internal error, which leaves no result to assert on`,
      );
  }
  if (
    check.internalErrorCalls !== undefined &&
    (check.internalError === undefined ||
      !nonnegative(check.internalErrorCalls) ||
      !check.internalErrorCalls)
  )
    problems.push(
      `${where} internalErrorCalls must be a positive count and needs internalError`,
    );
  if (
    check.retainFullTypeGraphs === false &&
    check.expect.some((a) => object(a) && "internalTypes" in a)
  )
    problems.push(
      `${where} counts internalTypes, which retainFullTypeGraphs false discards`,
    );
  if (
    check.retainFullTypeGraphs === false &&
    check.expect.some((a) => object(a) && "arena" in a)
  )
    problems.push(
      `${where} states an arena, but retainFullTypeGraphs false copies the types of errors into the interface arena`,
    );
  if (check.malformed !== undefined && !check.malformed)
    problems.push(`${where} has an empty malformed reason`);
  if (check.malformed && check.unparsed)
    problems.push(`${where} is recorded as both malformed and unparsed`);
  if (check.module !== undefined && !check.module)
    problems.push(`${where} has an empty module name`);
  if (check.notApplicable !== undefined && !check.notApplicable)
    problems.push(`${where} has an empty not-applicable reason`);
  check.expect.forEach((a, j) => {
    if (object(a) && "loaded" in a)
      problems.push(`${where} assertion ${j} states loaded without a load`);
    problems.push(
      ...assertionProblems(a, `${where} assertion ${j}`, errorKinds),
    );
  });
  return problems;
}

export function portProblems(
  file: string,
  cases: PortedCase[],
  manifest: Manifest,
): string[] {
  const problems: string[] = [];
  const upstream = manifest.files[file];
  if (!upstream) return [`${file} is not in upstream/typecheck-cases.json`];

  const names = cases.map((c) => c.name);
  const expected = upstream.map((c) => c.name);
  const missing = expected.filter((n) => !names.includes(n));
  const extra = names.filter((n) => !expected.includes(n));
  if (missing.length)
    problems.push(`missing upstream cases: ${missing.join(", ")}`);
  if (extra.length)
    problems.push(`cases not in ${file} upstream: ${extra.join(", ")}`);
  if (
    !missing.length &&
    !extra.length &&
    JSON.stringify(names) !== JSON.stringify(expected)
  ) {
    problems.push(
      "the cases are not in upstream order, or a repeated name is ported a different number of times",
    );
  }

  cases.forEach((c, i) => {
    const up = upstream[i];
    if (up && up.name === c.name)
      problems.push(...upstreamProblems(c, up, `case ${c.name}`));
    problems.push(...caseProblems(c, manifest));
  });
  return problems;
}

export function caseProblems(c: PortedCase, manifest: Manifest): string[] {
  const problems: string[] = [];
  const errorKinds = new Set(manifest.errorKinds);
  const where = `case ${c.name}`;
  const steps = checksOf(c);
  const checks = steps.filter((step) => !isLoad(step));
  if (c.shareFixture !== undefined && c.shareFixture !== true)
    problems.push(`${where} shareFixture must be true`);
  if (
    c.frontendFirst !== undefined &&
    (c.frontendFirst !== true || !(c.flags || c.limits))
  )
    problems.push(`${where} frontendFirst must be true and needs flags or limits`);
  if (
    !c.shareFixture &&
    checks.some(
      (ch, k) =>
        ch.module &&
        !ch.expect.length &&
        ch.internalError === undefined &&
        checks[k + 1]?.module,
    )
  )
    problems.push(
      `${where} checks a module apart from the module that follows it; give it in moduleSources, or use shareFixture`,
    );
  if (checks.some((ch) => ch.clearModules) && !c.shareFixture)
    problems.push(`${where} clearModules needs shareFixture`);
  problems.push(...absentNameProblems(steps, where));
  if (steps.length > 1 && steps.some(isLoad) && !c.shareFixture)
    problems.push(
      `${where} loads definitions between other steps, which only see them with shareFixture`,
    );
  if (
    c.flags !== undefined &&
    (!object(c.flags) ||
      Object.entries(c.flags).some(
        ([name, value]) => !name || typeof value !== "boolean",
      ))
  )
    problems.push(`${where} flags must map names to booleans`);
  if (steps.some(isLoad) && c.flags?.["DebugLuauForceOldSolver"])
    problems.push(
      `${where} loads definitions with DebugLuauForceOldSolver, which would run Luau's old solver`,
    );
  if (!steps.length && !c.skip)
    problems.push(`${where} has no checks and no skip`);
  if (c.skip && "newSolver" in c.skip && !c.skip.newSolver)
    problems.push(`${where} has an empty new-solver reason`);
  if (c.skip && "notApplicable" in c.skip && !c.skip.notApplicable)
    problems.push(`${where} has an empty not-applicable reason`);
  for (const [limit, value] of Object.entries(c.limits ?? {})) {
    if (!Number.isInteger(value))
      problems.push(
        `${where} sets the limit ${limit} to ${value}, which is not an integer`,
      );
  }
  steps.forEach((step, k) => {
    const at = steps.length > 1 ? `${where} check ${k}` : where;
    if (!isLoad(step)) {
      problems.push(...checkProblems(step, at, errorKinds));
      return;
    }
    problems.push(...loadProblems(step, at));
    step.expect.forEach((a, j) =>
      problems.push(
        ...assertionProblems(a, `${at} assertion ${j}`, errorKinds),
      ),
    );
  });
  return problems;
}

function upstreamProblems(
  c: PortedCase,
  up: ManifestCase,
  where: string,
): string[] {
  const problems: string[] = [];
  if (up.fixture !== c.fixture) {
    problems.push(
      `${where} has fixture ${c.fixture ?? "(none)"}, upstream ${up.fixture ?? "(none)"}`,
    );
  }
  const guarded = Boolean(
    c.skip &&
      "newSolver" in c.skip &&
      c.skip.newSolver === NEW_SOLVER_GUARD_REASON,
  );
  if ((up.doesNotPassNewSolver === true) !== guarded) {
    problems.push(
      up.doesNotPassNewSolver === true
        ? `${where} is under DOES_NOT_PASS_NEW_SOLVER_GUARD upstream; skip it with { newSolver: NEW_SOLVER_GUARD_REASON }`
        : `${where} is skipped with the new-solver guard's reason, but upstream has no guard over the whole case`,
    );
  }
  const partly = checksOf(c).some(
    (step) => !isLoad(step) && step.doesNotPassNewSolver,
  );
  if ((up.doesNotPassNewSolver === "partly") !== partly) {
    problems.push(
      up.doesNotPassNewSolver === "partly"
        ? `${where} guards some of its checks upstream; mark those checks doesNotPassNewSolver`
        : `${where} marks a check doesNotPassNewSolver, but upstream guards no block within the case`,
    );
  }
  const disabled = Boolean(c.skip && "disabledUpstream" in c.skip);
  if ((up.disabledUpstream !== undefined) !== disabled) {
    problems.push(
      up.disabledUpstream !== undefined
        ? `${where} is disabled upstream (${up.disabledUpstream}); skip it with { disabledUpstream: true }`
        : `${where} is skipped as disabled upstream, but upstream compiles it`,
    );
  }
  return problems;
}

export function runPortedCase(
  file: string,
  c: PortedCase,
  skip: () => void,
  check: typeof checkLuau = checkersOf(file)[0]!.check,
): void {
  const checks = checksOf(c);
  const session = c.shareFixture ? createLuauCheckSession() : undefined;
  const skipped =
    !!c.skip ||
    checks.some((ch) => !isLoad(ch) && (ch.unparsed || ch.unparsedModules)) ||
    !areaIsChecked(file);
  const official = check === checkOfficialLuau;
  const withoutLimits = !!c.limits && !official;
  const runLoad = (step: PortedLoad): void => {
    if (skipped || withoutLimits) return expectDefinitionsRead(step);
    if (!official)
      throw new NotImplemented(
        "a definition load's result; only the official checker can tell this",
      );
    const result = loadOfficialDefinitions(step.load, {
      fixture: step.fixture ?? c.fixture,
      flags: c.flags,
      limits: c.limits,
      ...(c.frontendFirst ? { frontendFirst: true } : {}),
      ...(session ? { session } : {}),
    });
    try {
      runAssertions(result, step);
    } finally {
      if (!session) result.dispose?.();
    }
  };
  const runCheck = (ch: PortedCheck): void => {
    const asserted =
      !skipped &&
      !withoutLimits &&
      !ch.doesNotPassNewSolver &&
      !ch.notApplicable;
    const stops = asserted && ch.internalError !== undefined;
    const before = ch.expect.filter(watchesLevel);
    const options: CheckLuauOptions = {
      mode: ch.mode,
      fixture: ch.fixture ?? c.fixture,
      ...(ch.module === undefined ? {} : { module: ch.module }),
      ...(ch.definitions === undefined ? {} : { definitions: ch.definitions }),
      ...(ch.globals === undefined ? {} : { globals: ch.globals }),
      ...(ch.moduleSources === undefined
        ? {}
        : { moduleSources: ch.moduleSources }),
      ...(ch.hiddenTypes ? { hiddenTypes: ch.hiddenTypes } : {}),
      ...(ch.setup && asserted ? { setup: ch.setup } : {}),
      ...(ch.sourceTypes && asserted ? { sourceTypes: ch.sourceTypes } : {}),
      ...(ch.retainFullTypeGraphs === false
        ? { retainFullTypeGraphs: false }
        : {}),
      ...(ch.clearModules ? { clearModules: ch.clearModules } : {}),
      ...(session ? { session } : {}),
      ...(before.length && asserted
        ? { selectBefore: before.map(selectorOf) }
        : {}),
      ...((official ? !asserted : skipped) ? { parseOnly: true } : {}),
      ...(c.flags && asserted ? { flags: c.flags } : {}),
      ...(c.limits && asserted ? { limits: c.limits } : {}),
      ...(c.frontendFirst && official && asserted
        ? { frontendFirst: true }
        : {}),
    };
    if (stops && !official)
      throw new NotImplemented(
        "an expected internal error; only the official checker can tell this",
      );
    const result = check(
      ch.source,
      stops ? { ...options, parseOnly: true } : options,
    );

    try {
      const setup = result.setupSyntaxDiagnostics ?? [];
      const recorded = Object.entries(ch.unparsedModules ?? {});
      expect(
        setup
          .filter((d) => !recorded.some(([name]) => name === d.module))
          .map(describeDiagnostic),
        "setup source did not parse",
      ).toEqual([]);
      for (const [name, record] of recorded)
        expect(
          setup.filter((d) => d.module === name).length,
          `the module ${name} now parses cleanly, so remove its record ${JSON.stringify(record)}`,
        ).toBeGreaterThan(0);
      if (ch.unparsed) {
        expect(
          result.syntaxDiagnostics.length,
          `the snippet now parses cleanly, so remove its record ${JSON.stringify(ch.unparsed)}`,
        ).toBeGreaterThan(0);
      } else if (ch.malformed) {
        expect(
          result.syntaxDiagnostics.length,
          `Luau rejects the snippet (${ch.malformed}), but Sparkdown reports nothing; remove its malformed record and expect the error from the checker`,
        ).toBeGreaterThan(0);
      } else {
        expect(
          result.syntaxDiagnostics.map(describeDiagnostic),
          "Sparkdown did not read the snippet as Luau",
        ).toEqual([]);
      }
      if (stops)
        expectInternalError(
          () => check(ch.source, options),
          ch.internalError!,
          ch.internalErrorCalls,
        );
      else if (asserted) runAssertions(result, ch);
    } finally {
      if (!session) result.dispose?.();
    }
  };
  try {
    for (const step of checks)
      if (isLoad(step)) runLoad(step);
      else runCheck(step);
  } finally {
    session?.official?.dispose();
  }

  if (skipped) {
    skip();
    return;
  }
  if (withoutLimits) {
    const lowered = Object.entries(c.limits!).map(
      ([limit, value]) => `${limit} to ${value}`,
    );
    throw new NotImplemented(
      `setting ${lowered.join(" and ")}, as upstream's ScopedFastInt does`,
    );
  }
}

function expectDefinitionsRead({ load, expect: [first] }: PortedLoad): void {
  if (!first || !("loaded" in first)) return;
  const messages = parseDefinitions(load).diagnostics.map((d) => d.message);
  const wanted = first.parseErrors ?? 0;
  if (typeof wanted === "number")
    expect(messages, `expected ${wanted} parse errors`).toHaveLength(wanted);
  else expect(messages, "the definitions' parse errors").toEqual(wanted);
}

function expectInternalError(
  run: () => LuauCheckResult,
  message: string,
  calls: number | undefined,
): void {
  let finished: LuauCheckResult;
  try {
    finished = run();
  } catch (error) {
    if (!(error instanceof FixtureFailure) || error.kind !== "internal-error")
      throw error;
    expect(error.message).toBe(`internal-error: ${message}`);
    if (calls !== undefined)
      expect(
        error.handlerCalls,
        "calls of the frontend's internal-error handler",
      ).toBe(calls);
    return;
  }
  const found = finished.diagnostics.map(describeDiagnostic);
  finished.dispose?.();
  throw new Error(
    `Luau finished the check instead of stopping with the internal error ${JSON.stringify(message)}: ${JSON.stringify(found)}`,
  );
}

const watchesLevel = (a: Assertion): a is TypeAssertion =>
  "levelUnchanged" in a;

function officially<K extends keyof OfficialCheckResult>(
  result: LuauCheckResult,
  key: K,
  what: string,
): OfficialCheckResult[K] {
  const answer = (result as Partial<OfficialCheckResult>)[key];
  if (answer === undefined)
    throw new NotImplemented(`${what}; only the official checker can tell this`);
  return answer as OfficialCheckResult[K];
}

function officialFacts(type: CheckedType, what: string): OfficialTypeFacts {
  const facts = (type as Partial<OfficialType>).official;
  if (!facts)
    throw new NotImplemented(`${what}; only the official checker can tell this`);
  if (facts.pack) throw new Error(`a type pack has no ${what}`);
  return facts;
}

function expectAbsent(result: LuauCheckResult, selector: TypeSelector): void {
  const { path = [], ...whole } = selector;
  if (path.length) {
    const holder = result.find({
      ...whole,
      path: path.slice(0, -1),
    } as TypeSelector);
    expect(
      ["TableType", "ExternType"],
      `${JSON.stringify(selector)} is absent only from a table or an extern type`,
    ).toContain(holder.kind);
  }
  const find = officially(result, "findOptional", "an absent type");
  const wanted: OfficialSelector[] = [selector];
  const last = path[path.length - 1];
  if (last && "property" in last)
    wanted.push({
      ...whole,
      path: [...path.slice(0, -1), { writeProperty: last.property }],
    });
  for (const each of wanted)
    expect(
      find(each)?.print(),
      `expected no type for ${JSON.stringify(each)}`,
    ).toBeUndefined();
}

function runTypeFacts(
  a: TypeAssertion,
  type: CheckedType,
  before: CheckedType | undefined,
  moduleName: string | undefined,
): void {
  if (a.documentation !== undefined)
    expect(
      officialFacts(type, "documentation").documentation ?? null,
      "the type's documentation symbol",
    ).toBe(a.documentation);
  if (a.bindingDocumentation !== undefined)
    expect(
      officialFacts(type, "bindingDocumentation").bindingDocumentation ?? null,
      "the binding's documentation symbol",
    ).toBe(a.bindingDocumentation);
  for (const [name, symbol] of Object.entries(a.propertyDocumentation ?? {})) {
    const facts = officialFacts(type, "propertyDocumentation");
    expect(type.propertyNames).toContain(name);
    const symbols = new Map(Object.entries(facts.propertyDocumentation ?? {}));
    expect(
      symbols.get(name) ?? null,
      `the documentation symbol of property ${name}`,
    ).toBe(symbol);
  }
  if (a.definition) {
    const facts = officialFacts(type, "definition");
    const found = facts.definition
      ? { varargLocation: null, ...facts.definition }
      : { module: facts.definitionModule };
    expect(found, "where the type is defined").toMatchObject(a.definition);
  }
  if (a.tableState !== undefined)
    expect(
      officialFacts(type, "tableState").tableState,
      "the table's state",
    ).toBe(a.tableState);
  if (a.arena !== undefined)
    expect(
      officialFacts(type, "arena").arena,
      "the arena that holds the type",
    ).toBe(`${a.arena} ${a.module ?? moduleName}`);
  if (a.levelUnchanged) {
    const level = before && officialFacts(before, "levelUnchanged").level;
    if (!level)
      throw new Error(`no level before the check for ${JSON.stringify(a)}`);
    expect(
      (before as OfficialType).refresh().official.level,
      "the level the same type had before the check",
    ).toEqual(level);
  }
}

const ERROR_SHAPES = ["errors", "error", "anyError", "noError", "everyError"];

export function runAssertions(
  result: LuauCheckResult,
  check: Pick<PortedCheck, "ignoreMissingAnnotations"> & PortedStep,
): void {
  const { load } = result;
  if (!result.checked && !load) {
    throw new NotImplemented(
      `the assertions on ${JSON.stringify((check.source ?? "").trim().split("\n")[0])}`,
    );
  }
  const watched = check.expect.filter(watchesLevel);
  const all = check.ignoreMissingAnnotations
    ? result.diagnostics.filter((d) => d.code !== "TypeAnnotationRequired")
    : result.diagnostics;
  const listed = all.map(describeDiagnostic);
  const listedSelector = (selector: TypeSelector): TypeSelector => {
    const wanted = selectorOf(selector);
    if (!("diagnosticType" in wanted) || wanted.module !== undefined)
      return wanted;
    const [index, field] = wanted.diagnosticType;
    const diagnostic = all[index];
    if (!diagnostic)
      throw new Error(`no error at index ${index}: ${JSON.stringify(listed)}`);
    return {
      ...wanted,
      diagnosticType: [result.diagnostics.indexOf(diagnostic), field],
    };
  };
  const find = (selector: TypeSelector) =>
    result.find(listedSelector(selector));
  for (const a of check.expect) {
    if (load && !load.checked && ERROR_SHAPES.includes(assertionShape(a)))
      throw new Error(
        `the definitions did not parse, so Luau never checked them: ${JSON.stringify(load.parseErrors.map((e) => e.message))}`,
      );
    if ("loaded" in a) {
      if (!load) throw new Error("loaded describes a definition load");
      const messages = load.parseErrors.map((e) => e.message);
      expect(
        load.success,
        `definitions loaded; parse errors ${JSON.stringify(messages)}, check errors ${JSON.stringify(listed)}`,
      ).toBe(a.loaded);
      const wanted = a.parseErrors ?? 0;
      if (typeof wanted === "number")
        expect(messages, "the definitions' parse errors").toHaveLength(wanted);
      else expect(messages, "the definitions' parse errors").toEqual(wanted);
      if (a.sourceModule)
        expect({
          name: load.sourceModuleName,
          humanReadableName: load.sourceHumanReadableName,
        }).toMatchObject(a.sourceModule);
    } else if ("internalTypes" in a) {
      const count = officially(result, "moduleFacts", "internalTypes")()
        .internalTypes;
      expect(count, "the module kept no types").toBeGreaterThan(0);
      expect(count, "types in the module's arena").toBeLessThanOrEqual(
        a.internalTypes.atMost,
      );
    } else if ("interfaceTypes" in a) {
      const count = officially(result, "moduleFacts", "interfaceTypes")()
        .interfaceTypes;
      expect(count, "the module kept no interface types").toBeGreaterThan(0);
      expect(count, "types in the module's interface arena").toBeLessThanOrEqual(
        a.interfaceTypes.atMost,
      );
    } else if ("printCalls" in a) {
      expect(
        officially(result, "printCalls", "printCalls")(),
        "calls of Luau's print hook during the check",
      ).toBe(a.printCalls);
    } else if ("errors" in a) {
      if (a.errors === "some")
        expect(all.length, "expected errors").toBeGreaterThan(0);
      else expect(listed, `expected ${a.errors} errors`).toHaveLength(a.errors);
    } else if ("error" in a) {
      const { error } = a;
      const d =
        typeof error === "number"
          ? all[error]
          : all.find(
              (e) => e.line === error.at[0] && e.column === error.at[1],
            );
      expect(
        d,
        `expected an error at ${typeof error === "number" ? `index ${error}` : error.at.join(":")}: ${JSON.stringify(listed)}`,
      ).toBeDefined();
      if (!d) continue;
      if (a.code !== undefined) expect(d.code).toBe(a.code);
      if (typeof a.message === "string") expect(d.message).toBe(a.message);
      else if (a.message) expect(a.message.oneOf).toContain(d.message);
      if (a.location)
        expect([d.line, d.column, d.endLine, d.endColumn]).toEqual(a.location);
      if (a.line !== undefined) expect(d.line).toBe(a.line);
      if (a.endLine !== undefined) expect(d.endLine).toBe(a.endLine);
      if (a.messageContains !== undefined)
        expect(d.message).toContain(a.messageContains);
      if (a.messageExcludes !== undefined)
        expect(d.message).not.toContain(a.messageExcludes);
      if (a.moduleMatchesCheck) expect(d.module).toBe(result.moduleName);
      if (a.mismatch)
        expect(
          officially(result, "mismatchEquals", "mismatch")(
            result.diagnostics.indexOf(d),
            find(a.mismatch.wanted),
            find(a.mismatch.given),
          ),
          `${describeDiagnostic(d)} is the mismatch ${JSON.stringify(a.mismatch)}`,
        ).toBe(true);
      if (a.fields)
        expect(
          a.fieldOptions ? d.fields?.(a.fieldOptions) : (d.data ?? {}),
        ).toMatchObject(a.fields);
      for (const [field, facts] of Object.entries(a.fieldLocations ?? {})) {
        const value = d.data?.[field] as
          | { begin?: { line: number } }
          | undefined;
        if (facts.present !== undefined)
          expect(value !== undefined).toBe(facts.present);
        if (facts.line !== undefined)
          expect(value?.begin?.line).toBe(facts.line);
      }
    } else if ("anyError" in a) {
      expect(all.map((d) => d.code)).toContain(a.anyError);
    } else if ("noError" in a) {
      expect(all.map((d) => d.code)).not.toContain(a.noError);
    } else if ("everyError" in a) {
      for (const d of all) {
        if (a.everyError.line !== undefined)
          expect(d.line, describeDiagnostic(d)).toBe(a.everyError.line);
        if (a.everyError.messageExcludes !== undefined)
          expect(d.message).not.toContain(a.everyError.messageExcludes);
      }
    } else if ("decoratedSource" in a) {
      expect(result.decoratedSource()).toBe(a.decoratedSource);
    } else if ("scopes" in a) {
      if (a.scopes.minimum !== undefined)
        expect(result.scopes?.length).toBeGreaterThanOrEqual(a.scopes.minimum);
      if (a.scopes.count !== undefined)
        expect(result.scopes?.length).toBe(a.scopes.count);
      for (const f of a.scopes.importedModules ?? [])
        expect(result.scopes?.[f.scope]?.imports[f.name]).toBe(f.module);
      for (const fact of a.scopes.aliases ?? []) {
        const scope =
          fact.scope !== undefined
            ? result.scopes?.[fact.scope]
            : scopeAtPosition(result, fact.scopeAt!);
        expect(scope?.aliases[fact.name]).toEqual(fact.location);
      }
    } else if (a.absent) {
      expectAbsent(result, listedSelector(a));
    } else {
      const t = find(a);
      runTypeFacts(
        a,
        t,
        result.selectedBefore?.[watched.indexOf(a)],
        result.moduleName,
      );
      if (a.upperBoundContributors !== undefined)
        expect(
          officially(
            result,
            "upperBoundContributors",
            "upperBoundContributors",
          )(t, a.module),
          "the contributors to the type's upper bound",
        ).toBe(a.upperBoundContributors);
      if (a.equals !== undefined) expect(t.print(a.options)).toBe(a.equals);
      if (a.notEquals !== undefined)
        expect(t.print(a.options)).not.toBe(a.notEquals);
      if (a.kind !== undefined) expect(t.kind).toBe(a.kind);
      if (a.sameAs)
        expect(
          t.is(find(a.sameAs)),
          `same type as ${JSON.stringify(a.sameAs)}`,
        ).toBe(true);
      if (a.notSameAs)
        expect(t.is(find(a.notSameAs))).toBe(false);
      if (a.printedSameAs)
        expect(t.print(a.options)).toBe(
          find(a.printedSameAs).print(a.options),
        );
      if (a.subtypeOf)
        expect(
          t.subtypeOf(find(a.subtypeOf)),
          `subtype of ${JSON.stringify(a.subtypeOf)}`,
        ).toBe(a.isSubtype);
      if (a.results)
        expect(t.results?.map((r) => r.print())).toEqual(a.results);
      if (a.typeParameters !== undefined)
        expect(t.typeParameterCount).toBe(a.typeParameters);
      if (a.properties !== undefined)
        expect(t.propertyCount).toBe(a.properties);
      if (a.arguments) expect(t.arguments).toMatchObject(a.arguments);
      if (a.returns) expect(t.returns).toMatchObject(a.returns);
      if (a.flattenedArguments)
        expect(t.flattenedArguments).toMatchObject(a.flattenedArguments);
      if (a.flattenedReturns)
        expect(t.flattenedReturns).toMatchObject(a.flattenedReturns);
      if (a.hasSelf !== undefined) expect(t.hasSelf).toBe(a.hasSelf);
      if (a.polarity !== undefined) expect(t.polarity).toBe(a.polarity);
      if (a.instantiatedTypeParameters !== undefined)
        expect(t.instantiatedTypeParameterCount).toBe(
          a.instantiatedTypeParameters,
        );
      if (a.instantiatedTypePackParameters !== undefined)
        expect(t.instantiatedTypePackParameterCount).toBe(
          a.instantiatedTypePackParameters,
        );
      if (a.generics !== undefined) expect(t.genericCount).toBe(a.generics);
      if (a.genericPacks !== undefined)
        expect(t.genericPackCount).toBe(a.genericPacks);
      if (a.name !== undefined) expect(t.name).toBe(a.name);
      if (a.definitionLocation !== undefined)
        expect(t.definitionLocation).toEqual(a.definitionLocation);
      for (const name of a.hasProperty ?? [])
        expect(t.propertyNames).toContain(name);
      if (a.propertyLocations)
        expect(t.propertyLocations).toMatchObject(a.propertyLocations);
    }
  }
}

function selectorOf(s: TypeSelector): TypeSelector {
  return Object.fromEntries(
    Object.entries(s).filter(([key]) => SELECTOR_KEYS.includes(key)),
  ) as TypeSelector;
}

export const COVERAGE_TEST = "the port covers every upstream case";

const OFFICIAL_FACTS: readonly string[] = [
  ...UNNORMALIZED_FACTS,
  "absent",
  "mismatch",
  "internalTypes",
  "interfaceTypes",
  "printCalls",
];

const selectsOfficially = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  const { builtin, path } = value as { builtin?: unknown; path?: unknown };
  return (
    builtin === "class" ||
    "argumentAnnotationAt" in value ||
    (Array.isArray(path) &&
      path.some((step) => OFFICIAL_PATH_STEPS.some((name) => name in step))) ||
    Object.values(value).some(selectsOfficially)
  );
};

export const needsOfficial = (c: PortedCase): boolean =>
  c.flags?.["DebugLuauMagicTypes"] === true ||
  checksOf(c).some(
    (step) =>
      isLoad(step) ||
      step.internalError !== undefined ||
      step.expect.some(
        (a) => OFFICIAL_FACTS.some((fact) => fact in a) || selectsOfficially(a),
      ),
  );

function scopeAtPosition(result: LuauCheckResult, at: [number, number]) {
  let selected = result.scopes?.[0];
  const position = new Position(...at);
  const location = (tuple: LocationTuple) =>
    new Location(
      new Position(tuple[0], tuple[1]),
      new Position(tuple[2], tuple[3]),
    );
  for (const scope of result.scopes ?? []) {
    const candidate = location(scope.location);
    if (
      candidate.contains(position) &&
      (!selected || location(selected.location).encloses(candidate))
    )
      selected = scope;
  }
  return selected;
}

export function portUpstreamFile(file: string, cases: PortedCase[]): void {
  describe(file, () => {
    const checkers = checkersOf(file);
    for (const c of cases)
      for (const { check, label } of needsOfficial(c)
        ? checkers.slice(0, 1)
        : checkers)
        test(`${c.name}${label}`, (ctx) =>
          runPortedCase(file, c, () => ctx.skip(), check),
        );
    test(COVERAGE_TEST, () => {
      const testPath = expect.getState().testPath ?? "";
      expect(
        basename(testPath),
        "a port is named after its upstream file",
      ).toBe(file.replace(/\.cpp$/, ".ts"));
      expect(portProblems(file, cases, loadManifest())).toEqual([]);
    });
  });
}
