import type { Tree } from "@lezer/common";
import type { IFileHandler } from "../../inkjs/compiler/IFileHandler";
import { ErrorType } from "../../inkjs/compiler/Parser/ErrorType";
import { Choice } from "../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ConstantDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { ExternalDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { Divert } from "../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { FunctionCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Gather } from "../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { IncludedFile } from "../../inkjs/compiler/Parser/ParsedHierarchy/IncludedFile";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import {
  MemoizedStatementNeeded,
  memoOf,
} from "../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { ReturnType as ParsedReturnType } from "../../inkjs/compiler/Parser/ParsedHierarchy/ReturnType";
import { RunCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/RunCall";
import { Statement } from "../../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { Stitch } from "../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { StructDefinition } from "../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructDefinition";
import { Tag } from "../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { VariableAssignment as ParsedVariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import {
  ChunkStore,
  type DeclarationWarning,
  type ProgramBuild,
  type UnsupportedConstructSite,
} from "../../program/ChunkStore";
import { StatementFailure } from "../../program/ProgramEmitter";
import {
  programFlows,
  type StatementRecord,
} from "../../program/programFlows";
import {
  parsedChildren,
  ProgramResolver,
  type MemoCandidate,
} from "../../program/ProgramResolver";
import type { ProgramStoryTables } from "../../program/ProgramRoot";
import {
  captureProgramAssets,
  type CapturedProgramAssets,
} from "../../program/programSceneAssets";
import { NUMBERED_SYNTHETIC_NAME } from "../../program/ProgramSymbols";
import {
  createProgramTable,
  reseedProgramTable,
  type ProgramTable,
} from "../../program/ProgramTable";
import {
  noteResolved,
  watchStatements,
  type StatementWatch,
} from "../../program/StatementWatch";
import { DebugMetadata } from "../../runtime/DebugMetadata";
import type { SourceMetadata } from "../../runtime/Error";
import type {
  CompiledBlock,
  RunOperand,
} from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { UNREACHABLE_STATEMENT_MESSAGE } from "../lower/lowerers/lowerDoneOrFin";
import { BINDING_ID_PREFIX } from "../lower/lowerers/lowerSparkleBody";
import {
  memosOf,
  nestedObjects,
  StatementMemoRetry,
  type StatementMemoEntry,
  type StatementMemoHost,
} from "../lower/statementMemo";
import { ContinuationGroup } from "../lower/utils/displayCall";
import { isLoopInternal, loopExitOf } from "../lower/utils/statementShape";
import type { DiagnosticOrigin } from "../types/diagnosticTypes";
import type { File } from "../types/programTypes";
import type { SceneAssetCapture } from "../types/programTypes";
import type { SparkdownCompilerConfig } from "../types/configTypes";
import type { SparkdownCompilerState } from "../types/configTypes";
import {
  DiagnosticSeverity,
  DiagnosticTag,
} from "../types/diagnosticTypes";
import type { DefineBinding, SparkProgram } from "../types/programTypes";
import { buildDiagnostic, stampOrigin } from "../diagnostics/compilerDiagnostics";
import { displayScriptPath } from "../syntax/parser";
import { debugFileName } from "../syntax/serialization";
import {
  DefineScopeRecord,
  type DefineScopeStats,
} from "./DefineScopeRecord";
import { fingerprintSource } from "../syntax/fingerprintSource";
import {
  firstLineRange,
  isDecidedByProject,
  severityOf,
  statementDiagnostics,
} from "../diagnostics/loweringDiagnostics";
import {
  evaluatedIn,
  FLOW_RUNS,
  PassWorkCounter,
} from "../diagnostics/passWork";
import type { PreludeProvider } from "../builtins/preludeTypes";
import { profile } from "../diagnostics/profile";
import { hasLuauExtension, projectRootUri } from "../syntax/parser";
import {
  rebasedSparkleSpans,
  rebaseSparkleSpans,
} from "./rebaseSparkleSpans";
import {
  ambiguousRunNameMessage,
  findRunName,
  findRunPath,
  missingRunNameMessage,
  missingRunPathMessage,
  quotedRunPath,
  relativeRunPath,
  runPathNearMisses,
  type RunFix,
  type RunFixData,
} from "./runOperand";
import {
  isLuauDocument,
  runDeclarationText,
  runFileRecord,
  runWrapperFunctionName,
  runWrapperUri,
} from "./runWrapper";
import type { ScannedTexts } from "../syntax/scanAssetDirectives";
import { scopeDefineInstances } from "./scopeDefineInstances";
import {
  addToWeave,
  assemblyWeave,
  closestWeave,
  isClosedFunctionFlow,
  lastStoryEntry,
  placedContent,
  refusedAtTopLevel,
} from "./storyAssembly";
import { SYNTH_TYPE } from "../types/inspectionTypes";
import {
  IDENTIFIER_FIELDS,
  NAME_STRING_FIELDS,
  namesHeldBy,
} from "./syntheticNameFields";
import { unreachableBranches } from "./unreachableBranches";
import { unsupportedConstructMessage } from "./unsupportedConstructMessage";
import {
  defineVariablesOf,
  variableLiteralOf,
  type VariableFields,
  type VariableLiteral,
  type VariableLiterals,
} from "./variableLiterals";

const CANONICAL_SYNTH_NAME = NUMBERED_SYNTHETIC_NAME;
const BINARY_TABLE_RESEED_RATIO = 1.5;
const BINARY_TABLE_RESEED_MIN_SLACK = 512;

const ownsItsNumbering = (candidate: MemoCandidate): boolean => {
  const names = new Set<string>();
  const own = new Set<string>();
  let other = false;
  const visit = (obj: ParsedObject) => {
    if (candidate.nested?.has(obj)) {
      return;
    }
    if (
      obj instanceof ContinuationGroup ||
      ((obj instanceof Statement || obj instanceof Choice) && obj.uuid)
    ) {
      other = true;
    }
    if (isLoopInternal(obj)) {
      if (obj instanceof Gather && obj.name) {
        own.add(obj.name);
      } else if (obj instanceof ParsedVariableAssignment) {
        own.add(obj.variableName);
      }
    }
    for (const name of namesHeldBy(obj)) {
      if (CANONICAL_SYNTH_NAME.test(name)) {
        names.add(name);
        if (loopExitOf.has(obj)) {
          own.add(name);
        }
      }
    }
    parsedChildren(obj).forEach(visit);
  };
  candidate.objects.forEach(visit);
  return !other && [...names].every((name) => own.has(name));
};

export interface StoryWorkspaceHost {
  readonly config: SparkdownCompilerConfig;
  readonly filesEpoch: number;
  readonly documents: Pick<
    SparkdownDocumentRegistry,
    "get" | "has" | "tree" | "annotations" | "add" | "relowerCompilations"
  >;
  allFiles(): Iterable<File>;
  ensurePreludeDocument(): void;
  resolveFile(rootUri: string, relativePath: string): string;
  projectScriptsOf(uri: string): string[];
  projectLuauFilesOf(uri: string): string[];
  flowEndsOf(uri: string): [headerLine: number, endLine: number][];
  topLevelStatementsOf(
    uri: string,
    tree: Tree,
    document: SparkdownDocument,
    passWork: PassWorkCounter,
  ): ReadonlyMap<number, boolean>;
  sceneResumesOf(uri: string, passWork: PassWorkCounter): ReadonlySet<number>;
  lineSource(uri: string, line: number): SourceMetadata;
}

export interface StoryAssembleOptions {
  readonly commit: boolean;
  readonly lastCanonicalUri?: string;
  readonly lastCanonicalFilesEpoch?: number;
  readonly passWork: PassWorkCounter;
  readonly onContextReset: () => void;
  readonly onContextContribution: (context: Record<string, any>) => void;
}

export interface StoryAssembleResult {
  readonly uri: string;
  readonly program: SparkProgram;
  readonly state: SparkdownCompilerState;
  readonly story: boolean;
  readonly produced: boolean;
  readonly compileThrew: boolean;
  readonly thrown: unknown;
  readonly changeHazard: boolean;
  readonly unsupported?: UnsupportedConstructSite;
  readonly declarationWarnings: readonly DeclarationWarning[];
  readonly flowAssetAccum?: Map<string, SceneAssetCapture>;
  readonly capturedSceneAssets?: CapturedProgramAssets;
  readonly variableLiterals: VariableLiterals;
  readonly styleVariables: ReadonlyMap<string, VariableFields>;
  readonly censusEntries: string[];
}

type FlowRun = { flow: FlowBase; contentChunks: object[] };

interface AttemptContext {
  readonly commit: boolean;
  readonly passWork: PassWorkCounter;
  readonly onContextContribution: (context: Record<string, any>) => void;
  readonly previewUndo?: (() => void)[];
  readonly compilationIds: Set<object>;
  readonly defineScopeBlocks: object[];
  readonly chunkStoreChanges: Map<string, Array<[number, number]>>;
  readonly statementRecords: Map<object, StatementRecord>;
  readonly memoBlocks: Set<CompiledBlock>;
  readonly memoCandidates: Map<ParsedObject, MemoCandidate>;
  readonly nextFlowRuns: Map<object, FlowRun>;
  readonly censusEntries: string[];
  readonly flowReuseDisabled: boolean;
  readonly attempt: number;
  changeHazard: boolean;
  injectingPrelude: boolean;
  renamedNames: ParsedObject[];
  variableLiterals: VariableLiterals;
  styleVariables: ReadonlyMap<string, VariableFields>;
  unsupported?: UnsupportedConstructSite;
  declarationWarnings: readonly DeclarationWarning[];
}

export class StoryAssembler {
  protected readonly _workspace: StoryWorkspaceHost;
  protected readonly _prelude: PreludeProvider;
  protected _profilerId?: string;

  protected _prevCompilationIds?: Set<object>;
  protected _cachedPreludeParsedStory?: Story;
  protected _chunkStoreBlocks?: Set<object>;
  protected _preludeSparkle = new WeakMap<object, object>();
  protected _defineScope = new DefineScopeRecord();
  protected _scopedPrelude?: { story: Story; declarations: Set<ParsedObject> };
  protected _capturedSceneAssets?: CapturedProgramAssets;
  protected _lastCapturedSceneAssets?: CapturedProgramAssets;
  protected _binaryTable: ProgramTable = createProgramTable();
  protected _binaryTableBaseline = 0;
  protected _chunkStore?: ChunkStore;
  protected _placedBy = new WeakMap<ParsedObject, object>();
  protected _preludeStatementRecords = new Map<object, StatementRecord>();
  protected _blockRecords = new WeakMap<
    object,
    { record: StatementRecord; place: { from: number; to: number; uri: string } }
  >();
  protected _programResolver?: ProgramResolver;
  protected _renamedNames: ParsedObject[] = [];
  protected _namesRolledBack: ParsedObject[] = [];
  protected _prevFlowRuns?: Map<object, FlowRun>;
  protected _chunkStampOffset = new WeakMap<object, number>();
  protected _sparkleSpanOffset = new WeakMap<
    object,
    { line: number; from: number }
  >();
  protected _disableFlowReuseNextCompile = false;
  protected _chunkReuseScan?: WeakMap<
    object,
    {
      disqualifies: boolean;
      declaredNames: string[];
      runCalls: RunCall[];
    }
  >;
  protected _synthFreeSubtrees = new WeakMap<object, number>();
  protected _syntheticNamesLastRun: ReadonlyMap<string, string> = new Map();
  protected _scannedTexts: ScannedTexts = new Map();

  protected _memoHost: StatementMemoHost = {
    enabled: true,
    serving: true,
    usable: (entry) =>
      !!entry.resolution &&
      !!entry.chunk &&
      !!this._chunkStore &&
      this._chunkStore.holdsMemoChunk(entry.chunk, entry.generation),
  };

  lastProgramBuild?: ProgramBuild & { declarations: number; functions: number };

  constructor(workspace: StoryWorkspaceHost, prelude: PreludeProvider) {
    this._workspace = workspace;
    this._prelude = prelude;
  }

  get profilerId(): string | undefined {
    return this._profilerId;
  }

  set profilerId(value: string | undefined) {
    this._profilerId = value;
  }

  get memoHost(): StatementMemoHost {
    return this._memoHost;
  }

  get defineScopeStats(): DefineScopeStats {
    return this._defineScope.stats;
  }

  get chunkStore(): ChunkStore | undefined {
    return this._chunkStore;
  }

  set chunkStore(value: ChunkStore | undefined) {
    this._chunkStore = value;
  }

  get binaryTable(): ProgramTable {
    return this._binaryTable;
  }

  get programResolver(): ProgramResolver | undefined {
    return this._programResolver;
  }

  get capturedSceneAssets(): CapturedProgramAssets | undefined {
    return this._capturedSceneAssets;
  }

  get lastCapturedSceneAssets(): CapturedProgramAssets | undefined {
    return this._lastCapturedSceneAssets;
  }

  get renamedNamesLastRun(): readonly ParsedObject[] {
    return this._renamedNames;
  }

  get syntheticNamesLastRun(): ReadonlyMap<string, string> {
    return this._syntheticNamesLastRun;
  }

  set disableFlowReuseNextCompile(value: boolean) {
    this._disableFlowReuseNextCompile = value;
  }

  invalidateResolver(): void {
    this._programResolver?.invalidate();
  }

  withMemosDisabled<T>(fn: () => T): T {
    const enabled = this._memoHost.enabled;
    this._memoHost.enabled = false;
    try {
      return fn();
    } finally {
      this._memoHost.enabled = enabled;
    }
  }

  withProvisionalMemos<T>(fn: () => T): T {
    const provisional = this._memoHost.provisional;
    this._memoHost.provisional = true;
    try {
      return fn();
    } finally {
      this._memoHost.provisional = provisional;
    }
  }

  assemble(
    uri: string,
    program: SparkProgram,
    options: StoryAssembleOptions,
  ): StoryAssembleResult {
    const previewUndo = options.commit ? undefined : ([] as (() => void)[]);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const { memoRetry, result } = this.assembleOnce(
          uri,
          program,
          options,
          attempt,
          previewUndo,
        );
        if (!memoRetry) {
          return result;
        }
        if (attempt >= 2) {
          console.error(memoRetry);
          return { ...result, compileThrew: true, thrown: memoRetry };
        }
        this.relowerMemos(
          memoRetry,
          attempt > 0,
          result.memoBlocks,
          previewUndo,
        );
        this.resetProgramForRetry(program, uri);
      }
    } finally {
      if (previewUndo) {
        profile("start", this._profilerId, "previewRollback", uri);
        for (let i = previewUndo.length - 1; i >= 0; i--) {
          previewUndo[i]!();
        }
        profile("end", this._profilerId, "previewRollback", uri);
      }
    }
  }

  protected resetProgramForRetry(program: SparkProgram, uri: string): void {
    program.scripts = {
      [uri]: this._workspace.documents.get(uri)?.version ?? -1,
    };
    program.files = {};
    delete program.diagnostics;
    delete program.sparkle;
    delete program.chunks;
    delete program.defineBindings;
    delete program.authoredDefaultSynth;
  }

  protected makeDiagnosticHandler(uri: string, program: SparkProgram) {
    return (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
      tags?: number[],
      data?: unknown,
      code?: string,
    ) => {
      const severity = severityOf(type);
      const diagUri = source?.filePath || uri;
      const startLine = source ? source.startLineNumber - 1 : 0;
      const startCharacter = source ? source.startCharacterNumber - 1 : 0;
      const endLine = source ? source.endLineNumber - 1 : 0;
      const endCharacter = source ? source.endCharacterNumber - 1 : 0;
      const docDiagnostic = buildDiagnostic(
        message,
        severity,
        diagUri,
        {
          start: { line: startLine, character: startCharacter },
          end: { line: endLine, character: endCharacter },
        },
        tags,
      );
      if (docDiagnostic) {
        if (code !== undefined) {
          docDiagnostic.code = code;
        }
        if (data !== undefined) {
          docDiagnostic.data = data;
        }
        program.diagnostics ??= {};
        program.diagnostics[diagUri] ??= [];
        program.diagnostics[diagUri].push(docDiagnostic);
        if (docDiagnostic.relatedInformation) {
          for (const info of docDiagnostic.relatedInformation) {
            const relatedUri = info.location.uri;
            if (relatedUri && relatedUri !== diagUri) {
              program.diagnostics[relatedUri] ??= [];
              program.diagnostics[relatedUri].push(docDiagnostic);
            }
          }
        }
      }
    };
  }

  protected assembleOnce(
    uri: string,
    program: SparkProgram,
    options: StoryAssembleOptions,
    attempt: number,
    previewUndo: (() => void)[] | undefined,
  ): {
    result: StoryAssembleResult & { memoBlocks: Set<CompiledBlock> };
    memoRetry?: StatementMemoRetry;
  } {
    this._programResolver?.enterEpoch();
    const state: SparkdownCompilerState = {
      projectScripts: this._workspace.projectScriptsOf(uri),
    };
    for (const member of state.projectScripts!) {
      program.scripts[member] =
        this._workspace.documents.get(member)?.version ?? -1;
    }

    const onDiagnostic = this.makeDiagnosticHandler(uri, program);

    const fileResolutionState = {
      currentParentUri: uri,
      runFiles: new Map<string, string>(),
    };
    const fileHandler: IFileHandler = {
      ResolveInkFilename: (filename: string): string => {
        const filePath = this._workspace.resolveFile(
          fileResolutionState.currentParentUri,
          filename,
        );
        const doc = this._workspace.documents.get(filePath);
        if (doc) {
          program.scripts[filePath] = doc.version;
        }
        return filePath;
      },
      LoadInkFileContents: (fileUri: string): string => {
        const doc = this._workspace.documents.get(fileUri);
        if (doc) {
          return doc.getText();
        }
        return "";
      },
    };
    state.fileResolutionState = fileResolutionState;

    if (this._workspace.config.useBuiltinsPrelude) {
      this.mergePreludeSparkle(program);
    }

    options.onContextReset();
    const disableReuse = this._disableFlowReuseNextCompile;
    const flowReuseDisabled =
      disableReuse ||
      options.lastCanonicalUri !== uri ||
      options.lastCanonicalFilesEpoch !== this._workspace.filesEpoch;
    if (options.commit) {
      this._disableFlowReuseNextCompile = false;
    }

    const ctx: AttemptContext = {
      commit: options.commit,
      passWork: options.passWork,
      onContextContribution: options.onContextContribution,
      previewUndo,
      compilationIds: new Set(),
      defineScopeBlocks: [],
      chunkStoreChanges: new Map(),
      statementRecords: new Map(),
      memoBlocks: new Set(),
      memoCandidates: new Map(),
      nextFlowRuns: new Map(),
      censusEntries: [],
      flowReuseDisabled,
      attempt,
      changeHazard: false,
      injectingPrelude: false,
      renamedNames: [],
      variableLiterals: new Map(),
      styleVariables: new Map(),
      declarationWarnings: [],
    };

    let compileThrew = false;
    let thrown: unknown;
    let capturedSceneAssets: CapturedProgramAssets | undefined;
    let flowAssetAccum: Map<string, SceneAssetCapture> | undefined;
    let restoreWatch: StatementWatch | null | undefined;
    const story = uri !== this._prelude.uri && !hasLuauExtension(uri);
    let phase: DiagnosticOrigin = "parse";
    const enter = (next: DiagnosticOrigin) => {
      stampOrigin(program, phase);
      phase = next;
    };

    try {
      profile("start", this._profilerId, "ink/parse", uri);
      const parsedStory = this.parseIncrementally(
        uri,
        fileHandler,
        false,
        state,
        program,
        onDiagnostic,
        ctx,
        story,
      );
      enter("resolve");
      profile("end", this._profilerId, "ink/parse", uri);
      profile("start", this._profilerId, "scopeDefineInstances", uri);
      let preludeVAs = new Set<ParsedObject>();
      const preludeStory = this._cachedPreludeParsedStory;
      ctx.renamedNames = this._namesRolledBack.slice();
      if (preludeStory && this._workspace.documents.has(this._prelude.uri)) {
        if (this._scopedPrelude?.story === preludeStory) {
          preludeVAs = this._scopedPrelude.declarations;
        } else {
          scopeDefineInstances([preludeStory], {
            collect: preludeVAs,
            renamed: ctx.renamedNames,
          });
          this._scopedPrelude = {
            story: preludeStory,
            declarations: preludeVAs,
          };
        }
      }
      const userVAs = this._defineScope.scope(
        ctx.defineScopeBlocks,
        ctx.renamedNames,
        previewUndo
          ? { undo: previewUndo, rolledBack: () => this._namesRolledBack }
          : undefined,
      );
      if (DefineScopeRecord.verify) {
        DefineScopeRecord.check(parsedStory, userVAs, preludeVAs);
      }
      this.applyBuiltinOverrides(preludeVAs);
      profile("end", this._profilerId, "scopeDefineInstances", uri);
      const watch = this._chunkStore?.watch;
      if (attempt === 0) {
        watch?.changed.clear();
      }
      restoreWatch = watchStatements(watch ?? null);
      profile("start", this._profilerId, "ink/canonicalizeSyntheticNames", uri);
      this.canonicalizeSyntheticFlowNames(parsedStory, ctx);
      profile("end", this._profilerId, "ink/canonicalizeSyntheticNames", uri);
      this.dropNumberedMemos(ctx);
      if (
        this._workspace.config.useBuiltinsPrelude !== false &&
        !this._workspace.config.seedBuiltinsIntoStory
      ) {
        parsedStory.DeclareBuiltinGlobals(this._prelude.globalNames());
      }
      profile("start", this._profilerId, "program/resolve", uri);
      this._programResolver ??= new ProgramResolver();
      const tables = this._programResolver.resolve(
        parsedStory,
        {
          blockOf: (obj) => this._placedBy.get(obj),
          renamed: ctx.renamedNames,
          cold: false,
          memoCandidates: ctx.memoCandidates,
          carriedMemos: (blocks) => this.noteCarriedMemos(blocks, ctx),
        },
        (message, type, source, detail) =>
          onDiagnostic(
            message,
            type,
            source,
            undefined,
            detail?.data,
            detail?.code,
          ),
      );
      profile("end", this._profilerId, "program/resolve", uri);
      const stale = this._programResolver.staleMemosLastResolve;
      if (stale.length > 0) {
        throw new StatementMemoRetry(
          stale,
          "a name its resolution read is declared otherwise",
        );
      }
      const reachability = story ? unreachableBranches(parsedStory) : null;
      if (reachability && reachability.unsure.length > 0) {
        throw new StatementMemoRetry(
          reachability.unsure,
          "a name its resolution read is a branch nothing else reaches",
        );
      }
      this._renamedNames = ctx.renamedNames;
      this._namesRolledBack = [];
      watchStatements(restoreWatch ?? null);
      restoreWatch = undefined;
      enter("unreachable-branches");
      if (reachability) {
        this.reportUnreachableBranches(reachability.unreached, onDiagnostic);
      }
      enter("builtin-global-collisions");
      if (
        this._workspace.config.useBuiltinsPrelude !== false &&
        !this._workspace.config.seedBuiltinsIntoStory
      ) {
        this.reportBuiltinGlobalCollisions(
          parsedStory,
          this._prelude.globalNames(),
          program,
          uri,
        );
      }
      enter("chunks");
      const chunked = this.buildProgramChunks(
        parsedStory,
        tables,
        program,
        uri,
        ctx,
        fileResolutionState.runFiles,
      );
      const assetTexts = options.passWork.pass("sceneAssetTexts", "keys");
      const capturedScenes = options.passWork.pass(
        "sceneAssetCaptures",
        "keys",
      );
      if (chunked) {
        state.produced = true;
        state.structDefinitions =
          program.chunks!.tables?.structDefinitions ?? {};
        capturedSceneAssets = captureProgramAssets(
          program.chunks!,
          assetTexts,
          this._scannedTexts,
          this._capturedSceneAssets,
          capturedScenes,
        );
        this._lastCapturedSceneAssets = capturedSceneAssets;
        if (options.commit) {
          this._capturedSceneAssets = capturedSceneAssets;
        }
        flowAssetAccum = capturedSceneAssets.captures;
      }
      if (options.commit) {
        this._prevCompilationIds = ctx.compilationIds;
        this._prevFlowRuns = ctx.nextFlowRuns;
      }
      stampOrigin(program, phase);
    } catch (e) {
      stampOrigin(program, phase);
      compileThrew = true;
      thrown = e;
      if (restoreWatch !== undefined) {
        watchStatements(restoreWatch);
      }
      const memoRetry =
        e instanceof MemoizedStatementNeeded
          ? new StatementMemoRetry(
              [memoOf(e.statement) as StatementMemoEntry],
              e.message,
            )
          : e instanceof StatementMemoRetry
            ? e
            : undefined;
      for (const p of [
        "ink/parse",
        "scopeDefineInstances",
        "ink/canonicalizeSyntheticNames",
        "program/resolve",
        "program/chunks",
      ]) {
        profile("end", this._profilerId, p, uri);
      }
      if (memoRetry) {
        if (options.commit) {
          this._disableFlowReuseNextCompile = disableReuse;
        }
        return {
          result: {
            uri,
            program,
            state,
            story,
            produced: false,
            compileThrew: true,
            thrown,
            changeHazard: ctx.changeHazard,
            unsupported: ctx.unsupported,
            declarationWarnings: ctx.declarationWarnings,
            flowAssetAccum,
            capturedSceneAssets,
            variableLiterals: ctx.variableLiterals,
            styleVariables: ctx.styleVariables,
            censusEntries: ctx.censusEntries,
            memoBlocks: ctx.memoBlocks,
          },
          memoRetry,
        };
      }
      console.error(e instanceof StatementFailure ? e.error : e);
      if (options.commit) {
        this._prevFlowRuns = undefined;
        this._disableFlowReuseNextCompile = true;
      }
    }

    return {
      result: {
        uri,
        program,
        state,
        story,
        produced: !compileThrew && !!state.produced,
        compileThrew,
        thrown,
        changeHazard: ctx.changeHazard,
        unsupported: ctx.unsupported,
        declarationWarnings: ctx.declarationWarnings,
        flowAssetAccum,
        capturedSceneAssets,
        variableLiterals: ctx.variableLiterals,
        styleVariables: ctx.styleVariables,
        censusEntries: ctx.censusEntries,
        memoBlocks: ctx.memoBlocks,
      },
    };
  }

  finalizeDiagnostics(assembly: StoryAssembleResult): void {
    const { program, uri } = assembly;
    const onDiagnostic = this.makeDiagnosticHandler(uri, program);
    const pass = (origin: DiagnosticOrigin, run: () => void) => {
      run();
      stampOrigin(program, origin);
    };
    if (assembly.unsupported) {
      const unsupported = assembly.unsupported;
      pass("unsupported-construct", () =>
        this.reportUnsupportedConstruct(unsupported, program, onDiagnostic),
      );
    }
    pass("declaration-warnings", () =>
      this.reportDeclarationWarnings(
        assembly.declarationWarnings,
        uri,
        onDiagnostic,
      ),
    );
    if (assembly.compileThrew) {
      pass("compile-throw", () =>
        this.reportCompileThrow(assembly.thrown, uri, program, onDiagnostic),
      );
    }
  }

  protected resolveRunOperand(
    run: RunOperand,
    scriptUri: string,
    program: SparkProgram,
  ): { uri?: string; message?: string; fixes?: RunFix[] } {
    const asWritten = this._workspace.config.uriPathsAsWritten;
    const resolved = (resolvedUri: string) => {
      program.scripts[resolvedUri] =
        this._workspace.documents.get(resolvedUri)?.version ?? -1;
      return { uri: resolvedUri };
    };
    if (run.quote) {
      const registered = [...this._workspace.allFiles()]
        .map((file) => file.uri)
        .filter(
          (file) =>
            hasLuauExtension(file) && this._workspace.documents.has(file),
        )
        .sort();
      const foundUri = findRunPath(
        scriptUri,
        `${run.path}.luau`,
        registered,
        asWritten,
      );
      if (foundUri) {
        return resolved(foundUri);
      } else {
        const spellings = runPathNearMisses(
          run.written,
          scriptUri,
          registered,
          asWritten,
        );
        return {
          message: missingRunPathMessage(run.written, spellings),
          fixes: spellings.map((spelling) => ({
            title: `Change to '${spelling}'`,
            newText: run.quote + spelling + run.quote,
          })),
        };
      }
    }
    const { matches, nearMisses } = findRunName(
      run.path,
      this._workspace.projectLuauFilesOf(program.uri),
      asWritten,
    );
    if (matches.length === 1) {
      return resolved(matches[0]!);
    }
    if (matches.length > 1) {
      return {
        message: ambiguousRunNameMessage(
          run.path,
          matches.map((matchUri) =>
            displayScriptPath(matchUri, program.uri, asWritten),
          ),
        ),
        fixes: matches.map((matchUri) => {
          const newText = `"${quotedRunPath(relativeRunPath(scriptUri, matchUri, asWritten))}"`;
          return { title: `Use ${newText}`, newText };
        }),
      };
    }
    return {
      message: missingRunNameMessage(run.path, nearMisses),
      fixes: nearMisses.map((name) => ({
        title: `Change to '${name}'`,
        newText: name,
      })),
    };
  }

  parseIncrementally(
    uri: string,
    fileHandler: IFileHandler,
    isInclude: boolean,
    state: SparkdownCompilerState,
    program: SparkProgram,
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
      tags?: number[],
      data?: unknown,
      code?: string,
    ) => void,
    ctx: AttemptContext,
    declarationOnly = false,
  ): Story {
    const version = this._workspace.documents.get(uri)?.version ?? 0;
    const fileName = debugFileName(uri);

    const restamp = (metadata: DebugMetadata, lineNumberOffset: number) => {
      if (ctx.previewUndo && metadata.version !== version) {
        const prevStart = metadata.startLineNumber;
        const prevEnd = metadata.endLineNumber;
        const prevVersion = metadata.version;
        const prevFileName = metadata.fileName;
        const prevFilePath = metadata.filePath;
        ctx.previewUndo.push(() => {
          metadata.startLineNumber = prevStart;
          metadata.endLineNumber = prevEnd;
          metadata.version = prevVersion;
          metadata.fileName = prevFileName;
          metadata.filePath = prevFilePath;
        });
      }
      this.offsetDebugMetadata(metadata, lineNumberOffset, version);
      metadata.fileName = fileName;
      metadata.filePath = uri;
    };

    const ownIdentifiers = (c: ParsedObject): Identifier[] =>
      [
        (c as any).identifier,
        (c as any).variableIdentifier,
        (c as any).unresolvedMember,
      ].filter(
        (id): id is Identifier =>
          id instanceof Identifier && !!id.debugMetadata,
      );

    const restampContent = (
      content: ParsedObject[],
      lineNumberOffset: number,
    ) => {
      for (const c of content) {
        if (c.debugMetadata) {
          restamp(c.debugMetadata, lineNumberOffset);
        }
        for (const id of ownIdentifiers(c)) {
          restamp(id.debugMetadata!, lineNumberOffset);
        }
        if ("pathIdentifiers" in c && Array.isArray(c.pathIdentifiers)) {
          for (const p of c.pathIdentifiers) {
            if (p instanceof Identifier && p.debugMetadata) {
              restamp(p.debugMetadata, lineNumberOffset);
            }
          }
        }
        restampContent(parsedChildren(c), lineNumberOffset);
      }
    };

    const document = this._workspace.documents.get(uri);
    const annotations = this._workspace.documents.annotations(uri);
    const topLevelIncludedFileObjs: IncludedFile[] = [];
    const projectFileObjs: IncludedFile[] = [];
    let topLevelFlowBaseObjs: FlowBase[] = [];
    const bindingEvaluators = new Map<string, FlowBase>();
    const supersededEvaluators = new Set<FlowBase>();
    const topLevelWeaveObjs: ParsedObject[] = [];
    const topLevelContent: (FlowBase | Weave)[] = [];

    if (
      !isInclude &&
      this._workspace.config.seedBuiltinsIntoStory &&
      this._workspace.config.useBuiltinsPrelude
    ) {
      let preludeStory = this._cachedPreludeParsedStory;
      if (!preludeStory) {
        this._workspace.ensurePreludeDocument();
        const wasInjecting = ctx.injectingPrelude;
        ctx.injectingPrelude = true;
        try {
          preludeStory = this.parseIncrementally(
            this._prelude.uri,
            fileHandler,
            true,
            state,
            program,
            onDiagnostic,
            ctx,
          );
        } finally {
          ctx.injectingPrelude = wasInjecting;
        }
        this._cachedPreludeParsedStory = preludeStory;
      }
      topLevelIncludedFileObjs.push(new IncludedFile(preludeStory));
    }

    const saveParent = (obj: ParsedObject) => {
      if (!ctx.previewUndo) return;
      const prev = obj.parent;
      ctx.previewUndo.push(() => {
        obj.parent = prev;
      });
    };
    const saveWeaveParents = (content: readonly ParsedObject[]) => {
      if (!ctx.previewUndo) return;
      for (const child of content) {
        saveParent(child);
      }
      const last = content.at(-1);
      if (last instanceof Weave) {
        saveWeaveParents(last.content);
      }
    };

    const chunkRecords: { block: any; from: number; to: number }[] = [];
    {
      const cur = annotations.compilations.iter();
      while (cur.value) {
        chunkRecords.push({
          block: cur.value.type,
          from: cur.from,
          to: cur.to,
        });
        cur.next();
      }
    }

    const chunkFlowKind = (
      block: any,
    ): "knot" | "stitch" | "external" | "body" | "none" => {
      const first = block?.content?.[0];
      if (first instanceof Knot) return "knot";
      if (first instanceof Stitch) return "stitch";
      if (first instanceof ExternalDeclaration) return "external";
      if (first) return "body";
      return "none";
    };
    const isClosedFunctionChunk = (block: any): boolean =>
      isClosedFunctionFlow(block?.content?.[0]);

    const scanChunkForReuse = (
      block: any,
    ): {
      disqualifies: boolean;
      declaredNames: string[];
      runCalls: RunCall[];
    } => {
      let cached = this._chunkReuseScan?.get(block);
      if (cached) {
        return cached;
      }
      let disqualifies = false;
      const declaredNames: string[] = [];
      const runCalls: RunCall[] = [];
      const scan = (nodes: ParsedObject[]) => {
        for (const n of nodes) {
          if (n instanceof RunCall) {
            runCalls.push(n);
          } else if (n instanceof ConstantDeclaration) {
            disqualifies = true;
            if (n.constantName) {
              declaredNames.push(`g:${n.constantName}`);
            }
          } else if (
            n instanceof ExternalDeclaration ||
            n instanceof StructDefinition ||
            (n instanceof ParsedVariableAssignment && n.isGlobalDeclaration)
          ) {
            disqualifies = true;
            const globalName =
              n instanceof ParsedVariableAssignment
                ? n.variableName
                : n.identifier?.name;
            if (globalName) {
              declaredNames.push(`g:${globalName}`);
            }
          }
          if (n.content) {
            scan(n.content);
          }
        }
      };
      if (block?.content) {
        scan(block.content);
      }
      cached = { disqualifies, declaredNames, runCalls };
      (this._chunkReuseScan ??= new WeakMap()).set(block, cached);
      return cached;
    };

    for (const rec of chunkRecords) {
      const block = rec.block as any;
      if (block.content) {
        const scan = scanChunkForReuse(block);
        if (!ctx.injectingPrelude) {
          for (const name of scan.declaredNames) {
            ctx.censusEntries.push(`${uri}|${name}`);
          }
        }
        if (this._prevCompilationIds && !this._prevCompilationIds.has(block)) {
          if (scan.disqualifies) {
            ctx.changeHazard = true;
          }
        }
      }
    }

    const holdsRun = (block: any): boolean =>
      !!block.run || scanChunkForReuse(block).runCalls.length > 0;

    const reuseSkipBlocks = new Set<object>();
    const runsByFlow = new Map<ParsedObject, FlowRun>();
    const flowRuns = ctx.passWork.pass(FLOW_RUNS, "flow runs");
    const startRun = (flow: FlowBase, declBlock: object) => {
      const run: FlowRun = { flow, contentChunks: [declBlock] };
      runsByFlow.set(flow, run);
      ctx.nextFlowRuns.set(declBlock, run);
      evaluatedIn(flowRuns, uri);
    };
    const continueRun = (flow: ParsedObject | undefined, block: object) => {
      if (flow) {
        runsByFlow.get(flow)?.contentChunks.push(block);
      }
    };

    const tryReuseFlowRun = (
      declBlock: object,
      startIdx: number,
    ): FlowBase | undefined => {
      if (ctx.flowReuseDisabled || !this._prevFlowRuns) {
        return undefined;
      }
      const prevRun = this._prevFlowRuns.get(declBlock);
      if (!prevRun) {
        return undefined;
      }
      const runChunks = prevRun.contentChunks;
      let k = 0;
      let j = startIdx;
      while (k < runChunks.length) {
        if (j >= chunkRecords.length) {
          return undefined;
        }
        const cb = chunkRecords[j]!.block as any;
        if (holdsRun(cb) || refused(chunkRecords[j]!)) {
          return undefined;
        }
        if (!cb.content || (k > 0 && isClosedFunctionChunk(cb))) {
          j++;
          continue;
        }
        if (cb !== runChunks[k] || scanChunkForReuse(cb).disqualifies) {
          return undefined;
        }
        j++;
        k++;
      }
      const takesFollowingChunks = !isClosedFunctionChunk(declBlock);
      for (let m = j; takesFollowingChunks && m < chunkRecords.length; m++) {
        const cb = chunkRecords[m]!.block as any;
        if (holdsRun(cb)) {
          return undefined;
        }
        if (
          !cb.content ||
          isClosedFunctionChunk(cb) ||
          refused(chunkRecords[m]!)
        ) {
          continue;
        }
        const kind = chunkFlowKind(cb);
        if (kind !== "knot" && kind !== "external") {
          return undefined;
        }
        break;
      }
      for (const c of runChunks) {
        reuseSkipBlocks.add(c);
      }
      ctx.nextFlowRuns.set(declBlock, prevRun);
      flowRuns.reused += 1;
      return prevRun.flow;
    };

    const tree = declarationOnly
      ? this._workspace.documents.tree(uri)
      : undefined;
    const topLevel =
      tree && document
        ? this._workspace.topLevelStatementsOf(uri, tree, document, ctx.passWork)
        : undefined;
    const refused = (rec: { block: any; from: number }): boolean => {
      return refusedAtTopLevel(topLevel?.get(rec.from), rec.block.content);
    };
    const sceneResumes = this._workspace.sceneResumesOf(uri, ctx.passWork);
    const resumesScene = (from: number): boolean => sceneResumes.has(from);
    const firstLineSource = (from: number): SourceMetadata => {
      const { start, end } = firstLineRange(document!, from);
      return {
        fileName,
        filePath: uri,
        startLineNumber: start.line + 1,
        endLineNumber: end.line + 1,
        startCharacterNumber: start.character + 1,
        endCharacterNumber: end.character + 1,
      };
    };
    const reportedByFastTier =
      declarationOnly && !this._workspace.config.skipValidation;
    const reportStatement = (
      rec: { block: CompiledBlock; from: number },
      isRefused: boolean,
    ) => {
      if (!document || (!isRefused && !rec.block.diagnostics)) return;
      const found = statementDiagnostics(
        uri,
        document,
        rec.from,
        rec.block,
        isRefused,
      );
      const reported = reportedByFastTier
        ? found.filter(isDecidedByProject)
        : found;
      if (reported.length > 0) {
        ((program.diagnostics ??= {})[uri] ??= []).push(...reported);
      }
    };

    const runWrapper = (
      run: RunOperand,
      lineNumberOffset: number,
    ): string | undefined => {
      let wrapper: string | undefined;
      const previousParentUri =
        state.fileResolutionState?.currentParentUri ?? uri;
      if (state.fileResolutionState) {
        state.fileResolutionState.currentParentUri = uri;
      }
      const resolution = this.resolveRunOperand(run, uri, program);
      const resolvedFilePath = resolution.uri ?? null;
      const sourceMetadata: SourceMetadata = {
        fileName,
        filePath: uri,
        startLineNumber: run.source.startLineNumber + lineNumberOffset,
        endLineNumber: run.source.endLineNumber + lineNumberOffset,
        startCharacterNumber: run.source.startCharacterNumber,
        endCharacterNumber: run.source.endCharacterNumber,
      };
      if (!resolvedFilePath) {
        const fixes = resolution.fixes ?? [];
        onDiagnostic(
          resolution.message!,
          ErrorType.Error,
          sourceMetadata,
          undefined,
          fixes.length > 0
            ? ({ runFixes: fixes } satisfies RunFixData)
            : undefined,
        );
      } else if (
        state.fileResolutionState?.runStack?.includes(resolvedFilePath)
      ) {
        onDiagnostic(
          `'run' cycle detected: ${[
            ...(state.fileResolutionState.runStack ?? []),
            resolvedFilePath,
          ].join(" -> ")}`,
          ErrorType.Error,
          sourceMetadata,
        );
      } else {
        const wrapperName = runWrapperFunctionName(resolvedFilePath);
        const declared = state.fileResolutionState
          ? (state.fileResolutionState.runDeclared ??= new Set())
          : undefined;
        if (!declared?.has(resolvedFilePath)) {
          declared?.add(resolvedFilePath);
          state.fileResolutionState?.runFiles?.set(
            wrapperName,
            resolvedFilePath,
          );
          const virtualUri = runWrapperUri(resolvedFilePath, wrapperName);
          const documentText = runDeclarationText(
            wrapperName,
            fileHandler.LoadInkFileContents(resolvedFilePath),
          ).replace(/\r\n|\r/g, "\n");
          const registered = this._workspace.documents.get(virtualUri);
          if (registered?.getText() !== documentText) {
            this._workspace.documents.add({
              textDocument: {
                uri: virtualUri,
                languageId: "sparkdown",
                version: (registered?.version ?? 0) + 1,
                text: documentText,
              },
            });
          }
          if (state.fileResolutionState) {
            state.fileResolutionState.runStack ??= [];
            state.fileResolutionState.runStack.push(resolvedFilePath);
          }
          let runStory: Story;
          try {
            runStory = this.parseIncrementally(
              virtualUri,
              fileHandler,
              true,
              state,
              program,
              onDiagnostic,
              ctx,
            );
          } finally {
            if (state.fileResolutionState?.runStack) {
              state.fileResolutionState.runStack.pop();
            }
          }
          topLevelIncludedFileObjs.push(new IncludedFile(runStory));
        }
        wrapper = wrapperName;
      }
      if (state.fileResolutionState) {
        state.fileResolutionState.currentParentUri = previousParentUri;
      }
      return wrapper;
    };

    for (let chunkIdx = 0; chunkIdx < chunkRecords.length; chunkIdx++) {
      const rec = chunkRecords[chunkIdx]!;
      const {
        run,
        context,
        sparkle,
        defaultDefinitions,
        uuid,
        hoistedKnots,
      } = rec.block;
      let content = rec.block.content;
      const lineNumberOffset = document?.lineAt(rec.from) ?? 0;
      const declares = topLevel?.get(rec.from);
      if (refused(rec)) {
        reportStatement(rec, true);
        continue;
      }
      const hoisted = declares === true;
      const sparkleCollides =
        !!sparkle &&
        !ctx.injectingPrelude &&
        this.recordSparkleDeclarations(
          sparkle,
          uri,
          program.uri,
          state,
          firstLineSource(rec.from),
          onDiagnostic,
        );
      const compiledBlock = rec.block as object;
      ctx.compilationIds.add(compiledBlock);
      if (!ctx.injectingPrelude) {
        ctx.defineScopeBlocks.push(compiledBlock);
      }
      if (
        this._chunkStoreBlocks &&
        !this._chunkStoreBlocks.has(compiledBlock)
      ) {
        const chunkStart = lineNumberOffset;
        const chunkEnd = document?.lineAt(rec.to) ?? chunkStart;
        let ranges = ctx.chunkStoreChanges.get(uri);
        if (!ranges) {
          ranges = [];
          ctx.chunkStoreChanges.set(uri, ranges);
        }
        ranges.push([chunkStart, chunkEnd]);
      }
      const record = this.statementRecord(
        rec.block,
        rec.from,
        rec.to,
        lineNumberOffset,
        uri,
        ctx.previewUndo,
      );
      (uri === this._prelude.uri
        ? this._preludeStatementRecords
        : ctx.statementRecords
      ).set(compiledBlock, record);
      this.noteMemos(rec.block as CompiledBlock, record, ctx);
      if (hoistedKnots) {
        restampContent(hoistedKnots, lineNumberOffset);
        for (const k of hoistedKnots) {
          if (k instanceof FlowBase) {
            const name = k.identifier?.name;
            if (name?.startsWith(BINDING_ID_PREFIX)) {
              if (sparkleCollides) {
                continue;
              }
              const earlier = bindingEvaluators.get(name);
              if (earlier) {
                supersededEvaluators.add(earlier);
              }
              bindingEvaluators.set(name, k);
            }
            saveParent(k);
            topLevelFlowBaseObjs.push(k);
            this._placedBy.set(k, compiledBlock);
          }
        }
      }
      if (run) {
        const wrapperName = runWrapper(run, lineNumberOffset);
        if (wrapperName) {
          const call = new FunctionCall(new Identifier(wrapperName), []);
          call.shouldPopReturnedValue = true;
          const line = new DebugMetadata();
          line.startLineNumber = run.line.startLineNumber;
          line.endLineNumber = run.line.endLineNumber;
          line.startCharacterNumber = run.line.startCharacterNumber;
          line.endCharacterNumber = run.line.endCharacterNumber;
          call.debugMetadata = line;
          content = [new Weave([call])];
        }
      }
      let retargeted = false;
      for (const call of scanChunkForReuse(rec.block).runCalls) {
        if (call.target(runWrapper(call.operand, lineNumberOffset) ?? null)) {
          retargeted = true;
        }
      }
      if (retargeted && this._chunkStoreBlocks?.has(compiledBlock)) {
        this._programResolver?.invalidate();
      }
      reportStatement(rec, false);
      if (content) {
        if (!reuseSkipBlocks.has(compiledBlock)) {
          const first = content[0];
          const declaresTopLevelFlow =
            first instanceof Knot ||
            (first instanceof Stitch &&
              !(lastStoryEntry(topLevelContent) instanceof Knot));
          if (declaresTopLevelFlow) {
            const reusedFlow = tryReuseFlowRun(compiledBlock, chunkIdx);
            if (reusedFlow) {
              saveParent(reusedFlow);
              topLevelFlowBaseObjs.push(reusedFlow);
              topLevelContent.push(reusedFlow as Knot | Stitch);
            }
          }
        }
        if (reuseSkipBlocks.has(compiledBlock)) {
          if (this._chunkStampOffset.get(compiledBlock) !== lineNumberOffset) {
            restampContent(content, lineNumberOffset);
          }
          if (ctx.commit) {
            this._chunkStampOffset.set(compiledBlock, lineNumberOffset);
          }
        } else {
          if (
            content !== rec.block.content ||
            this._chunkStampOffset.get(compiledBlock) !== lineNumberOffset
          ) {
            restampContent(content, lineNumberOffset);
          }
          if (ctx.commit) {
            this._chunkStampOffset.set(compiledBlock, lineNumberOffset);
          }
          const flow = content[0];
          if (flow) {
            if (flow instanceof Knot) {
              if (flow._weave) {
                saveWeaveParents(flow._weave.content);
              }
              const rootWeave = flow._weave
                ? assemblyWeave(flow._weave)
                : new Weave([]);
              rootWeave.debugMetadata = flow.debugMetadata;
              const knot = new Knot(
                flow.identifier!,
                [],
                flow.args ?? [],
                flow.isFunction,
              );
              knot._bodyClosed = flow._bodyClosed;
              knot._loweredFrom = flow;
              knot.debugMetadata = flow.debugMetadata;
              knot._weave = rootWeave;
              knot.AddContent(rootWeave);
              for (const [subName, subFlow] of flow._subFlowsByName) {
                saveParent(subFlow);
                knot._subFlowsByName.set(subName, subFlow);
                knot.AddContent(subFlow);
              }
              topLevelFlowBaseObjs.push(knot);
              topLevelContent.push(knot);
              startRun(knot, compiledBlock);
              this._placedBy.set(knot, compiledBlock);
            } else if (flow instanceof Stitch) {
              const rootWeave = new Weave([]);
              const stitch = new Stitch(
                flow.identifier!,
                [],
                flow.args ?? [],
                flow.isFunction,
              );
              stitch._bodyClosed = flow._bodyClosed;
              stitch._loweredFrom = flow;
              stitch.debugMetadata = flow.debugMetadata;
              stitch._weave = rootWeave;
              stitch.AddContent(rootWeave);
              rootWeave.debugMetadata = flow.debugMetadata;
              this._placedBy.set(stitch, compiledBlock);
              const last = lastStoryEntry(topLevelContent);
              if (last instanceof Knot) {
                if (stitch.identifier?.name) {
                  last.subFlowsByName.set(stitch.identifier?.name, stitch);
                }
                last.AddContent(stitch);
                continueRun(last, compiledBlock);
              } else {
                topLevelFlowBaseObjs.push(stitch);
                topLevelContent.push(stitch);
                startRun(stitch, compiledBlock);
              }
            } else if (flow instanceof ExternalDeclaration) {
              saveParent(flow);
              const weave = new Weave([flow]);
              topLevelWeaveObjs.push(weave);
              topLevelContent.push(weave);
              this._placedBy.set(flow, compiledBlock);
            } else if (flow instanceof Weave) {
              if (flow.ownDebugMetadata) {
                for (const child of flow.content) {
                  if (
                    !child.ownDebugMetadata &&
                    (child instanceof Text || child instanceof Tag)
                  ) {
                    if (ctx.previewUndo) {
                      ctx.previewUndo.push(() => {
                        child.debugMetadata = null;
                      });
                    }
                    child.debugMetadata = flow.ownDebugMetadata;
                  }
                }
              }
              const firstStatement = flow?.content[0];
              const isWeavePoint =
                firstStatement instanceof Choice ||
                firstStatement instanceof Gather;
              if (uuid && isWeavePoint) {
                if (ctx.previewUndo) {
                  const prevUuid = firstStatement.uuid;
                  ctx.previewUndo.push(() => {
                    firstStatement.uuid = prevUuid;
                  });
                }
                firstStatement.uuid = uuid;
              }
              saveWeaveParents(flow.content);
              const flowContent = placedContent(flow, uuid);
              for (const placed of flowContent) {
                this._placedBy.set(placed, compiledBlock);
              }
              const scene = lastStoryEntry(topLevelContent);
              const openWeave = hoisted
                ? undefined
                : scene instanceof Knot &&
                    scene._weave &&
                    resumesScene(rec.from)
                  ? closestWeave([scene._weave])
                  : closestWeave(topLevelContent);
              if (openWeave) {
                addToWeave(openWeave, flowContent);
                continueRun(lastStoryEntry(topLevelContent), compiledBlock);
              } else {
                const weave = new Weave(flowContent);
                topLevelWeaveObjs.push(weave);
                if (!hoisted) {
                  topLevelContent.push(weave);
                }
              }
            }
          }
        }
      }
      if (context && !ctx.injectingPrelude && !sparkleCollides) {
        ctx.onContextContribution(context);
      }
      if (sparkle && !ctx.injectingPrelude) {
        const stamped = this._sparkleSpanOffset.get(sparkle) ?? {
          line: 0,
          from: 0,
        };
        const deltaLines = lineNumberOffset - stamped.line;
        const deltaFrom = rec.from - stamped.from;
        let publishedSparkle = sparkle;
        if (deltaLines !== 0 || deltaFrom !== 0) {
          if (ctx.commit) {
            rebaseSparkleSpans(sparkle, deltaLines, deltaFrom);
            this._sparkleSpanOffset.set(sparkle, {
              line: lineNumberOffset,
              from: rec.from,
            });
          } else {
            publishedSparkle = rebasedSparkleSpans(
              sparkle,
              deltaLines,
              deltaFrom,
            );
          }
        }
        for (const kind of ["layouts", "screens", "components"] as const) {
          const trees = publishedSparkle[kind];
          if (trees && !sparkleCollides) {
            program.sparkle ??= {};
            program.sparkle[kind] ??= {};
            Object.defineProperties(
              program.sparkle[kind]!,
              Object.getOwnPropertyDescriptors(trees),
            );
          }
        }
      }
      if (defaultDefinitions && !ctx.injectingPrelude) {
        for (const [type, struct] of Object.entries(defaultDefinitions)) {
          state.defaultDefinitions ??= {};
          state.defaultDefinitions[type] ??= struct;
        }
      }
    }

    if (!isInclude) {
      for (const member of state.projectScripts ?? []) {
        const memberStory = this.parseIncrementally(
          member,
          fileHandler,
          true,
          state,
          program,
          onDiagnostic,
          ctx,
          true,
        );
        projectFileObjs.push(new IncludedFile(memberStory));
      }
    }

    const autoTerminate = (flow: FlowBase): void => {
      if (!flow.isFunction) {
        const rootWeave = flow._weave;
        if (rootWeave) {
          const last = rootWeave.content[rootWeave.content.length - 1];
          const alreadyTerminates =
            last instanceof Divert ||
            last instanceof TunnelOnwards ||
            last instanceof ParsedReturnType;
          if (!alreadyTerminates) {
            const doneDivert = new Divert([Identifier.Done()]);
            doneDivert.debugMetadata = flow.debugMetadata;
            rootWeave.AddContent(doneDivert);
          }
        }
      }
      for (const sub of flow.subFlowsByName.values()) {
        autoTerminate(sub);
      }
    };
    if (supersededEvaluators.size > 0) {
      topLevelFlowBaseObjs = topLevelFlowBaseObjs.filter(
        (flow) => !supersededEvaluators.has(flow),
      );
    }
    for (const flow of topLevelFlowBaseObjs) {
      autoTerminate(flow);
    }

    const topLevelObjs = topLevelWeaveObjs.flatMap((w) => w.content);
    return new Story(
      [
        ...topLevelIncludedFileObjs,
        ...topLevelObjs,
        ...projectFileObjs,
        ...topLevelFlowBaseObjs,
      ],
      isInclude,
    );
  }

  protected canonicalizeSyntheticFlowNames(
    root: ParsedObject,
    ctx: AttemptContext,
  ): void {
    const RAW_SYNTH =
      /^(?:__anon_fn_|__define_fn_|__mcall_|__forIdx_|__forStop_|__forStep_|__pa_base_|__pa_key_)\w*\$\d+$|^(?:__for_|__forIn_|__while_|__repeat_)\w*\$\d+_[A-Za-z]+$|^__mt_\w*\$\d+_\d+$/;
    const SYNTH = new RegExp(
      `${NUMBERED_SYNTHETIC_NAME.source}|${RAW_SYNTH.source}`,
    );
    const remap = new Map<string, string>();
    let changed = false;
    const matchedIds: Array<{ id: Identifier; owner: ParsedObject }> = [];
    const seenIds = new Set<Identifier>();
    const matchedStrings: Array<{ node: any; field: string; name: string }> =
      [];
    const seenStrings = new Map<object, Set<string>>();
    const flowsToRekey: FlowBase[] = [];
    const groupRemap = new Map<string, string>();
    const matchedGroups: Array<{ group: ContinuationGroup; text: string }> = [];
    const seenGroups = new Set<ContinuationGroup>();
    const matchedUuids: Array<{ node: Statement | Choice; next: string }> = [];
    const seenUuids = new Set<Statement | Choice>();
    const nameScope = new Map<string, string>();
    const groupScope = new Map<string, string>();
    const noteScope = (
      scopes: Map<string, string>,
      key: string,
      scope: string,
    ) => {
      const was = scopes.get(key);
      if (scope === `>${key}`) {
        return;
      }
      if (was === undefined || (was[0] === ">" && scope[0] === "=")) {
        scopes.set(key, scope);
      }
    };

    const considerName = (name: string, scope: string) => {
      if (!remap.has(name)) {
        remap.set(name, "");
      }
      noteScope(nameScope, name, scope);
    };
    const considerGroup = (group: ContinuationGroup, scope: string) => {
      if (seenGroups.has(group)) {
        return;
      }
      seenGroups.add(group);
      const text = group.text;
      if (!groupRemap.has(text)) {
        groupRemap.set(text, "");
      }
      noteScope(groupScope, text, scope);
      matchedGroups.push({ group, text });
    };
    const considerId = (id: Identifier, owner: ParsedObject, scope: string) => {
      const name = id.name;
      if (name && SYNTH.test(name) && !seenIds.has(id)) {
        seenIds.add(id);
        considerName(name, scope);
        matchedIds.push({ id, owner });
      }
    };
    const collect = (node: ParsedObject, outer: string): boolean => {
      const markedLength = this._synthFreeSubtrees.get(node);
      if (
        markedLength !== undefined &&
        markedLength === (node.content?.length ?? 0)
      ) {
        return false;
      }
      let scope = outer;
      if (node instanceof FlowBase && node.parent instanceof Story) {
        const name = node.identifier?.name ?? "";
        scope = SYNTH.test(name)
          ? `>${name}`
          : name.includes("$")
            ? "="
            : `=${name}`;
      }
      let found = false;
      for (const f of IDENTIFIER_FIELDS) {
        const val = (node as any)[f];
        if (val instanceof Identifier) {
          if (val.name && SYNTH.test(val.name)) {
            found = true;
          }
          considerId(val, node, scope);
        } else if (Array.isArray(val)) {
          for (const el of val) {
            if (el instanceof Identifier) {
              if (el.name && SYNTH.test(el.name)) {
                found = true;
              }
              considerId(el, node, scope);
            }
          }
        }
      }
      for (const f of NAME_STRING_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(node, f)) {
          continue;
        }
        const v = (node as any)[f];
        if (typeof v === "string" && SYNTH.test(v)) {
          found = true;
          let fields = seenStrings.get(node);
          if (!fields) {
            fields = new Set();
            seenStrings.set(node, fields);
          }
          if (!fields.has(f)) {
            fields.add(f);
            considerName(v, scope);
            matchedStrings.push({ node, field: f, name: v });
          }
        }
      }
      if (node instanceof ContinuationGroup) {
        found = true;
        considerGroup(node, scope);
      }
      if (
        (node instanceof Statement || node instanceof Choice) &&
        node.uuid &&
        !seenUuids.has(node)
      ) {
        found = true;
        seenUuids.add(node);
        const next = `${seenUuids.size - 1}`;
        if (next !== node.uuid) {
          changed = true;
        }
        matchedUuids.push({ node, next });
      }
      if (
        node instanceof FlowBase &&
        (node._subFlowsByName.size > 0 || node.variableDeclarations.size > 0)
      ) {
        flowsToRekey.push(node);
      }
      for (const c of parsedChildren(node)) {
        if (collect(c, scope)) {
          found = true;
        }
      }
      if (!found && ctx.commit) {
        this._synthFreeSubtrees.set(node, node.content?.length ?? 0);
      }
      return found;
    };
    collect(root, "=");
    const flowOf = (
      scope: string | undefined,
      seen = new Set<string>(),
    ): string => {
      if (scope === undefined) {
        return "";
      }
      if (scope[0] === "=") {
        return scope.slice(1);
      }
      const name = scope.slice(1);
      if (seen.has(name)) {
        return "";
      }
      seen.add(name);
      return flowOf(nameScope.get(name), seen);
    };
    const ordinals = new Map<string, number>();
    const numbered = (family: string, flow: string): string => {
      const key = `${family}$${flow}`;
      const n = ordinals.get(key) ?? 0;
      ordinals.set(key, n + 1);
      return `${key}$${n}`;
    };
    for (const name of remap.keys()) {
      const next = numbered("__synth", flowOf(nameScope.get(name)));
      remap.set(name, next);
      if (next !== name) {
        changed = true;
      }
    }
    for (const text of groupRemap.keys()) {
      const next = numbered("__group", flowOf(groupScope.get(text)));
      groupRemap.set(text, next);
      if (next !== text) {
        changed = true;
      }
    }
    const undo = ctx.previewUndo;
    const lastRun = this._syntheticNamesLastRun;
    undo?.push(() => {
      this._syntheticNamesLastRun = lastRun;
    });
    this._syntheticNamesLastRun = remap;
    if (!changed) {
      return;
    }

    for (const { id, owner } of matchedIds) {
      const next = id.name ? remap.get(id.name) : undefined;
      if (next) {
        if (next !== id.name) {
          ctx.renamedNames.push(owner);
          const was = id.name;
          undo?.push(() => {
            id.name = was;
            this._namesRolledBack.push(owner);
          });
        }
        id.name = next;
      }
    }
    for (const { node, field, name } of matchedStrings) {
      const next = remap.get(name);
      if (next) {
        if (next !== name) {
          ctx.renamedNames.push(node);
          undo?.push(() => {
            node[field] = name;
            this._namesRolledBack.push(node);
          });
        }
        node[field] = next;
      }
    }
    for (const { group, text } of matchedGroups) {
      const next = groupRemap.get(text)!;
      if (next !== group.text) {
        const was = group.text;
        undo?.push(() => {
          group.text = was;
          noteResolved(group);
        });
        group.text = next;
        noteResolved(group);
      }
    }
    for (const { node, next } of matchedUuids) {
      if (next !== node.uuid) {
        const was = node.uuid;
        undo?.push(() => {
          node.uuid = was;
        });
        node.uuid = next;
      }
    }
    for (const flow of flowsToRekey) {
      const subFlows = flow._subFlowsByName;
      const declarations = flow.variableDeclarations;
      undo?.push(() => {
        flow._subFlowsByName = subFlows;
        flow.variableDeclarations = declarations;
      });
      const next = flow.subFlowTable();
      for (const [, sub] of flow._subFlowsByName) {
        const nm = sub.identifier?.name;
        if (nm) {
          next.set(nm, sub);
        }
      }
      flow._subFlowsByName = next;
      if ([...flow.variableDeclarations.keys()].some((k) => SYNTH.test(k))) {
        const decls = FlowBase.declarationTable();
        for (const [key, decl] of flow.variableDeclarations) {
          decls.set(SYNTH.test(key) ? (decl.variableName ?? key) : key, decl);
        }
        flow.variableDeclarations = decls;
      }
    }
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

  protected statementRecord(
    block: CompiledBlock,
    from: number,
    to: number,
    line: number,
    uri: string,
    previewUndo?: (() => void)[],
  ): StatementRecord {
    const kept = this._blockRecords.get(block);
    if (kept && kept.place.uri === uri) {
      if (previewUndo) {
        const prevFrom = kept.place.from;
        const prevTo = kept.place.to;
        const prevLine = kept.record.line;
        previewUndo.push(() => {
          kept.place.from = prevFrom;
          kept.place.to = prevTo;
          kept.record.line = prevLine;
        });
      }
      kept.place.from = from;
      kept.place.to = to;
      kept.record.line = line;
      return kept.record;
    }
    const place = { from, to, uri };
    const shape = block.statement;
    const endOf = () =>
      shape ? Math.max(place.to, place.from + shape.to) : place.to;
    let source: string | undefined;
    let syntax: string | undefined;
    const textOf = (a: number, b: number) =>
      this._workspace.documents.get(uri)?.getText().slice(a, b) ?? "";
    const sourceOf = () => (source ??= textOf(place.from, endOf()));
    const fingerprintOf = (
      a: number,
      b: number,
      cuts: readonly { from: number; to: number }[] = [],
    ) =>
      fingerprintSource(
        this._workspace.documents.tree(uri),
        this._workspace.documents.get(uri)?.getText() ?? "",
        place.from + a,
        place.from + b,
        cuts.map((cut) => ({
          from: place.from + cut.from,
          to: place.from + cut.to,
        })),
      );
    let fingerprint: string | undefined;
    const columnOf = () =>
      this._workspace.documents.get(uri)?.positionAt(place.from).character ?? 0;
    const first = block.content?.[0];
    const record: StatementRecord = {
      uri,
      line,
      source: sourceOf,
      fingerprint: () =>
        (fingerprint ??= fingerprintOf(0, endOf() - place.from)),
      fingerprintOf,
      syntax: () =>
        (syntax ??= `${block.node ?? ""}\u0000${columnOf()}\u0000${sourceOf()}`),
      reads: JSON.stringify([
        [...(block.globalCallableReads ?? [])],
        [...(block.defineTypeReads ?? [])],
        block.reads ?? [],
      ]),
      range: first?.ownDebugMetadata ?? null,
      shape,
      lineAt: (offset) =>
        this._workspace.documents.get(uri)?.lineAt(place.from + offset) ??
        record.line,
      columnAt: (offset) =>
        this._workspace.documents
          .get(uri)
          ?.positionAt(place.from + offset).character ?? 0,
      text: (a, b) => textOf(place.from + a, place.from + b),
      lineEnd: (at) => {
        const doc = this._workspace.documents.get(uri);
        if (!doc) {
          return 0;
        }
        const text = doc.getText();
        const start = doc.offsetAt({ line: at, character: 0 });
        const end = text.indexOf("\n", start);
        return (end < 0 ? text.length : end) - start;
      },
    };
    this._blockRecords.set(block, { record, place });
    return record;
  }

  protected recordSparkleDeclarations(
    sparkle: NonNullable<CompiledBlock["sparkle"]>,
    uri: string,
    rootUri: string,
    state: SparkdownCompilerState,
    source: SourceMetadata,
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
    ) => void,
  ): boolean {
    const declared = (state.sparkleDeclaredAt ??= new Map());
    let collides = false;
    for (const [kind, label] of [
      ["layouts", "Layout"],
      ["components", "Component"],
    ] as const) {
      for (const name of Object.keys(sparkle[kind] ?? {})) {
        const key = `${kind}:${name}`;
        const first = declared.get(key);
        if (!first || first.uri === uri) {
          declared.set(key, { uri, source });
          continue;
        }
        collides = true;
        const message = `${label} \`${name}\` is declared in ${displayScriptPath(first.uri, rootUri, this._workspace.config.uriPathsAsWritten)} and in ${displayScriptPath(uri, rootUri, this._workspace.config.uriPathsAsWritten)}. Declare it in one script.`;
        onDiagnostic(message, ErrorType.Error, first.source);
        onDiagnostic(message, ErrorType.Error, source);
      }
    }
    return collides;
  }

  protected noteMemos(
    block: CompiledBlock,
    record: StatementRecord,
    ctx: AttemptContext,
  ): void {
    if (block.memoized?.length) {
      ctx.memoBlocks.add(block);
    }
    if (!this._prevCompilationIds?.has(block)) {
      this.addMemoCandidates(block, record, ctx);
    }
  }

  protected addMemoCandidates(
    block: CompiledBlock,
    record: StatementRecord,
    ctx: AttemptContext,
  ): void {
    if (!block.statement || !record.lineAt || !record.text) {
      return;
    }
    for (const shape of memosOf(block.statement).lowered) {
      const text = record.text(shape.from, shape.to);
      const skipped = text.length - text.replace(/^[ \t]+/, "").length;
      const candidate: MemoCandidate = {
        entry: shape.memo!,
        objects: shape.objects,
        line: record.lineAt(shape.from + skipped) + 1,
        endLine: record.lineAt(shape.to) + 1,
        nested: shape.bodies.length > 0 ? nestedObjects(shape) : undefined,
      };
      for (const obj of shape.objects) {
        ctx.memoCandidates.set(obj, candidate);
      }
    }
  }

  protected dropNumberedMemos(ctx: AttemptContext): void {
    for (const [obj, candidate] of ctx.memoCandidates) {
      if (
        !candidate.objects.every((held) => this.isSynthFree(held)) &&
        !ownsItsNumbering(candidate)
      ) {
        ctx.memoCandidates.delete(obj);
      }
    }
  }

  protected noteCarriedMemos(
    blocks: Iterable<object>,
    ctx: AttemptContext,
  ): void {
    let added = false;
    for (const block of blocks) {
      const record = ctx.statementRecords.get(block);
      if (record && this._prevCompilationIds?.has(block)) {
        this.addMemoCandidates(block as CompiledBlock, record, ctx);
        added = true;
      }
    }
    if (added) {
      this.dropNumberedMemos(ctx);
    }
  }

  protected completeMemos(ctx: AttemptContext): void {
    const resolutions = this._programResolver?.memoResolutionsLastResolve;
    const store = this._chunkStore;
    if (!resolutions || !store || resolutions.size === 0) {
      return;
    }
    const candidates = new Map<StatementMemoEntry, MemoCandidate>();
    for (const candidate of ctx.memoCandidates.values()) {
      candidates.set(candidate.entry, candidate);
    }
    for (const [entry, resolution] of resolutions) {
      if (!candidates.has(entry)) {
        continue;
      }
      const chunk = store.memoChunk(entry);
      if (chunk) {
        entry.resolution = resolution;
        entry.chunk = chunk;
        entry.generation = store.table.generation;
      }
    }
  }

  protected isSynthFree(obj: ParsedObject): boolean {
    for (let at: ParsedObject | null = obj; at; at = at.parent) {
      const marked = this._synthFreeSubtrees.get(at);
      if (marked !== undefined && marked === (at.content?.length ?? 0)) {
        return true;
      }
    }
    return false;
  }

  protected relowerMemos(
    retry: StatementMemoRetry,
    all: boolean,
    memoBlocks: ReadonlySet<CompiledBlock>,
    previewUndo?: (() => void)[],
  ): void {
    const entries = new Set(retry.entries);
    const ranges = new Map<string, { from: number; to: number }[]>();
    for (const block of memoBlocks) {
      const served = memosOf(block.statement).served;
      const stale = all
        ? served
        : served.filter((shape) => entries.has(shape.memo!));
      const place = this._blockRecords.get(block)?.place;
      if (stale.length === 0 || !place) {
        continue;
      }
      const markStale = (memo: StatementMemoEntry) => {
        if (!memo.stale) {
          previewUndo?.push(() => {
            memo.stale = false;
          });
        }
        memo.stale = true;
      };
      for (const shape of memosOf(block.statement).lowered) {
        if (entries.has(shape.memo!)) {
          markStale(shape.memo!);
        }
      }
      for (const shape of stale) {
        const memo = shape.memo!;
        markStale(memo);
        for (const descendant of memo.owner?.descendants ?? []) {
          if (entries.has(descendant)) {
            markStale(descendant);
          }
        }
      }
      let list = ranges.get(place.uri);
      if (!list) {
        list = [];
        ranges.set(place.uri, list);
      }
      list.push({ from: place.from, to: place.to });
    }
    const serving = this._memoHost.serving;
    this._memoHost.serving = serving && !all;
    try {
      for (const [uri, list] of ranges) {
        this._workspace.documents.relowerCompilations(uri, list);
      }
    } finally {
      this._memoHost.serving = serving;
    }
  }

  protected buildProgramChunks(
    parsedStory: Story,
    tables: ProgramStoryTables,
    program: SparkProgram,
    uri: string,
    ctx: AttemptContext,
    runFiles: ReadonlyMap<string, string> = new Map(),
  ): boolean {
    profile("start", this._profilerId, "program/chunks", uri);
    const lineCount = (scriptUri: string) => {
      const doc = this._workspace.documents.get(scriptUri);
      return doc ? doc.lineAt(doc.getText().length) + 1 : 0;
    };
    const flows = programFlows({
      story: parsedStory,
      uri,
      preludeUri: this._prelude.uri,
      blockOf: (obj) => this._placedBy.get(obj),
      record: (block) =>
        ctx.statementRecords.get(block) ??
        this._preludeStatementRecords.get(block),
      lineCount,
      flowEndLine: (() => {
        const byScript = new Map<string, Map<number, number>>();
        return (scriptUri: string, header: number) => {
          let ends = byScript.get(scriptUri);
          if (!ends) {
            ends = new Map(this._workspace.flowEndsOf(scriptUri));
            byScript.set(scriptUri, ends);
          }
          return ends.get(header);
        };
      })(),
    });
    this._chunkStore ??= new ChunkStore(this._binaryTable);
    const changed =
      this._chunkStoreBlocks && this._chunkStore.current
        ? ctx.chunkStoreChanges
        : undefined;
    let build: ProgramBuild;
    try {
      build = this._chunkStore.build(
        {
          flows: flows.flows,
          declarations: flows.declarations,
          lineCount,
          changed,
          runFiles: runFileRecord(
            runFiles,
            projectRootUri(uri),
            this._workspace.config.uriPathsAsWritten,
          ),
        },
        ctx.commit && !flows.unsupported,
        { ...tables, luauEntry: hasLuauExtension(uri) },
      );
    } finally {
      ctx.declarationWarnings = this._chunkStore.declarationWarningsLastBuild;
    }
    if (ctx.commit && build.root && this._chunkStore.current === build.root) {
      this._chunkStoreBlocks = ctx.compilationIds;
      this.completeMemos(ctx);
      this._programResolver?.committed();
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
    };
    ctx.unsupported = unsupported;
    if (!unsupported) {
      program.chunks = build.root;
      const defineBindings = new Map<string, DefineBinding>();
      const literals = new Map<string, VariableLiteral | null>();
      const styleVariables = new Map<string, VariableFields>();
      for (const [key, value] of parsedStory.variableDeclarations) {
        const literal = variableLiteralOf(value);
        if (literal !== undefined) literals.set(key, literal);
        const variables = defineVariablesOf(value);
        if (variables?.type === "style") {
          styleVariables.set(variables.name, variables.fields);
        }
        const struct = value.structDefinition;
        const kind = struct?.type?.name;
        const name = struct?.name?.name;
        const parent = struct?.asParent?.name;
        const position =
          struct?.name?.debugMetadata ?? value.identifier?.debugMetadata;
        const siteUri = position?.filePath;
        const site =
          siteUri &&
          Object.hasOwn(program.scripts, siteUri) &&
          position.startLineNumber > 0
            ? { uri: siteUri, line: position.startLineNumber - 1 }
            : undefined;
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
      program.defineBindings = defineBindings;
      ctx.variableLiterals = literals;
      ctx.styleVariables = styleVariables;
      this.maybeReseedBinaryTable();
    }
    profile("end", this._profilerId, "program/chunks", uri);
    return !unsupported;
  }

  protected applyBuiltinOverrides(
    preludeVAs: ReadonlySet<ParsedObject>,
  ): void {
    for (const obj of preludeVAs) {
      if (obj instanceof ParsedVariableAssignment) {
        obj.isPreludeDeclaration = true;
      }
    }
  }

  mergePreludeSparkle(program: SparkProgram): void {
    const uri = program.uri;
    profile("start", this._profilerId, "mergePreludeSparkle", uri);
    const { sparkle } = this._prelude.compiled();
    for (const kind of ["layouts", "screens", "components"] as const) {
      const trees = sparkle[kind];
      if (trees) {
        program.sparkle ??= {};
        program.sparkle[kind] ??= {};
        for (const [name, tree] of Object.entries(trees) as [
          string,
          object,
        ][]) {
          let clone = this._preludeSparkle.get(tree);
          if (!clone) {
            clone = structuredClone(tree);
            this._preludeSparkle.set(tree, clone);
          }
          program.sparkle[kind]![name] = clone as any;
        }
      }
    }
    profile("end", this._profilerId, "mergePreludeSparkle", uri);
  }

  protected reportUnreachableBranches(
    unreached: readonly FlowBase[],
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
      tags?: number[],
    ) => void,
  ): void {
    const endsByUri = new Map<string, Map<number, number>>();
    for (const branch of unreached) {
      const metadata = branch.identifier?.debugMetadata;
      const uri = metadata?.filePath;
      const doc = uri ? this._workspace.documents.get(uri) : undefined;
      if (!metadata || !uri || !doc) {
        continue;
      }
      const header = metadata.startLineNumber - 1;
      if (!/^\s*branch\b/.test(doc.getLineText(header) ?? "")) {
        continue;
      }
      let ends = endsByUri.get(uri);
      if (!ends) {
        endsByUri.set(uri, (ends = new Map(this._workspace.flowEndsOf(uri))));
      }
      const end = ends.get(header);
      if (end === undefined) {
        continue;
      }
      const endText = (doc.getLineText(end) ?? "").trimEnd();
      onDiagnostic(
        UNREACHABLE_STATEMENT_MESSAGE,
        ErrorType.Hint,
        {
          fileName: null,
          filePath: uri,
          startLineNumber: header + 1,
          endLineNumber: end + 1,
          startCharacterNumber: 1,
          endCharacterNumber: endText.length + 1,
        },
        [DiagnosticTag.Unnecessary],
      );
    }
  }

  protected reportBuiltinGlobalCollisions(
    parsedStory: Story,
    names: ReadonlySet<string>,
    program: SparkProgram,
    uri: string,
  ): void {
    const reported = new Set<string>();
    const report = (
      message: string,
      dm: DebugMetadata | null | undefined,
      severity: DiagnosticSeverity = DiagnosticSeverity.Error,
    ): void => {
      if (!dm) {
        return;
      }
      const diagUri = dm.filePath || uri;
      const line = dm.startLineNumber - 1;
      const startCharacter = dm.startCharacterNumber - 1;
      const key = `${diagUri}:${line}:${startCharacter}:${message}`;
      if (reported.has(key)) {
        return;
      }
      reported.add(key);
      const diagnostic = buildDiagnostic(
        message,
        severity,
        diagUri,
        {
          start: { line, character: startCharacter },
          end: { line: dm.endLineNumber - 1, character: dm.endCharacterNumber - 1 },
        },
      );
      if (diagnostic) {
        program.diagnostics ??= {};
        program.diagnostics[diagUri] ??= [];
        program.diagnostics[diagUri].push(diagnostic);
      }
    };
    for (const child of parsedStory.content ?? []) {
      const script = child.debugMetadata?.filePath || uri;
      if (
        child instanceof FlowBase &&
        (child.isFunction || !(child instanceof Knot)) &&
        isLuauDocument(script)
      ) {
        const name = child.identifier?.name;
        if (name && names.has(name)) {
          report(
            `\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`,
            child.identifier?.debugMetadata,
          );
        }
      }
    }
    for (const { name, divert, warning } of parsedStory.builtinGlobalDiverts) {
      const target =
        divert instanceof Divert ? divert.pathIdentifiers?.[0] : null;
      report(
        warning
          ? `\`${name}\` is a builtin global; unless the \`${name}\` this divert reads holds a divert target when it runs, the divert binds to the builtin and cannot reach a scene, branch, or label named \`${name}\``
          : `\`${name}\` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named \`${name}\``,
        target?.debugMetadata ?? divert.debugMetadata,
        warning ? DiagnosticSeverity.Warning : DiagnosticSeverity.Error,
      );
    }
  }

  protected reportUnsupportedConstruct(
    unsupported: UnsupportedConstructSite,
    program: SparkProgram,
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
    ) => void,
  ): void {
    const message = unsupportedConstructMessage(unsupported.construct);
    const line = unsupported.line;
    const reported = program.diagnostics?.[unsupported.uri]?.some(
      (d) =>
        d.severity === DiagnosticSeverity.Error &&
        (d.range.start.line === line ||
          (typeof d.message === "string" ? d.message : d.message.value) ===
            message),
    );
    if (reported) {
      return;
    }
    onDiagnostic(
      message,
      ErrorType.Error,
      this._workspace.lineSource(unsupported.uri, line),
    );
  }

  protected reportDeclarationWarnings(
    warnings: readonly DeclarationWarning[],
    uri: string,
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
    ) => void,
  ): void {
    for (const { message, site } of warnings) {
      onDiagnostic(
        `This starting value raised a warning when it ran: ${message}`,
        ErrorType.Warning,
        this._workspace.lineSource(site?.uri ?? uri, site?.line ?? 0),
      );
    }
  }

  protected reportCompileThrow(
    e: unknown,
    uri: string,
    program: SparkProgram,
    onDiagnostic: (
      message: string,
      type: ErrorType,
      source: SourceMetadata | null,
    ) => void,
  ): void {
    const site = e instanceof StatementFailure ? e : undefined;
    if (
      site &&
      program.diagnostics?.[site.uri]?.some(
        (d) =>
          d.severity === DiagnosticSeverity.Error &&
          d.range.start.line >= site.line &&
          d.range.start.line <= site.endLine,
      )
    ) {
      return;
    }
    const cause = site ? site.error : e;
    const detail = cause instanceof Error ? cause.message : String(cause);
    onDiagnostic(
      `The compile stopped ${site ? "at this statement" : "in this script"}, so no program was made: ${detail}`,
      ErrorType.Error,
      this._workspace.lineSource(site?.uri ?? uri, site?.line ?? 0),
    );
  }

  offsetDebugMetadata(
    debugMetadata: DebugMetadata,
    lineNumberOffset: number,
    version: number,
  ): void {
    if (debugMetadata.sourceStartLineNumber == null) {
      debugMetadata.sourceStartLineNumber = debugMetadata.startLineNumber;
    }
    if (debugMetadata.sourceEndLineNumber == null) {
      debugMetadata.sourceEndLineNumber = debugMetadata.endLineNumber;
    }
    if (debugMetadata.version !== version) {
      debugMetadata.startLineNumber =
        debugMetadata.sourceStartLineNumber + lineNumberOffset;
      debugMetadata.endLineNumber =
        debugMetadata.sourceEndLineNumber + lineNumberOffset;
      debugMetadata.version = version;
    }
  }
}
