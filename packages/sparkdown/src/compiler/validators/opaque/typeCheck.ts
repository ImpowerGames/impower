import { Tree } from "@lezer/common";
import { INK_BUILTIN_NAMES, STDLIB_SIGNATURES } from "../../../program/stdlib/StdLibSignatures";
import { rangeContains, rangesMeet, rangesStartTogether } from "../../diagnostics/compilerDiagnostics";
import { isOnKeywordLine, keywordLinesIn, type KeywordLines } from "../../diagnostics/keywordLineDiagnostics";
import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import type { Reported } from "../../diagnostics/defineDiagnostics.ts";
import { UNRESOLVED_NAME_CODES, UNRESOLVED_PATH_CODES } from "../../diagnostics/unresolvedNames";
import { publishedDataField, publishedReport, wordingOfReport } from "../../diagnostics/wordedDiagnostics";
import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import { namesThroughGlobals } from "../../lint/builtinTypeCalls";
import { isSceneOf, readDefinitionReads } from "../../lint/definitionReads";
import type { LuauNameFacts } from "../../lint/luauNames";
import { scriptLints } from "../../lint/scriptLints";
import { defineReader } from "../../lower/define/defineReader";
import { unreadDefineLines } from "../../lower/define/unreadDefineLines";
import { isLuauName } from "../../syntax/ruleNames";
import type { AnalysisDocumentInput, AnalyzedDocument } from "../../typecheck/bridge/SparkdownAnalysis";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import type { DefinitionShapes } from "../../typecheck/bridge/definitionShapes";
import type { DefinitionReads, LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { type TypecheckDiagnostic, UNEXPECTED_ITEM_CODE, UNKNOWN_NAME_CODE } from "../../typecheck/bridge/unitDiagnostics";
import {
  configTypecheckSettings,
  frontMatterTypecheckSetting,
} from "../../typecheck/bridge/typecheckSettings";
import {
  ARGUMENT_COUNT_CODE,
  type ArgumentCountData,
  type DiagnosticOrigin,
  DiagnosticSeverity,
  unresolvedNameOf,
  type Range,
  type SparkDiagnostic,
} from "../../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import type { SparkdownCompilerDefinitions } from "../../types/configTypes";
import type { SparkProgram } from "../../types/programTypes";
import { TYPECHECK_MODE_NAMES, type TypecheckModeName } from "../../types/typecheckModes";
import type { LiveInputs } from "../programView";
import { UNRESOLVED_REFERENCE_CODES } from "../referenceValidator";
import { unknownModeReport } from "../script/frontMatterTypecheckMode";
import modeDiagnostics from "../script/frontMatterTypecheckMode.diagnostics.ts";
import { annotationsIn, type BuiltinTypes, declaredValuesIn, storeValues, writtenTypes } from "./definitionAnnotationTypes";
import { type DefinitionCall, readDefinitionCalls, reworded } from "./definitionCalls";
import { writtenSignatures } from "./definitionSignatures";
import { type KindValue, readDefinitionValues } from "./definitionValueTypes";
import { initsWrittenIn, readGivenProperties } from "./givenProperties";
import { readHeldFields } from "./heldFields";
import { censusNames, namesAsTypes } from "./namesAsTypes";
import { readStoreFields, type StoreFields } from "./storeFields";
import { isFilePropertyOfKind, programDefinitions, undeclaredName, undeclaredProperty, type ProgramDefinitions, type PropertyUse } from "./undeclaredProperties";

export interface TypeCheckHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "luauCacheFor">;
  passWork: PassWorkCounter;
  censusEntries: readonly string[] | undefined;
  globalFunctionsOf(uri: string): readonly string[];
  preludeUri: string;
  builtinTypes(): BuiltinTypes | undefined;
  definitions: object | undefined;
  inputs: Omit<LiveInputs, "definitions"> | undefined;
  profilerId: string | undefined;
}

export interface UnresolvedRead {
  name: string;
  range: Range;
  isPath: boolean;
}

export interface CountedCall {
  called: string;
  range: Range;
}

export interface TypeCheckRequest {
  program: string;
  documents: AnalysisDocumentInput[];
  globalNames: string[];
  definitionNames: string[];
  nameAsType(name: string): Reported | undefined;
  definitions: ProgramDefinitions;
  stores: StoreFields;
  shapes: DefinitionShapes;
  unresolved: ReadonlyMap<string, readonly UnresolvedRead[]>;
  counted: ReadonlyMap<string, readonly CountedCall[]>;
  definitionCalls: ReadonlyMap<string, readonly DefinitionCall[]>;
  kindValues: ReadonlyMap<string, readonly KindValue[]>;
  given: ReadonlyMap<string, readonly SparkDiagnostic[]>;
  assignedGlobals: ReadonlySet<string> | "any";
  keywordLines: ReadonlyMap<string, KeywordLines>;
}

type TypeCheckReporter = (
  scriptUri: string,
  range: Range,
  reported: Reported,
  origin?: DiagnosticOrigin,
) => void;

const COUNT_CODES: ReadonlySet<string> = new Set(["CountMismatch", "CheckedFunctionIncorrectArgs"]);

const LIBRARY_NAMES: ReadonlySet<string> = new Set([...[...STDLIB_SIGNATURES.keys()].map((key) => key.split(".")[0]!), ...INK_BUILTIN_NAMES]);

const knownMode = (name: unknown): TypecheckModeName | undefined =>
  TYPECHECK_MODE_NAMES.find((mode) => mode === name);

function namesIn(host: TypeCheckHost, scripts: readonly string[]): LuauNameFacts[] {
  return scripts.flatMap((uri) => {
    const doc = host.documents.get(uri);
    const tree = host.documents.tree(uri);
    if (!doc || !tree) return [];
    return scriptLints(uri, doc, tree, defineReader, undefined, host.documents.luauCacheFor(uri)).names;
  });
}

export function typecheckGlobalNames(
  host: Pick<TypeCheckHost, "censusEntries" | "globalFunctionsOf">,
  program: SparkProgram,
): Pick<TypeCheckRequest, "globalNames" | "definitionNames" | "nameAsType"> {
  const names: string[] = [];
  const definitions: string[] = [];
  const census = censusNames(host.censusEntries);
  const functions = new Set(Object.keys(program.scripts).flatMap((uri) => host.globalFunctionsOf(uri)));
  for (const { declares, name } of census) {
    if (declares !== "t") names.push(name);
    if (declares === "t" || declares === "k") definitions.push(name);
  }
  for (const [type, structs] of Object.entries(program.context ?? {})) {
    names.push(type);
    definitions.push(type);
    if (structs && typeof structs === "object") definitions.push(...Object.keys(structs));
  }
  names.push(
    ...functions,
    ...Object.keys(program.sceneLocations ?? {}),
    ...Object.keys(program.knotLocations ?? {}),
    ...[program.branchLocations, program.labelLocations].flatMap((locations) => Object.keys(locations ?? {}).map((path) => path.slice(path.lastIndexOf(".") + 1))),
    ...LIBRARY_NAMES,
  );
  return { globalNames: names.filter(isLuauName), definitionNames: definitions.filter(isLuauName), nameAsType: namesAsTypes(program, functions, census) };
}

function resolveProjectMode(
  host: TypeCheckHost,
  program: SparkProgram,
  userScripts: readonly string[],
  push: TypeCheckReporter,
): TypecheckModeName {
  const configured = (program.context?.["config"] as any)?.["typecheck"]?.["mode"];
  if (configured === undefined) {
    return "nonstrict";
  }
  const mode = knownMode(configured);
  if (mode !== undefined) {
    return mode;
  }
  const unknown = unknownModeReport(String(configured));
  const scripts = userScripts.flatMap((uri) => {
    const doc = host.documents.get(uri);
    const tree = host.documents.tree(uri);
    return doc && tree
      ? [{ uri, doc, tree, read: (from: number, to: number) => doc.read(from, to) }]
      : [];
  });
  const settings = configTypecheckSettings(scripts);
  for (const { script, setting } of settings) {
    push(
      script.uri,
      script.doc.range(setting.from, setting.to),
      unknown,
    );
  }
  if (settings.length === 0) {
    push(
      program.uri,
      { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      unknown,
    );
  }
  return "nonstrict";
}

function unresolvedReads(
  program: SparkProgram,
  scriptUri: string,
): UnresolvedRead[] {
  const unresolved: UnresolvedRead[] = [];
  for (const d of program.diagnostics?.[scriptUri] ?? []) {
    if (typeof d.code !== "string") continue;
    if (UNRESOLVED_REFERENCE_CODES.has(d.code)) unresolved.push({ name: "", range: d.range, isPath: true });
    const path = UNRESOLVED_NAME_CODES.has(d.code) ? unresolvedNameOf(d.data) : undefined;
    if (path) unresolved.push({ name: path.split(".")[0]!, range: d.range, isPath: UNRESOLVED_PATH_CODES.includes(d.code) });
  }
  return unresolved;
}

const countedCalls = (program: SparkProgram, scriptUri: string): CountedCall[] =>
  (program.diagnostics?.[scriptUri] ?? []).flatMap(({ code, data, range }) =>
    code === ARGUMENT_COUNT_CODE ? [{ called: (data as ArgumentCountData).called, range }] : [],
  );

const sameRange = (one: Range, other: Range): boolean => rangeContains(one, other.start) && rangeContains(one, other.end) && rangeContains(other, one.start) && rangeContains(other, one.end);

const isCallOf = (written: string, called: string): boolean => written === called || written.startsWith(`${called}(`);

const builtinDocument = (uri: string, { declares }: BuiltinTypes): AnalysisDocumentInput => ({ uri, version: 0, text: "", tree: Tree.empty, mode: "strict", declares });

type ReadDocument = AnalysisDocumentInput & { definitionReads: DefinitionReads };

function documentInput(
  host: TypeCheckHost,
  scriptUri: string,
  projectMode: TypecheckModeName,
  shapes: DefinitionShapes,
  isScene: (name: string) => boolean,
  valueUnits: (input: ReadDocument) => readonly LuauUnit[],
): AnalysisDocumentInput | undefined {
  const doc = host.documents.get(scriptUri);
  const tree = host.documents.tree(scriptUri);
  if (!doc || !tree) return undefined;
  host.passWork.walked("validateTypes", scriptUri, tree);
  const setting = frontMatterTypecheckSetting(tree, (from, to) =>
    doc.read(from, to),
  );
  const text = doc.read(0, doc.length);
  const mode = knownMode(setting?.value) ?? projectMode;
  const cache = host.documents.luauCacheFor(scriptUri);
  const reads = mode === "nocheck" ? undefined : readDefinitionReads(tree, text, scriptUri, shapes.isType, isScene, unreadDefineLines, cache);
  const document = { uri: scriptUri, version: doc.version, text, tree, mode, cache };
  return reads ? { ...document, definitionReads: { ...reads, units: [...reads.units, ...valueUnits({ ...document, definitionReads: reads })] } } : document;
}

const TABLE_FIT_CODES: ReadonlySet<string> = new Set(["TypeMismatch", "MissingProperties", UNEXPECTED_ITEM_CODE]);

const isItemOf = ({ range }: UnresolvedRead, diagnostic: TypecheckDiagnostic): boolean =>
  diagnostic.definitionValue === true && diagnostic.report.code === UNEXPECTED_ITEM_CODE && rangesMeet(range, { start: diagnostic.start, end: diagnostic.end });

function isAboutMark({ range, isFunction }: KindValue, diagnostic: TypecheckDiagnostic): boolean {
  const { start, end, undeclared, unknownGlobal } = diagnostic;
  if (isFunction) return !undeclared && unknownGlobal === undefined && rangeContains(range, start) && rangeContains(range, end);
  return TABLE_FIT_CODES.has(diagnostic.report.code) && rangeContains(range, start) && rangeContains({ start, end }, range.end) && rangeContains({ start, end }, range.start);
}

function isReportOf({ name, range, isPath }: UnresolvedRead, diagnostic: TypecheckDiagnostic): boolean {
  const { unknownGlobal, start, end } = diagnostic;
  if (isPath && rangeContains(range, start) && rangeContains(range, end)) return true;
  if (unknownGlobal !== undefined) return name === unknownGlobal && rangeContains(range, start);
  return diagnostic.report.code === "UnknownProperty" && rangesStartTogether(range, { start, end }) && rangeContains(range, end);
}

function typeDiagnosticsOf(
  request: TypeCheckRequest,
  uri: string,
  diagnostics: readonly TypecheckDiagnostic[],
): SparkDiagnostic[] {
  const unresolved = request.unresolved.get(uri) ?? [];
  const counted = request.counted.get(uri) ?? [];
  const definitionCalls = request.definitionCalls.get(uri) ?? [];
  const kindValues = request.kindValues.get(uri) ?? [];
  const lines = request.documents.find((document) => document.uri === uri)?.text.split("\n") ?? [];
  return diagnostics
    .filter(
      (diagnostic) =>
        !(!diagnostic.definitionValue && kindValues.some((value) => isAboutMark(value, diagnostic))) &&
        !(diagnostic.displayed && diagnostic.unknownGlobal !== undefined && (request.assignedGlobals === "any" || request.assignedGlobals.has(diagnostic.unknownGlobal))) &&
        !unresolved.some((read) => isReportOf(read, diagnostic) || isItemOf(read, diagnostic)),
    )
    .flatMap((diagnostic): SparkDiagnostic[] => {
      const { start, end, undeclared, unknownType, missed } = diagnostic;
      const { code } = diagnostic.report;
      if (missed && request.stores.mayHold(missed.owners, missed.key)) return [];
      if (undeclared && isFilePropertyOfKind(undeclared)) return [];
      const written = lines[start.line]?.slice(start.character, start.line === end.line ? end.character : undefined) ?? "";
      if (COUNT_CODES.has(code) && counted.some(({ called, range }) => rangeContains(range, start) && isCallOf(written, called))) return [];
      const use: PropertyUse = code === "CannotExtendTable" ? "write" : "read";
      const told =
        undeclared &&
        (request.stores.isStore(undeclared.type)
          ? request.stores.undeclared(undeclared, use, written)
          : undeclared.path.length === 0
            ? undeclaredName(request.definitions, request.stores.mayGiveName, undeclared, use, written)
            : undeclaredProperty(request.definitions, undeclared, use, written));
      const call = COUNT_CODES.has(code) ? definitionCalls.find(({ judged }) => sameRange(judged, { start, end })) : undefined;
      if (call?.isReported) return [];
      const recounted = call && reworded(call, diagnostic.report.message.value);
      const authored = recounted ?? (unknownType !== undefined && code === UNKNOWN_NAME_CODE ? request.nameAsType(unknownType) : undefined);
      const reported = authored
        ? publishedReport(authored, { uri, range: { start, end } })
        : !undeclared
          ? publishedReport(diagnostic.report, { uri, range: { start, end } })
          : told && { ...wordingOfReport(told.report), ...publishedDataField(told.data, told.report) };
      if (!reported) return [];
      return [
        {
          range: { start, end },
          ...reported,
          source: LANGUAGE_NAME,
          origin: "types",
        },
      ];
    });
}

export function placeTypeDiagnostics(
  request: TypeCheckRequest,
  documents: readonly AnalyzedDocument[],
): Record<string, SparkDiagnostic[]> {
  const placed: Record<string, SparkDiagnostic[]> = {};
  for (const { uri, diagnostics } of documents) {
    const own = [...typeDiagnosticsOf(request, uri, diagnostics), ...(request.given.get(uri) ?? [])];
    const keywordLines = request.keywordLines.get(uri);
    const reported = keywordLines?.size ? own.filter((diagnostic) => !isOnKeywordLine(diagnostic, keywordLines)) : own;
    if (reported.length > 0) placed[uri] = reported;
  }
  return placed;
}

const reportedIn = ({ diagnostics }: SparkProgram, uri: string): Range[] =>
  (diagnostics?.[uri] ?? []).flatMap(({ range, severity, code }) => (severity === DiagnosticSeverity.Error || code === modeDiagnostics["unknown-typecheck-mode"].code ? [range] : []));

const publish = (program: SparkProgram, uri: string, diagnostic: SparkDiagnostic): void => void ((program.diagnostics ??= {})[uri] ??= []).push(diagnostic);

const scriptsIn = ({ documents }: TypeCheckHost, uris: readonly string[]) =>
  uris.flatMap((uri) => {
    const doc = documents.get(uri);
    const tree = documents.tree(uri);
    return doc && tree ? [{ uri, tree, text: doc.read(0, doc.length), cache: documents.luauCacheFor(uri) ?? new LuauDocumentCache() }] : [];
  });

const otherNamesOf = ({ context = {}, functionLocations = {}, sceneLocations = {}, knotLocations = {} }: SparkProgram) => {
  const holders = [context, functionLocations, sceneLocations, knotLocations];
  return (name: string): boolean => holders.some((names) => Object.hasOwn(names, name));
};

const warningsTo =
  (program: SparkProgram): TypeCheckReporter =>
  (scriptUri, range, reported, origin = "typecheck-mode") => {
    publish(program, scriptUri, { range, ...wordingOfReport(reported), ...publishedDataField(undefined, reported), source: LANGUAGE_NAME, origin });
  };

export function checkTypes(
  host: TypeCheckHost,
  program: SparkProgram,
): TypeCheckRequest {
  const uri = program.uri;
  profile("start", host.profilerId, "validateTypes", uri);
  const push = warningsTo(program);
  const userScripts = Object.keys(program.scripts).filter(
    (scriptUri) => scriptUri !== host.preludeUri,
  );
  const projectMode = resolveProjectMode(host, program, userScripts, push);
  const { globalNames, definitionNames, nameAsType } = typecheckGlobalNames(host, program);
  host.passWork.pass("typecheckGlobalNames", "keys").evaluated +=
    globalNames.length + definitionNames.length;
  host.passWork.pass("validateTypes", "top-level nodes");
  const builtins = host.builtinTypes();
  const names = namesIn(host, userScripts);
  const assigned = names.flatMap(({ globals }) => globals.map(({ name }) => name));
  const throughGlobals = namesThroughGlobals(names.flatMap(({ references }) => references));
  const scripts = scriptsIn(host, userScripts);
  const isOtherName = otherNamesOf(program);
  const stores = readStoreFields(scripts, isOtherName);
  const definitions = programDefinitions(
    program,
    {
      definitions: host.definitions,
      definedEntries: host.inputs?.definedEntries,
      writtenValues: host.inputs?.writtenValues,
      builtinContext: host.inputs?.builtinContext,
    },
    assigned,
    {
      ...writtenTypes([
        ...scripts.map(({ uri, tree, text, cache }) => ({ uri, annotations: annotationsIn(tree, text, cache), declared: declaredValuesIn(tree, text, cache) })),
        ...(builtins ? [{ uri: host.preludeUri, annotations: builtins.annotations }] : []),
      ]),
      ...writtenSignatures(scripts, stores.isAssigned, (type) => setsInit(type)),
    },
    storeValues(scripts),
    (view) => readHeldFields(scripts, isOtherName, view),
  );
  const shapes: DefinitionShapes = {
    isType: (name) => stores.isChecked(name) || definitions.isType(name),
    shapeOf: (name, kept) => stores.shapeOf(name) ?? definitions.shapeOf(name, kept),
  };
  const kindValues = new Map<string, readonly KindValue[]>();
  const given = new Map<string, readonly SparkDiagnostic[]>();
  const definitionCalls = new Map<string, readonly DefinitionCall[]>();
  const setsInit = initsWrittenIn(scripts, definitions.isType);
  const schemas = (host.definitions as SparkdownCompilerDefinitions | undefined)?.schemas;
  const valueUnits = (input: ReadDocument): LuauUnit[] => {
    const reported = reportedIn(program, input.uri);
    const values = readDefinitionValues(input.uri, input.tree, input.text, definitions, reported, input.cache, schemas);
    const givenToNew = readGivenProperties(input, definitions, reported, setsInit, schemas);
    kindValues.set(input.uri, values.kindValues);
    given.set(input.uri, givenToNew.diagnostics);
    const calls = readDefinitionCalls(input, definitions, reported, stores.mayGiveName);
    definitionCalls.set(input.uri, calls.calls);
    for (const { range, report } of calls.warnings) publish(program, input.uri, { range, ...publishedReport(report, { uri: input.uri, range }), source: LANGUAGE_NAME, origin: "definition-calls" });
    for (const refused of givenToNew.refused) publish(program, input.uri, refused);
    for (const { range, report } of [...values.warnings, ...givenToNew.warnings]) push(input.uri, range, report, "definition-ranges");
    return [...values.units, ...givenToNew.units];
  };
  const documents = userScripts.flatMap((scriptUri) => documentInput(host, scriptUri, projectMode, shapes, isSceneOf(program), valueUnits) ?? []);
  const request: TypeCheckRequest = {
    program: uri,
    documents: builtins && documents.some(({ mode }) => mode !== "nocheck") ? [...documents, builtinDocument(host.preludeUri, builtins)] : documents,
    globalNames,
    definitionNames,
    nameAsType,
    definitions,
    stores,
    shapes,
    unresolved: new Map(
      userScripts.map((scriptUri) => [
        scriptUri,
        unresolvedReads(program, scriptUri),
      ]),
    ),
    kindValues,
    given,
    definitionCalls,
    counted: new Map(userScripts.map((scriptUri) => [scriptUri, countedCalls(program, scriptUri)])),
    keywordLines: new Map(userScripts.map((scriptUri) => [scriptUri, keywordLinesIn(program.diagnostics?.[scriptUri])])),
    assignedGlobals: throughGlobals === "any" ? "any" : new Set([...throughGlobals, ...assigned]),
  };
  profile("end", host.profilerId, "validateTypes", uri);
  return request;
}
