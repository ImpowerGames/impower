import type { Tree } from "@lezer/common";
import type {
  AnalysisCompletionsResult,
  AnalysisOutcome,
  AnalysisProgramNames,
  AnalysisProject,
  AnalysisQueryResult,
  AnalysisRange,
  AnalysisRequest,
  AnalysisStatus,
  AnalysisTiming,
  AnalysisUnit,
  AnalysisUnitContext,
  AnalysisUnitDiagnostics,
} from "../../../analysis-backend/contract";
import type { Range } from "../../types/diagnosticTypes";
import type { TypecheckModeName } from "../../types/typecheckModes";
import { AstStatTypeFunction, visitAst, type AstStatBlock } from "../luau/Ast";
import { Mode, parseMode } from "../luau/Module";
import {
  checkingUnits,
  documentLine,
  readDocumentUnits,
  type DefinitionReads,
  type LuauUnit,
  type UnitStory,
} from "./LuauDocumentChecker";
import { inferredKindsDocument } from "./annotationTypes";
import { completionPlace } from "./completionPlace";
import { readDefinitionShapes, type DefinitionShapes, type KeptShapes } from "./definitionShapes";
import { INFERRED_KINDS_URI } from "./inferredKinds";
import { withoutErrorTypes } from "./errorTypeText";
import { lineIndexFor, type LuauDocumentCache } from "./luauDocumentCache";
import { trimmedRange } from "./luauLexUtils";
import { readSparkdownStatements } from "./SparkdownReading";
import { storyPlace } from "./storyPlace";
import { DocumentDiagnostics, type TypecheckDiagnostic, checkerReport, withoutRepeatedFailures } from "./unitDiagnostics";
import { type UnitText, withWrittenDivision } from "./writtenDivision";

export interface AnalysisDocumentInput {
  uri: string;
  version: number;
  text: string;
  tree: Tree;
  mode: TypecheckModeName;
  cache?: LuauDocumentCache;
  definitionReads?: DefinitionReads;
  declares?: LuauUnit;
}

export interface AnalyzedDocument {
  uri: string;
  version: number;
  diagnostics: readonly TypecheckDiagnostic[];
}

export interface AnalysisStats {
  units: number;
  sentUnits: number;
  decodedUnits: number;
  checkedUnits: number;
  reusedUnits: number;
  parsedModules: number;
  readMs: number;
  update: AnalysisTiming | undefined;
  check: AnalysisTiming | undefined;
}

export interface SparkdownAnalysisResult {
  status: AnalysisStatus | "superseded";
  message?: string;
  documents: readonly AnalyzedDocument[];
  stats: AnalysisStats;
}

export interface AnalyzedType extends AnalysisQueryResult {
  range: Range;
}

interface ReadDocument {
  input: AnalysisDocumentInput;
  units: LuauUnit[];
  isFile: boolean;
}

interface PlacedUnit {
  name: string;
  version: number;
  mode: TypecheckModeName;
  prelude: string | undefined;
  unit: LuauUnit;
}

interface PlacedDocument {
  input: AnalysisDocumentInput;
  uri: string;
  version: number;
  isFile: boolean;
  units: PlacedUnit[];
}

const TYPE_FUNCTION_LINE = /(\[string "([^"\n]*)"\]:)(\d+)(?=:)/;

function storyIn(root: AstStatBlock, written: AstStatBlock, story: UnitStory): UnitStory {
  const own = story.statements.get(written);
  if (!own || root === written) return story;
  const places = new Map(root.body.map((stat, at) => [stat, at]));
  let above = 0;
  const from = [0, ...written.body.map((stat) => (above = Math.max(above, (places.get(stat) ?? -1) + 1)))];
  return { ...story, statements: new Map([...story.statements, [root, own.map((statement) => ({ ...statement, at: from[statement.at]! }))]]) };
}

export function unitsToCheck({ uri, text, tree, cache, definitionReads, declares }: AnalysisDocumentInput): Pick<ReadDocument, "units" | "isFile"> {
  if (declares) return { units: [declares], isFile: false };
  const read = checkingUnits(uri, text, tree, cache);
  const storyOf = ({ root }: Pick<LuauUnit, "root">) => definitionReads?.story.get(root);
  const withStory = (unit: LuauUnit, story = storyOf(unit)): LuauUnit => {
    return story ? { ...unit, story, key: `${unit.key}\n${story.key}` } : unit;
  };
  if ("file" in read) return { units: [withStory(read.file), ...(definitionReads?.units ?? [])], isFile: true };
  const written = readDocumentUnits(tree, text, false, cache).prelude;
  const placed = storyOf(written);
  const prelude = withStory(read.prelude, placed && storyIn(read.prelude.root, written.root, placed));
  const flows = [...read.flows, ...read.emptyFlows.filter(storyOf).map((unit) => ({ ...unit, forLists: storyOf(unit)!.forLists }))];
  return { units: [prelude, ...[...flows, ...read.definitions, ...read.definitionFunctions].map((unit) => withStory(unit.withArms ?? unit)), ...(definitionReads?.units ?? [])], isFile: false };
}

export function unitMode(unit: LuauUnit, documentMode: TypecheckModeName): TypecheckModeName {
  if (unit.kind === "definition" || unit.kind === "definitionValue") return documentMode === "nocheck" ? documentMode : "strict";
  switch (unit.kind === "file" ? parseMode(unit.hotcomments) : undefined) {
    case Mode.Strict:
      return "strict";
    case Mode.Nonstrict:
      return "nonstrict";
    case Mode.NoCheck:
      return "nocheck";
    default:
      return documentMode;
  }
}

const unitTextOf = ({ units, input: { text, cache } }: PlacedDocument): UnitText => ({ units, text, lineIndex: () => lineIndexFor(text, cache) });

function declaresTypeFunction(unit: LuauUnit, name: string): boolean {
  let found = false;
  visitAst(unit.root, {
    visit(node) {
      if (node instanceof AstStatTypeFunction && node.name === name) found = true;
      return !found;
    },
  });
  return found;
}

function readDocument(input: AnalysisDocumentInput): ReadDocument {
  const { units, isFile } = unitsToCheck(input);
  for (const unit of units) readSparkdownStatements(unit.root);
  return { input, units, isFile };
}

const checkedUnits = (read: readonly ReadDocument[]): LuauUnit[] =>
  read.flatMap(({ input, units }) => units.filter((unit) => unitMode(unit, input.mode) !== "nocheck"));

const SEES_PRELUDE: ReadonlySet<LuauUnit["kind"]> = new Set(["flow", "definition", "definitionFunction", "definitionValue"]);

function takeMatches(units: readonly LuauUnit[], before: readonly PlacedUnit[]): (PlacedUnit | undefined)[] {
  const byKind = new Map<LuauUnit["kind"], Map<string, PlacedUnit[]>>();
  for (const placed of before) {
    const { kind, key } = placed.unit;
    let byKey = byKind.get(kind);
    if (!byKey) byKind.set(kind, (byKey = new Map()));
    const same = byKey.get(key);
    if (same) same.push(placed);
    else byKey.set(key, [placed]);
  }
  const matches = units.map(({ kind, key }) => byKind.get(kind)?.get(key)?.shift());
  const taken = new Set(matches);
  const rest = before.filter((placed) => !taken.has(placed));
  return units.map((unit, index) => {
    if (matches[index]) return matches[index];
    const reusable = rest.findIndex((placed) => placed.unit.kind === unit.kind);
    return reusable < 0 ? undefined : rest.splice(reusable, 1)[0];
  });
}

export class SparkdownAnalysis {
  private documents = new Map<string, PlacedDocument>();
  private readonly found = new Map<string, Omit<AnalysisUnitDiagnostics, "name" | "version">>();
  private programNames: string | undefined;
  private shapes: ReadonlyMap<string, string> = new Map();
  private readonly keptShapes: KeptShapes = new Map();
  private nextUnit = 0;
  private requested = 0;
  private serial: Promise<unknown> = Promise.resolve();

  constructor(private readonly project: AnalysisProject) {}

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.serial.then(operation);
    this.serial = next.catch(() => {});
    return next;
  }

  check(
    documents: readonly AnalysisDocumentInput[],
    programNames: Iterable<string>,
    request?: AnalysisRequest,
    definitions?: DefinitionShapes,
    definitionNames: Iterable<string> = [],
  ): Promise<SparkdownAnalysisResult> {
    const ticket = ++this.requested;
    const values = new Set(programNames);
    const onlyTypes = new Set([...definitionNames].filter((name) => !values.has(name)));
    const names: AnalysisProgramNames = { values: [...values].sort(), onlyTypes: [...onlyTypes].sort() };
    const reading = performance.now();
    const read = documents.map(readDocument);
    const shapes = definitions ? readDefinitionShapes(checkedUnits(read), definitions, this.keptShapes) : new Map<string, string>();
    const inferredKinds = inferredKindsDocument(shapes);
    if (inferredKinds) read.push(readDocument(inferredKinds));
    const readMs = performance.now() - reading;
    return this.enqueue(async () => {
      const superseded = () => ticket !== this.requested;
      const stats: AnalysisStats = {
        units: 0,
        sentUnits: 0,
        decodedUnits: 0,
        checkedUnits: 0,
        reusedUnits: 0,
        parsedModules: 0,
        readMs,
        update: undefined,
        check: undefined,
      };
      if (superseded()) return { status: "superseded", documents: [], stats };
      const updated = await this.update(read, names, shapes, stats, request);
      if (updated && updated.status !== "ok") return this.failure(updated, stats);
      if (superseded()) return { status: "superseded", documents: [], stats };
      const failed = await this.checkUnits(stats, request);
      if (failed) return failed;
      if (superseded()) return { status: "superseded", documents: [], stats };
      return { status: "ok", documents: [...this.documents.values()].filter(({ uri }) => uri !== INFERRED_KINDS_URI).map((document) => this.publish(document)), stats };
    });
  }

  private async checkUnits(stats: AnalysisStats, request?: AnalysisRequest): Promise<SparkdownAnalysisResult | undefined> {
    stats.reusedUnits = stats.units;
    if (this.project.unitsChecked) return undefined;
    const checked = await this.project.checkUnits(request);
    stats.check = checked.timings;
    if (checked.status !== "ok") return this.failure(checked, stats);
    stats.checkedUnits = checked.checkedUnits;
    stats.reusedUnits = checked.reusedUnits;
    stats.parsedModules = checked.parsedModules;
    for (const { name, version, ...found } of checked.units) this.found.set(name, found);
    return undefined;
  }

  private failure(outcome: AnalysisOutcome, stats: AnalysisStats): SparkdownAnalysisResult {
    return { status: outcome.status, ...(outcome.message ? { message: outcome.message } : {}), documents: [], stats };
  }

  private place(document: ReadDocument, sent: AnalysisUnit[], contexts: AnalysisUnitContext[]): PlacedDocument {
    const { uri, version, mode } = document.input;
    const matches = takeMatches(document.units, this.documents.get(uri)?.units ?? []);
    let prelude: string | undefined;
    const units = document.units.map((unit, index): PlacedUnit => {
      const match = matches[index];
      const changed = match?.unit.key !== unit.key;
      const name = match?.name ?? `unit:${this.nextUnit++}`;
      const placed: PlacedUnit = {
        name,
        version: changed ? (match?.version ?? 0) + 1 : match.version,
        mode: unitMode(unit, mode),
        prelude: SEES_PRELUDE.has(unit.kind) ? prelude : undefined,
        unit,
      };
      const context = { name, mode: placed.mode, ...(placed.prelude === undefined ? {} : { prelude: placed.prelude }), onlyDefinitions: unit.kind === "definitionRead" };
      if (changed) sent.push({ ...context, version: placed.version, source: uri, root: unit.root, ...(unit.firstLine === undefined ? {} : { firstLine: unit.firstLine }), ...(unit.story ? { story: unit.story.statements } : {}) });
      else if (match.mode !== placed.mode || match.prelude !== placed.prelude) contexts.push(context);
      if (unit.kind === "prelude") prelude = name;
      return placed;
    });
    return { input: document.input, uri, version, isFile: document.isFile, units };
  }

  private async update(
    read: readonly ReadDocument[],
    names: AnalysisProgramNames,
    shapes: ReadonlyMap<string, string>,
    stats: AnalysisStats,
    request?: AnalysisRequest,
  ): Promise<AnalysisOutcome | undefined> {
    const units: AnalysisUnit[] = [];
    const unitContexts: AnalysisUnitContext[] = [];
    const documents = new Map(read.map((document) => [document.input.uri, this.place(document, units, unitContexts)]));
    if (documents.size !== read.length) throw new Error("Duplicate analysis document");
    const kept = new Set([...documents.values()].flatMap((document) => document.units.map(({ name }) => name)));
    const removeUnits = [...this.documents.values()].flatMap((document) => document.units.map(({ name }) => name)).filter((name) => !kept.has(name));
    const namesKey = JSON.stringify(names);
    const programNames = namesKey === this.programNames ? undefined : names;
    const definitionShapes = Object.fromEntries([
      ...[...this.shapes.keys()].filter((type) => !shapes.has(type)).map((type) => [type, ""]),
      ...[...shapes].filter(([type, shape]) => this.shapes.get(type) !== shape),
    ]);
    const reshaped = Object.keys(definitionShapes).length > 0;
    stats.units = kept.size;
    stats.sentUnits = units.length;
    let outcome: AnalysisOutcome | undefined;
    if (units.length || unitContexts.length || removeUnits.length || programNames || reshaped) {
      const update = { projectVersion: this.project.projectVersion + 1, units, unitContexts, removeUnits, ...(programNames ? { programNames } : {}), ...(reshaped ? { definitionShapes } : {}) };
      outcome = await this.project.update(update, request);
      stats.update = outcome.timings;
      stats.decodedUnits = outcome.decodedUnits ?? 0;
      if (outcome.status !== "ok") return outcome;
    }
    this.documents = documents;
    this.programNames = namesKey;
    this.shapes = shapes;
    for (const name of removeUnits) this.found.delete(name);
    return outcome;
  }

  private publish(document: PlacedDocument): AnalyzedDocument {
    const published = new DocumentDiagnostics();
    const prelude = document.units[0];
    const { text, cache } = document.input;
    const failures = withoutRepeatedFailures(
      new Map(
        document.units.flatMap(({ name, unit, mode }) => {
          const failure = this.found.get(name)?.unchecked?.failure;
          return failure === undefined || mode === "nocheck" ? [] : [[unit, failure] as const];
        }),
      ),
    );
    for (const { name, unit } of document.units) {
      if (unit.forLists) continue;
      const { diagnostics, undeclared } = this.found.get(name) ?? { diagnostics: [], undeclared: [] };
      const failure = failures.get(unit);
      if (failure !== undefined) published.addFailure(unit, failure, text, lineIndexFor(text, cache));
      const isUnfinished = ({ start }: AnalysisRange) => unit.story?.unfinished.has(start.line) ?? false;
      for (const { range, kind, message, unknownGlobal, missed } of diagnostics) {
        if (isUnfinished(range)) continue;
        if (unknownGlobal !== undefined && unit.kind === "definitionValue") continue;
        const divided = withWrittenDivision(withoutErrorTypes(message), unit, range, unitTextOf(document), () => [...this.documents.values()].map(unitTextOf));
        const shown = divided.replace(TYPE_FUNCTION_LINE, (whole, place: string, type: string, line: string) => {
          const owner = [unit, prelude?.unit].find((candidate) => candidate && declaresTypeFunction(candidate, type));
          return owner ? `${place}${documentLine(owner, Number(line) - 1) + 1}` : whole;
        });
        published.add(unit, {
          begin: range.start,
          end: range.end,
          report: checkerReport(kind, shown),
          ...(unknownGlobal === undefined ? {} : { unknownGlobal }),
          ...(missed === undefined ? {} : { missed }),
        });
      }
      for (const { range, kind, type, path, added, kinds, key } of undeclared) {
        if (isUnfinished(range)) continue;
        published.add(unit, { begin: range.start, end: range.end, report: checkerReport(kind, [type, ...path, key].join(".")), undeclared: { type, path, key, ...(added && { added }), ...(kinds && { kinds }) } });
      }
    }
    if (document.isFile && prelude) published.addCommentDirectives(prelude.unit, prelude.unit.hotcomments);
    return { uri: document.uri, version: document.version, diagnostics: published.diagnostics };
  }

  private hasTypes({ name }: PlacedUnit): boolean {
    return !this.found.get(name)?.unchecked;
  }

  private checkedDocument(uri: string, version: number): PlacedDocument {
    const document = this.documents.get(uri);
    if (!this.project.unitsChecked || document?.version !== version) throw new Error("Stale analysis document");
    return document;
  }

  queryType(
    uri: string,
    version: number,
    position: { line: number; character: number },
    maxLength?: number,
    request?: AnalysisRequest,
  ): Promise<AnalyzedType | undefined> {
    return this.enqueue(async () => {
      const document = this.checkedDocument(uri, version);
      for (const placed of document.units) {
        const line = placed.unit.lines.indexOf(position.line);
        if (line < 0) continue;
        const token = placed.unit.tokenRanges.find(({ begin, end }) => {
          const afterBegin = line > begin.line || (line === begin.line && position.character >= begin.column);
          return afterBegin && (line < end.line || (line === end.line && position.character < end.column));
        });
        if (!token) continue;
        if (!this.hasTypes(placed)) return undefined;
        const found = await this.project.queryUnitType(placed.name, placed.version, { line, column: position.character }, maxLength, request);
        const at = ({ line, column }: { line: number; column: number }) => ({ line: documentLine(placed.unit, line), character: column });
        return { ...found, range: { start: at(token.begin), end: at(token.end) } };
      }
      return this.queryStoryType(document, position, maxLength, request);
    });
  }

  private async queryStoryType(
    { input, units }: PlacedDocument,
    at: { line: number; character: number },
    maxLength?: number,
    request?: AnalysisRequest,
  ): Promise<AnalyzedType | undefined> {
    const place = storyPlace(units.map(({ unit }) => unit), at, false);
    const placed = place && units.find(({ unit }) => unit === place.unit);
    if (!placed || !this.hasTypes(placed)) return undefined;
    const found = await this.project.queryUnitType(placed.name, placed.version, place.position, maxLength, request);
    const index = lineIndexFor(input.text, input.cache);
    const leaf = input.tree.resolveInner(index.starts[at.line]! + at.character, 1);
    const [from, to] = trimmedRange(input.text, leaf.from, leaf.to);
    const documentPosition = (offset: number) => {
      const { line, column } = index.position(offset);
      return { line, character: column };
    };
    return { ...found, range: { start: documentPosition(from), end: documentPosition(to) } };
  }

  queryCompletions(
    uri: string,
    version: number,
    position: { line: number; character: number },
    maxLength?: number,
    request?: AnalysisRequest,
  ): Promise<AnalysisCompletionsResult | undefined> {
    return this.enqueue(async () => {
      const { input, units } = this.checkedDocument(uri, version);
      const index = lineIndexFor(input.text, input.cache);
      const place = completionPlace(input.text, input.tree, index, units.map(({ unit }) => unit), position);
      const placed = place && units.find(({ unit }) => unit === place.unit);
      if (!placed || !this.hasTypes(placed)) return undefined;
      return this.project.queryUnitCompletions(placed.name, placed.version, place.cursor, maxLength, request);
    });
  }

  reset(request?: AnalysisRequest): Promise<AnalysisOutcome> {
    return this.enqueue(() => this.project.reset(request));
  }

  dispose(): Promise<void> {
    return this.enqueue(() => this.project.dispose());
  }
}
