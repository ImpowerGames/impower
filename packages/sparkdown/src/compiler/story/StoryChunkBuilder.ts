import type { ProgramVmBackend } from "../../program/ProgramVmBackend";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import {
  ChunkStore,
  type DeclarationReport,
  type ProgramBuild,
  type UnsupportedConstructSite,
} from "../../program/ChunkStore";
import { programFlows, type StatementRecord } from "../../program/programFlows";
import type { ProgramRoot, ProgramStoryTables } from "../../program/ProgramRoot";
import {
  captureProgramAssets,
  type CapturedProgramAssets,
} from "../../program/programSceneAssets";
import {
  createProgramTable,
  reseedProgramTable,
  type ProgramTable,
} from "../../program/ProgramTable";
import type { PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { hasLuauExtension, projectRootUri } from "../syntax/parser";
import type { ScannedTexts } from "../syntax/scanAssetDirectives";
import { SYNTH_TYPE } from "../types/inspectionTypes";
import type {
  DefineBinding,
  DefineSite,
  SceneAssetCapture,
  SparkProgram,
  SynthAmendment,
} from "../types/programTypes";
import { runFileRecord } from "./runWrapper";
import {
  amendStyleVariables,
  configNamesReadAtRunTime,
  defineVariablesOf,
  variableLiteralOf,
  type VariableFields,
  type VariableLiteral,
  type VariableLiterals,
} from "./variableLiterals";

const BINARY_TABLE_RESEED_RATIO = 1.5;
const BINARY_TABLE_RESEED_MIN_SLACK = 512;

function bindingSiteOf(
  value: Story["variableDeclarations"] extends Map<string, infer V> ? V : never,
  program: SparkProgram,
): DefineSite | undefined {
  const position =
    value.structDefinition?.name?.debugMetadata ??
    value.identifier?.debugMetadata;
  const siteUri = position?.filePath;
  if (
    siteUri &&
    Object.hasOwn(program.scripts, siteUri) &&
    position.startLineNumber > 0
  ) {
    return { uri: siteUri, line: position.startLineNumber - 1 };
  }
  return undefined;
}

function synthAmendmentsOf(parsedStory: Story, program: SparkProgram): SynthAmendment[] {
  return parsedStory.amendments.flatMap((amendment) => {
    const { amends } = amendment;
    const site = amends?.type === SYNTH_TYPE ? bindingSiteOf(amendment, program) : undefined;
    if (!amends || !site) return [];
    return [{ name: amends.name, replaces: amends.mode === "replace", site }];
  });
}

export function clearStoryBindings(program: SparkProgram): void {
  delete program.defineBindings;
  delete program.authoredDefaultSynth;
  delete program.synthAmendments;
}

function extractStoryBindings(
  parsedStory: Story,
  program: SparkProgram,
): {
  variableLiterals: VariableLiterals;
  styleVariables: ReadonlyMap<string, VariableFields>;
} {
  const defineBindings = new Map<string, DefineBinding>();
  const literals = new Map<string, VariableLiteral | null>();
  const styleVariables = new Map<string, VariableFields>();
  for (const [key, value] of parsedStory.variableDeclarations) {
    const literal = variableLiteralOf(value);
    if (literal !== undefined) literals.set(key, literal);
    for (const name of configNamesReadAtRunTime(value)) literals.set(name, null);
    const variables = defineVariablesOf(value);
    if (variables?.type === "style") {
      styleVariables.set(variables.name, variables.fields);
    }
    const struct = value.structDefinition;
    const kind = struct?.type?.name;
    const name = struct?.name?.name;
    const parent = struct?.asParent?.name;
    const site = bindingSiteOf(value, program);
    if (kind && name) {
      defineBindings.set(key, {
        kind,
        name,
        ...(parent ? { parent } : {}),
        ...(site ? { site } : {}),
      });
    } else if (
      site &&
      !struct &&
      value.isDefineDeclaration &&
      value.variableName === SYNTH_TYPE
    ) {
      program.authoredDefaultSynth = site;
    }
  }
  for (const amendment of parsedStory.amendments) {
    const { amends } = amendment;
    for (const name of configNamesReadAtRunTime(amendment)) literals.set(name, null);
    if (amends?.type === "style") amendStyleVariables(styleVariables, amends, amendment.expression);
  }
  const synthAmendments = synthAmendmentsOf(parsedStory, program);
  program.defineBindings = defineBindings;
  if (synthAmendments.length > 0) program.synthAmendments = synthAmendments;
  return { variableLiterals: literals, styleVariables };
}

export interface BuildChunksParams {
  readonly parsedStory: Story;
  readonly tables: ProgramStoryTables;
  readonly program: SparkProgram;
  readonly uri: string;
  readonly preludeUri: string;
  readonly uriPathsAsWritten: boolean | undefined;
  readonly commit: boolean;
  readonly profilerId: string | undefined;
  readonly documents: Pick<SparkdownDocumentRegistry, "get">;
  readonly flowEndsOf: (uri: string) => [headerLine: number, endLine: number][];
  readonly blockOf: (obj: ParsedObject) => object | undefined;
  readonly record: (block: object) => StatementRecord | undefined;
  readonly compilationIds: Set<object>;
  readonly chunkStoreChanges: Map<string, Array<[number, number]>>;
  readonly runFiles: ReadonlyMap<string, string>;
  readonly builtins: ProgramRoot | undefined;
  readonly onCommitted: () => void;
  readonly onMaybeReseed: () => void;
}

export interface BuildChunksOutcome {
  readonly produced: boolean;
  readonly unsupported?: UnsupportedConstructSite;
  readonly variableLiterals: VariableLiterals;
  readonly styleVariables: ReadonlyMap<string, VariableFields>;
}

export class StoryChunkBuilder {
  protected _binaryTable: ProgramTable = createProgramTable();
  protected _binaryTableBaseline = 0;
  protected _chunkStore?: ChunkStore;
  protected _chunkStoreBlocks?: Set<object>;
  protected _capturedSceneAssets?: CapturedProgramAssets;
  protected _lastCapturedSceneAssets?: CapturedProgramAssets;
  protected _scannedTexts: ScannedTexts = new Map();
  protected _lastDeclarationReports: readonly DeclarationReport[] = [];

  lastProgramBuild?: ProgramBuild & {
    declarations: number;
    functions: number;
    walked: number;
  };

  constructor(protected readonly _vmBackend: ProgramVmBackend) {}

  get lastDeclarationReports(): readonly DeclarationReport[] {
    return this._lastDeclarationReports;
  }

  get chunkStore(): ChunkStore | undefined {
    return this._chunkStore;
  }

  set chunkStore(value: ChunkStore | undefined) {
    this._chunkStore = value;
  }

  get chunkStoreBlocks(): Set<object> | undefined {
    return this._chunkStoreBlocks;
  }

  set chunkStoreBlocks(value: Set<object> | undefined) {
    this._chunkStoreBlocks = value;
  }

  get binaryTable(): ProgramTable {
    return this._binaryTable;
  }

  get capturedSceneAssets(): CapturedProgramAssets | undefined {
    return this._capturedSceneAssets;
  }

  get lastCapturedSceneAssets(): CapturedProgramAssets | undefined {
    return this._lastCapturedSceneAssets;
  }

  hasBlock(block: object): boolean {
    return !!this._chunkStoreBlocks?.has(block);
  }

  isUnchangedBlock(block: object): boolean {
    return !this._chunkStoreBlocks || this._chunkStoreBlocks.has(block);
  }

  maybeReseedBinaryTable(): void {
    const size = this._binaryTable.strings.length;
    if (this._binaryTableBaseline === 0) {
      this._binaryTableBaseline = size;
      return;
    }
    const grown = size - this._binaryTableBaseline;
    if (
      size > this._binaryTableBaseline * BINARY_TABLE_RESEED_RATIO &&
      grown > BINARY_TABLE_RESEED_MIN_SLACK
    ) {
      if (this._chunkStore) {
        this._chunkStore.reseed();
      } else {
        reseedProgramTable(this._binaryTable);
      }
      this._binaryTableBaseline = 0;
    }
  }

  protected createFlowEndLookup(
    flowEndsOf: (uri: string) => [headerLine: number, endLine: number][],
  ) {
    const byScript = new Map<string, Map<number, number>>();
    return (scriptUri: string, header: number) => {
      let ends = byScript.get(scriptUri);
      if (!ends) {
        ends = new Map(flowEndsOf(scriptUri));
        byScript.set(scriptUri, ends);
      }
      return ends.get(header);
    };
  }

  buildProgramChunks(params: BuildChunksParams): BuildChunksOutcome {
    const {
      parsedStory,
      tables,
      program,
      uri,
      preludeUri,
      uriPathsAsWritten,
      commit,
      profilerId,
      documents,
      flowEndsOf,
      blockOf,
      record,
      compilationIds,
      chunkStoreChanges,
      runFiles,
      builtins,
      onCommitted,
      onMaybeReseed,
    } = params;
    profile("start", profilerId, "program/chunks", uri);
    this._lastDeclarationReports = [];
    const lineCount = (scriptUri: string) => {
      const doc = documents.get(scriptUri);
      return doc ? doc.lineAt(doc.getText().length) + 1 : 0;
    };
    const flows = programFlows({
      story: parsedStory,
      uri,
      preludeUri,
      blockOf,
      record,
      lineCount,
      flowEndLine: this.createFlowEndLookup(flowEndsOf),
    });
    this._chunkStore ??= new ChunkStore(this._binaryTable, this._vmBackend);
    const changed =
      this._chunkStoreBlocks && this._chunkStore.current
        ? chunkStoreChanges
        : undefined;
    let build: ProgramBuild;
    try {
      build = this._chunkStore.build(
        {
          flows: flows.flows,
          declarations: flows.declarations,
          lineCount,
          changed,
          runFiles: runFileRecord(runFiles, projectRootUri(uri), uriPathsAsWritten),
          builtins,
        },
        commit && !flows.unsupported,
        { ...tables, luauEntry: hasLuauExtension(uri) },
      );
    } finally {
      this._lastDeclarationReports = this._chunkStore.declarationReportsLastBuild;
    }
    if (commit && build.root && this._chunkStore.current === build.root) {
      this._chunkStoreBlocks = compilationIds;
      onCommitted();
    }
    const unsupported = flows.unsupported ?? build.unsupported;
    for (const [construct, count] of Object.entries(flows.unsupportedCounts)) {
      build.coverage.unsupported[construct] =
        (build.coverage.unsupported[construct] ?? 0) + count;
    }
    this.lastProgramBuild = {
      ...build,
      root: unsupported ? undefined : build.root,
      unsupported,
      declarations: flows.declarations.length,
      functions: flows.functions,
      walked: flows.walked,
    };
    let variableLiterals: VariableLiterals = new Map();
    let styleVariables: ReadonlyMap<string, VariableFields> = new Map();
    if (!unsupported) {
      program.chunks = build.root;
      ({ variableLiterals, styleVariables } = extractStoryBindings(parsedStory, program));
      onMaybeReseed();
    }
    profile("end", profilerId, "program/chunks", uri);
    return {
      produced: !unsupported,
      unsupported,
      variableLiterals,
      styleVariables,
    };
  }

  captureSceneAssets(
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter,
  ): {
    capturedSceneAssets: CapturedProgramAssets;
    flowAssetAccum: Map<string, SceneAssetCapture>;
  } {
    const assetTexts = passWork.pass("sceneAssetTexts", "keys");
    const capturedScenes = passWork.pass("sceneAssetCaptures", "keys");
    const capturedSceneAssets = captureProgramAssets(
      program.chunks!,
      assetTexts,
      this._scannedTexts,
      this._capturedSceneAssets,
      capturedScenes,
    );
    this._lastCapturedSceneAssets = capturedSceneAssets;
    if (commit) {
      this._capturedSceneAssets = capturedSceneAssets;
    }
    return {
      capturedSceneAssets,
      flowAssetAccum: capturedSceneAssets.captures,
    };
  }
}
