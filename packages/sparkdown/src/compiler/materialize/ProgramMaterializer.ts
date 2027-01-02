import type {
  Context,
  ContextBuild,
  ContextSources,
  IncrementalContextBuilder,
} from "../context/IncrementalContextBuilder";
import { shownOrigins } from "../context/shownStyles";
import { writtenKeysBesideUnread } from "../context/writtenPlaces";
import { stampOrigin } from "../diagnostics/compilerDiagnostics";
import type { PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { contextTypeOrder } from "../morph/collectMorphDiagnostics";
import {
  getContextEntry,
  holdsContextVariable,
  withReadValues,
  resolveContextVariables,
  setContextEntry,
  type VariableFields,
  type VariableLiterals,
} from "../syntax/contextEntries";
import { inheritDefaults, isStructMap } from "../syntax/inheritDefaults";
import { setStructField } from "../../program/StructDefinition";
import type { SparkdownCompilerConfig } from "../types/configTypes";
import type { ScriptDeclarations } from "../types/declarationTypes";
import type { DefinitionAmendment, DefinitionLayerByName, RedefinedBlockLookup, WrittenValue, WrittenValues } from "../types/definitionTypes";
import type { DiagnosticOrigin } from "../types/diagnosticTypes";
import type {
  File,
  SceneAssetCapture,
  SparkProgram,
} from "../types/programTypes";
import type {
  ProjectInputs,
  ProjectReadView,
} from "../validators/contracts";
import { playRefusalIn } from "../validators/statement/startScene";
import { ContextChannelCache } from "./contextChannels";
import { DefinitionLayersChannel } from "./definitionLayersChannel";
import { definitionValuesByTarget } from "./definitionValues";
import {
  MorphChannelMaterializer,
  type MorphSourcesSnapshot,
  type MorphWorkStats,
} from "./morphChannel";
import { runtimeLines } from "./runtimeLines";
import { SceneAssetsChannel } from "./sceneAssetsChannel";
import {
  populateDeclarationLocations,
  WorkspaceChannelCache,
} from "./workspaceChannels";

const now = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

type ContextFacts = Pick<ContextBuild, "context" | "definedEntries" | "collisions">;

export interface MaterializePassSummary {
  name: string;
  evaluated: number;
  reused: number;
  ms: number;
}

export interface MaterializeWorkspaceHost {
  readonly config: SparkdownCompilerConfig;
  readonly documents: SparkdownDocumentRegistry;
  projectFilesOf(uri: string): File[];
  projectLuauFilesOf(uri: string): string[];
  scriptDeclarationsOf(
    scriptUri: string,
    passWork: PassWorkCounter,
  ): ScriptDeclarations | undefined;
  uiSpansOf(
    uri: string,
    passWork: PassWorkCounter,
  ): readonly [firstLine: number, lastLine: number][];
  declaredParentTypes(
    program: SparkProgram,
    passWork: PassWorkCounter,
  ): Set<string>;
  contextSources(
    definitions: Record<string, any> | undefined,
    program: SparkProgram,
  ): ContextSources;
  builtinContext(): Context | undefined;
  builtinDefinitionLayers(): DefinitionLayerByName | undefined;
}

export interface MaterializeTableSession {
  readonly view: ProjectReadView;
}

export interface MaterializeTablePort<
  Session extends MaterializeTableSession = MaterializeTableSession,
> {
  readonly work: PassWorkCounter;
  openSession(options: {
    commit: boolean;
    context: Context | undefined;
    authored: Context | undefined;
    inputs: () => ProjectInputs;
  }): Session;
}

export interface MaterializeContributions {
  readonly context: readonly Context[];
  readonly definitionLayers: readonly DefinitionLayerByName[];
  readonly amendments: readonly {
    readonly record: DefinitionAmendment;
    readonly layers?: DefinitionLayerByName;
  }[];
  readonly writtenValues: readonly WrittenValues[];
  readonly redefined: RedefinedBlockLookup;
  readonly readsField?: (path: readonly string[], at: number) => boolean;
}

export interface MaterializePlan {
  readonly program: SparkProgram;
  readonly commit: boolean;
  readonly story: boolean;
  readonly compileThrew: boolean;
  readonly contributions: MaterializeContributions;
  readonly structDefinitions: Record<string, any> | undefined;
  readonly flowAssetAccum?: Map<string, SceneAssetCapture>;
  readonly capturedFlowUris?: ReadonlyMap<
    string,
    { rows: readonly { uri: string }[] }
  >;
  readonly variableLiterals: VariableLiterals;
  readonly styleVariables: ReadonlyMap<string, VariableFields>;
}

export interface MaterializeResult<
  Session extends MaterializeTableSession = MaterializeTableSession,
> {
  readonly morphSources: MorphSourcesSnapshot;
  readonly passSummaries: readonly MaterializePassSummary[];
  readonly session: Session;
}

interface ResolvedContribution {
  values: Context;
  unread?: Context;
}

function resolvedContribution(written: Context, literals: VariableLiterals): ResolvedContribution {
  const contribution = withReadValues(written);
  if (!holdsContextVariable(contribution)) return { values: contribution };
  const unread: Context = {};
  const values = resolveContextVariables(contribution, (name) => literals.get(name), unread) as Context;
  return { values, unread };
}

function definitionsHolding(definitions: Context | undefined, contribution: Context): Context {
  const all: Context = { ...definitions };
  for (const [type, structs] of Object.entries(contribution)) {
    all[type] = { ...all[type] };
    for (const [name, struct] of Object.entries(structs)) {
      setContextEntry(all, type, name, { ...getContextEntry(definitions, type, name), ...struct });
    }
  }
  return all;
}

function variablesRead(fields: Record<string, unknown>, literals: VariableLiterals): Record<string, unknown> {
  const read: Record<string, unknown> = {};
  let isChanged = false;
  for (const [key, variable] of Object.entries(fields)) {
    const namesDefinition = typeof variable === "string" && variable.includes(".") && !literals.has(variable);
    const kept = isStructMap(variable) ? variablesRead(variable, literals) : variable;
    isChanged ||= namesDefinition || kept !== variable;
    if (!namesDefinition) setStructField(read, key, kept);
  }
  return isChanged ? read : fields;
}

function resolvedAmendment(amendment: DefinitionAmendment, literals: VariableLiterals): DefinitionAmendment {
  const written = withReadValues(amendment.struct);
  const named = amendment.variables && variablesRead(amendment.variables, literals);
  if (!holdsContextVariable(written)) {
    const isSame = written === amendment.struct && named === amendment.variables;
    return isSame ? amendment : { ...amendment, struct: written, ...(named ? { variables: named } : {}) };
  }
  const unread: Record<string, unknown> = {};
  const struct = resolveContextVariables(written, (name) => literals.get(name), unread) as Record<string, unknown>;
  return { ...amendment, struct, variables: named ? inheritDefaults(named, unread) : unread };
}

function writtenValuesByTarget(
  written: readonly WrittenValues[],
  literals: VariableLiterals,
): Map<string, readonly WrittenValue[]> {
  const byTarget = new Map<string, readonly WrittenValue[]>();
  for (const { type, name, values: outer, inner } of written) {
    const values = inner ? [...outer, ...inner] : outer;
    const resolved = holdsContextVariable(values)
      ? values.map((entry) => ({
          ...entry,
          value: resolveContextVariables(entry.value, (variable) => literals.get(variable)),
        }))
      : values;
    const key = `${type}/${name}`;
    const found = byTarget.get(key);
    byTarget.set(key, found ? [...found, ...resolved] : resolved);
  }
  return byTarget;
}

function buildImplicitNamesMap(
  implicitAdded: readonly string[],
): Map<string, Map<number, string[]>> {
  const byType = new Map<string, Map<number, string[]>>();
  for (const key of implicitAdded) {
    const at = key.indexOf("/");
    const type = key.slice(0, at);
    const name = key.slice(at + 1);
    let byLength = byType.get(type);
    if (!byLength) byType.set(type, (byLength = new Map()));
    let names = byLength.get(name.length);
    if (!names) byLength.set(name.length, (names = []));
    names.push(name);
  }
  for (const byLength of byType.values()) {
    for (const names of byLength.values()) names.sort();
  }
  return byType;
}

export class ProgramMaterializer<
  Session extends MaterializeTableSession = MaterializeTableSession,
> {
  protected readonly _host: MaterializeWorkspaceHost;
  protected readonly _getContext: () => IncrementalContextBuilder;
  protected readonly _tables: MaterializeTablePort<Session>;
  protected _profilerId?: string;
  protected _workspaceChannels = new WorkspaceChannelCache();
  protected _definitionLayers = new DefinitionLayersChannel();
  protected _sceneAssets = new SceneAssetsChannel();
  protected _contextChannels = new ContextChannelCache();
  protected _morphs = new MorphChannelMaterializer();

  constructor(
    host: MaterializeWorkspaceHost,
    context: IncrementalContextBuilder | (() => IncrementalContextBuilder),
    tables: MaterializeTablePort<Session>,
  ) {
    this._host = host;
    this._getContext =
      typeof context === "function" ? context : () => context;
    this._tables = tables;
  }

  get profilerId(): string | undefined {
    return this._profilerId;
  }

  set profilerId(value: string | undefined) {
    this._profilerId = value;
  }

  get morphWorkStats(): MorphWorkStats {
    return this._morphs.workStats;
  }

  noteMorphIssueCollection(): void {
    this._morphs.noteIssueCollection();
  }

  populateSceneAssets(
    program: SparkProgram,
    commit: boolean,
    accum: Map<string, SceneAssetCapture> | undefined,
    flows?: ReadonlyMap<string, { rows: readonly { uri: string }[] }>,
  ): void {
    this._sceneAssets.populate(program, commit, accum, this._tables.work, flows);
  }

  materialize(plan: MaterializePlan): MaterializeResult<Session> {
    const passSummaries: MaterializePassSummary[] = [];
    this.materializeWorkspaceAndAssets(plan, passSummaries);
    const contextFacts = this.materializeContextAndChannels(plan, passSummaries);
    return this.materializeDerivedFields(plan, contextFacts, passSummaries);
  }

  protected recordTimedPass<T>(
    program: SparkProgram,
    origin: DiagnosticOrigin,
    name: string,
    passSummaries: MaterializePassSummary[],
    execute: () => T,
  ): T {
    const work = this._tables.work;
    const started = now();
    const before = work.peek(name);
    const evaluated = before?.evaluated ?? 0;
    const reused = before?.reused ?? 0;
    const result = execute();
    stampOrigin(program, origin);
    const after = work.peek(name);
    passSummaries.push({
      name,
      evaluated: (after?.evaluated ?? 0) - evaluated,
      reused: (after?.reused ?? 0) - reused,
      ms: now() - started,
    });
    return result;
  }

  protected materializeWorkspaceAndAssets(
    plan: MaterializePlan,
    passSummaries: MaterializePassSummary[],
  ): void {
    const { program, commit, compileThrew } = plan;
    const work = this._tables.work;
    const wsHost = {
      uriPathsAsWritten: this._host.config.uriPathsAsWritten,
      projectFilesOf: (uri: string) => this._host.projectFilesOf(uri),
      projectLuauFilesOf: (uri: string) => this._host.projectLuauFilesOf(uri),
      scriptDeclarationsOf: (uri: string, pw: PassWorkCounter) =>
        this._host.scriptDeclarationsOf(uri, pw),
      uiSpansOf: (uri: string, pw: PassWorkCounter) =>
        this._host.uiSpansOf(uri, pw),
    };
    this.recordTimedPass(program, "files", "populateFiles", passSummaries, () =>
      this._workspaceChannels.populateFiles(
        wsHost,
        program,
        commit,
        work,
        this._profilerId,
      ),
    );
    this.recordTimedPass(
      program,
      "shared-luau-names",
      "warnSharedLuauNames",
      passSummaries,
      () =>
        this._workspaceChannels.warnSharedLuauNames(
          wsHost,
          program,
          commit,
          work,
        ),
    );
    this.recordTimedPass(
      program,
      "declaration-locations",
      "populateDeclarationLocations",
      passSummaries,
      () => populateDeclarationLocations(wsHost, program, work, this._profilerId),
    );
    if (!compileThrew) {
      this.recordTimedPass(
        program,
        "scene-assets",
        "populateSceneAssets",
        passSummaries,
        () =>
          this._sceneAssets.populate(
            program,
            commit,
            plan.flowAssetAccum,
            work,
            plan.capturedFlowUris,
          ),
      );
    }
  }

  protected materializeContextAndChannels(
    plan: MaterializePlan,
    passSummaries: MaterializePassSummary[],
  ): ContextFacts {
    const { program, commit } = plan;
    const { context, definitionLayers, amendments: placed } = plan.contributions;
    const amendments = placed.map(({ record }) => resolvedAmendment(record, plan.variableLiterals));
    const resolved = context.map((contribution) => resolvedContribution(contribution, plan.variableLiterals));
    const definitions = resolved
      .filter(({ unread }) => unread)
      .reduce<Context | undefined>((held, { values }) => definitionsHolding(held, values), plan.structDefinitions);
    const work = this._tables.work;
    program.definitionLayers = this._definitionLayers.build(
      this._host.builtinDefinitionLayers(),
      definitionLayers,
      placed.flatMap(({ layers }) => (layers ? [layers] : [])),
      commit,
    );
    const contextFacts = this.recordTimedPass(program, "context", "buildContext", passSummaries, () =>
      this.buildProgramContext(
        resolved,
        amendments,
        plan.styleVariables,
        plan.contributions.writtenValues,
        definitions,
        program,
        commit,
      ),
    );
    const lines = runtimeLines(
      plan.contributions.writtenValues,
      plan.variableLiterals,
      contextFacts.context,
      this._host.builtinContext(),
    );
    if (lines) program.runtimeLines = lines;
    this.recordTimedPass(
      program,
      "engine-channels",
      "populateEngineChannels",
      passSummaries,
      () =>
        this._contextChannels.populateEngineChannels(
          program,
          commit,
          work,
          this._profilerId,
        ),
    );
    this.recordTimedPass(
      program,
      "image-things",
      "populateImageThings",
      passSummaries,
      () => this._contextChannels.populateImageThings(program, commit, work),
    );
    this.recordTimedPass(
      program,
      "style-images",
      "populateStyleImages",
      passSummaries,
      () =>
        this._contextChannels.populateStyleImages(
          program,
          commit,
          plan.variableLiterals,
          plan.styleVariables,
          work,
        ),
    );
    return contextFacts;
  }

  protected materializeDerivedFields(
    plan: MaterializePlan,
    { definedEntries, collisions }: ContextFacts,
    passSummaries: MaterializePassSummary[],
  ): MaterializeResult<Session> {
    const { program, commit, story } = plan;
    const work = this._tables.work;
    const morphSources = this._morphs.collectSources(
      this._host.documents,
      program,
      plan.contributions.redefined,
      work,
    );
    const writtenMorphs = this._morphs.readWrittenMorphs(
      morphSources,
      commit,
      plan.variableLiterals,
    );
    const context = this._getContext();
    const authoredContext =
      context.authored(program.context) ?? program.context;
    const implicitAdded = context.implicitAdded(program.context);
    const session = this._tables.openSession({
      commit,
      context: program.context && { ...program.context },
      authored: authoredContext ?? (program.context && { ...program.context }),
      inputs: () => ({
        functionLocations: program.functionLocations,
        sceneLocations: program.sceneLocations,
        knotLocations: program.knotLocations,
        sparkle: program.sparkle,
        morphs: program.morphs,
        context: authoredContext,
        definitionLayers: program.definitionLayers,
        definedEntries,
        builtinContext: this._host.builtinContext(),
        readsField: plan.contributions.readsField,
        writtenValues: writtenValuesByTarget(plan.contributions.writtenValues, plan.variableLiterals),
        definitionValues: definitionValuesByTarget(plan.contributions.writtenValues),
        contextTypeOrder: contextTypeOrder(program.context),
        definitions: this._host.config.definitions,
        declaredParentTypes: this._host.declaredParentTypes(program, work),
        implicitNames: buildImplicitNamesMap(implicitAdded),
        writtenMorphs,
        assetCollisions: collisions,
      }),
    });
    const recordField = (name: string, execute: () => void) => {
      const started = now();
      execute();
      passSummaries.push({ name, evaluated: 0, reused: 0, ms: now() - started });
    };
    recordField("populateMorphChannel", () => {
      this._morphs.populate(
        program,
        session.view,
        writtenMorphs,
        commit,
        work,
        this._profilerId,
      );
      stampOrigin(program, "morph-channel");
    });
    if (story) {
      recordField("playRefusal", () => {
        const refusal = playRefusalIn(session.view);
        if (refusal !== undefined) {
          program.playRefusal = refusal;
        }
      });
    }
    return {
      morphSources,
      passSummaries,
      session,
    };
  }

  protected buildProgramContext(
    contributions: readonly ResolvedContribution[],
    amendments: readonly DefinitionAmendment[],
    styleVariables: ReadonlyMap<string, VariableFields>,
    writtenValues: readonly WrittenValues[],
    definitions: Record<string, any> | undefined,
    program: SparkProgram,
    commit: boolean,
  ): ContextBuild {
    const context = this._getContext();
    context.begin(amendments, styleVariables, writtenKeysBesideUnread(writtenValues));
    for (const { values, unread } of contributions) {
      context.contribute(values, unread);
    }
    const built = context.build(
      this._host.contextSources(definitions, program),
      {
        commit,
        work: this._tables.work.pass("buildContext", "keys"),
        implicitWork: this._tables.work.pass("populateImplicitDefs", "marks"),
        implicitTableWork: this._tables.work.pass("implicitTables", "keys"),
        profilerId: this._profilerId,
      },
    );
    program.context = built.context;
    program.contextRevision = built.revision;
    if (built.styleOrigins) program.styleOrigins = shownOrigins(built.styleOrigins, program);
    profile("start", this._profilerId, "contextDiagnosticsReplay", program.uri);
    for (const [diagnosticUri, diagnostics] of Object.entries(
      built.diagnostics,
    )) {
      if (diagnostics.length > 0) {
        ((program.diagnostics ??= {})[diagnosticUri] ??= []).push(
          ...diagnostics,
        );
      }
    }
    profile("end", this._profilerId, "contextDiagnosticsReplay", program.uri);
    return built;
  }
}
