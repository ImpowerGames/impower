import type { Tree } from "@lezer/common";
import type { IFileHandler } from "../../inkjs/compiler/IFileHandler";
import type { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { IncludedFile } from "../../inkjs/compiler/Parser/ParsedHierarchy/IncludedFile";
import { MemoizedStatementNeeded, memoOf } from "../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { VariableAssignment as ParsedVariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { ChunkStore, DeclarationWarning, ProgramBuild, UnsupportedConstructSite } from "../../program/ChunkStore";
import { StatementFailure } from "../../program/ProgramEmitter";
import type { StatementRecord } from "../../program/programFlows";
import { ProgramResolver, type MemoCandidate } from "../../program/ProgramResolver";
import type { CapturedProgramAssets } from "../../program/programSceneAssets";
import type { ProgramTable } from "../../program/ProgramTable";
import { watchStatements, type StatementWatch } from "../../program/StatementWatch";
import type { DebugMetadata } from "../../runtime/DebugMetadata";
import type { SourceMetadata } from "../../runtime/Error";
import type { PreludeProvider } from "../builtins/preludeTypes";
import { stampOrigin } from "../diagnostics/compilerDiagnostics";
import { BLOCK_WALK, FLOW_RUNS, type PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { StatementMemoRetry, type StatementMemoEntry, type StatementMemoHost } from "../lower/memo";
import { hasLuauExtension } from "../syntax/parser";
import { debugFileName } from "../syntax/serialization";
import type { SparkdownCompilerConfig, SparkdownCompilerState } from "../types/configTypes";
import type { DeferredStoryDiagnostic, DiagnosticOrigin } from "../types/diagnosticTypes";
import type { File, SceneAssetCapture, SparkProgram } from "../types/programTypes";
import { DefineScopeRecord, type DefineScopeStats } from "./DefineScopeRecord";
import { FlowRunCache, type ChunkRecord, type FlowRun } from "./FlowRunCache";
import { IncludedWalkCache, type WalkOutput, type WalkSource } from "./IncludedWalkCache";
import { autoTerminateFlow, collectChunkRecords, processChunkRecord, type ChunkPassContext } from "./parseStoryWeave";
import { scopeDefineInstances } from "./scopeDefineInstances";
import { StatementMemoCoordinator } from "./StatementMemoCoordinator";
import { refusedAtTopLevel } from "../lower/weave/storyWeave";
import { buildDeferredStoryDiagnostics, makeDiagnosticHandler, reportBuiltinGlobalCollisions, reportUnreachableBranches, type StoryDiagnosticCallback } from "./storyDiagnostics";
import { StoryChunkBuilder } from "./StoryChunkBuilder";
import { SyntheticNameCanonicalizer } from "./SyntheticNameCanonicalizer";
import { unreachableBranches } from "./unreachableBranches";
import type { VariableFields, VariableLiterals } from "./variableLiterals";

export interface StoryWorkspaceHost {
  readonly config: SparkdownCompilerConfig;
  readonly filesEpoch: number;
  readonly documents: Pick<SparkdownDocumentRegistry, "get" | "has" | "tree" | "annotations" | "add" | "relowerCompilations">;
  allFiles(): Iterable<File>;
  ensurePreludeDocument(): void;
  resolveFile(rootUri: string, relativePath: string): string;
  projectScriptsOf(uri: string): string[];
  syncLayoutElementNames(scripts: readonly string[]): void;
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
  readonly passWork: PassWorkCounter;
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
  readonly contextContributions: readonly Record<string, any>[];
  readonly deferredDiagnostics: readonly DeferredStoryDiagnostic[];
  readonly unsupported?: UnsupportedConstructSite;
  readonly declarationWarnings: readonly DeclarationWarning[];
  readonly flowAssetAccum?: Map<string, SceneAssetCapture>;
  readonly capturedSceneAssets?: CapturedProgramAssets;
  readonly variableLiterals: VariableLiterals;
  readonly styleVariables: ReadonlyMap<string, VariableFields>;
  readonly censusEntries: string[];
}

interface AttemptContext {
  readonly commit: boolean;
  readonly passWork: PassWorkCounter;
  readonly onDiagnostic: StoryDiagnosticCallback;
  readonly previewUndo?: (() => void)[];
  readonly compilationIds: Set<object>;
  readonly defineScopeBlocks: object[];
  readonly chunkStoreChanges: Map<string, Array<[number, number]>>;
  readonly statementRecords: Map<object, StatementRecord>;
  readonly memoBlocks: Set<CompiledBlock>;
  readonly memoCandidates: Map<ParsedObject, MemoCandidate>;
  readonly nextFlowRuns: Map<object, FlowRun>;
  readonly contextContributions: Record<string, any>[];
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

type AttemptOutcome = {
  result: StoryAssembleResult & { memoBlocks: Set<CompiledBlock> };
  memoRetry?: StatementMemoRetry;
};

export class StoryAssembler {
  protected readonly _workspace: StoryWorkspaceHost;
  protected readonly _prelude: PreludeProvider;
  protected _profilerId?: string;
  protected _prevCompilationIds?: Set<object>;
  protected _cachedPreludeParsedStory?: Story;
  protected _preludeSparkle = new WeakMap<object, object>();
  protected _defineScope = new DefineScopeRecord();
  protected _scopedPrelude?: { story: Story; declarations: Set<ParsedObject> };
  protected _placedBy = new WeakMap<ParsedObject, object>();
  protected _programResolver?: ProgramResolver;
  protected _sparkleSpanOffset = new WeakMap<
    object,
    { line: number; from: number }
  >();
  protected _flowRuns = new FlowRunCache();
  protected _includedWalks = new IncludedWalkCache();
  protected _chunks = new StoryChunkBuilder();
  protected _memos = new StatementMemoCoordinator(() => this._chunks.chunkStore);
  protected _syntheticNames = new SyntheticNameCanonicalizer();

  constructor(workspace: StoryWorkspaceHost, prelude: PreludeProvider) {
    this._workspace = workspace;
    this._prelude = prelude;
  }

  get profilerId(): string | undefined { return this._profilerId; }
  set profilerId(value: string | undefined) { this._profilerId = value; }
  get memoHost(): StatementMemoHost { return this._memos.memoHost; }
  get defineScopeStats(): DefineScopeStats { return this._defineScope.stats; }
  get chunkStore(): ChunkStore | undefined { return this._chunks.chunkStore; }
  set chunkStore(value: ChunkStore | undefined) { this._chunks.chunkStore = value; }
  get _chunkStoreBlocks(): Set<object> | undefined { return this._chunks.chunkStoreBlocks; }
  set _chunkStoreBlocks(value: Set<object> | undefined) { this._chunks.chunkStoreBlocks = value; }
  get lastProgramBuild(): (ProgramBuild & { declarations: number; functions: number; walked: number }) | undefined {
    return this._chunks.lastProgramBuild;
  }
  get binaryTable(): ProgramTable { return this._chunks.binaryTable; }
  get programResolver(): ProgramResolver | undefined { return this._programResolver; }
  get capturedSceneAssets(): CapturedProgramAssets | undefined { return this._chunks.capturedSceneAssets; }
  get lastCapturedSceneAssets(): CapturedProgramAssets | undefined { return this._chunks.lastCapturedSceneAssets; }
  get renamedNamesLastRun(): readonly ParsedObject[] { return this._syntheticNames.renamedNamesLastRun; }
  get syntheticNamesLastRun(): ReadonlyMap<string, string> { return this._syntheticNames.syntheticNamesLastRun; }
  set disableFlowReuseNextCompile(value: boolean) { this._flowRuns.disableNextCompile = value; }

  invalidateResolver(): void { this._programResolver?.invalidate(); }
  maybeReseedBinaryTable(): void { this._chunks.maybeReseedBinaryTable(); }
  withMemosDisabled<T>(fn: () => T): T { return this._memos.withMemosDisabled(fn); }
  withProvisionalMemos<T>(fn: () => T): T { return this._memos.withProvisionalMemos(fn); }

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
          return this.withDeferredDiagnostics(result);
        }
        if (attempt >= 2) {
          console.error(memoRetry);
          return this.withDeferredDiagnostics({
            ...result,
            compileThrew: true,
            thrown: memoRetry,
          });
        }
        this.relowerMemos(memoRetry, attempt > 0, result.memoBlocks, previewUndo);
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

  protected withDeferredDiagnostics(
    result: StoryAssembleResult,
  ): StoryAssembleResult {
    const deferredDiagnostics = buildDeferredStoryDiagnostics({
      uri: result.uri,
      unsupported: result.unsupported,
      declarationWarnings: result.declarationWarnings,
      compileThrew: result.compileThrew,
      thrown: result.thrown,
      lineSource: (diagUri, line) => this._workspace.lineSource(diagUri, line),
    });
    return {
      ...result,
      contextContributions: result.contextContributions ?? [],
      deferredDiagnostics,
    };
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

  protected createFileHandler(
    uri: string,
    program: SparkProgram,
    state: SparkdownCompilerState,
  ): IFileHandler {
    const fileResolutionState = {
      currentParentUri: uri,
      runFiles: new Map<string, string>(),
    };
    state.fileResolutionState = fileResolutionState;
    return {
      ResolveInkFilename: (filename: string): string => {
        const filePath = this._workspace.resolveFile(
          fileResolutionState.currentParentUri,
          filename,
        );
        const doc = this._workspace.documents.get(filePath);
        if (doc) program.scripts[filePath] = doc.version;
        return filePath;
      },
      LoadInkFileContents: (fileUri: string): string =>
        this._workspace.documents.get(fileUri)?.getText() ?? "",
    };
  }

  protected assembleOnce(
    uri: string,
    program: SparkProgram,
    options: StoryAssembleOptions,
    attempt: number,
    previewUndo: (() => void)[] | undefined,
  ): AttemptOutcome {
    this._programResolver?.enterEpoch();
    const state: SparkdownCompilerState = {
      projectScripts: this._workspace.projectScriptsOf(uri),
    };
    this._workspace.syncLayoutElementNames([uri, ...state.projectScripts!]);
    for (const member of state.projectScripts!) {
      program.scripts[member] =
        this._workspace.documents.get(member)?.version ?? -1;
    }
    const onDiagnostic = makeDiagnosticHandler(uri, program);
    const fileHandler = this.createFileHandler(uri, program, state);
    if (this._workspace.config.useBuiltinsPrelude) {
      this.mergePreludeSparkle(program);
    }
    const { disableReuse, flowReuseDisabled } = this._flowRuns.beginAttempt(
      uri,
      this._workspace.filesEpoch,
      options.commit,
    );
    if (options.commit && flowReuseDisabled) this._includedWalks.clear();
    const ctx: AttemptContext = {
      commit: options.commit,
      passWork: options.passWork,
      onDiagnostic,
      previewUndo,
      compilationIds: new Set(),
      defineScopeBlocks: [],
      chunkStoreChanges: new Map(),
      statementRecords: new Map(),
      memoBlocks: new Set(),
      memoCandidates: new Map(),
      nextFlowRuns: new Map(),
      contextContributions: [],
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
    return this.executeAssemblyAttempt(
      uri,
      program,
      state,
      fileHandler,
      ctx,
      disableReuse,
    );
  }

  protected executeAssemblyAttempt(
    uri: string,
    program: SparkProgram,
    state: SparkdownCompilerState,
    fileHandler: IFileHandler,
    ctx: AttemptContext,
    disableReuse: boolean,
  ): AttemptOutcome {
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
        ctx,
        story,
      );
      enter("resolve");
      profile("end", this._profilerId, "ink/parse", uri);
      this.scopeStoryDefines(parsedStory, uri, ctx);
      const watch = this._chunks.chunkStore?.watch;
      if (ctx.attempt === 0) watch?.changed.clear();
      restoreWatch = watchStatements(watch ?? null);
      const tables = this.resolveAndCheckStory(
        parsedStory,
        uri,
        program,
        story,
        ctx,
        enter,
      );
      watchStatements(restoreWatch ?? null);
      restoreWatch = undefined;
      const emitted = this.emitAndCaptureChunks(
        parsedStory,
        tables,
        program,
        state,
        uri,
        ctx,
        enter,
      );
      if (ctx.commit) {
        this._prevCompilationIds = ctx.compilationIds;
        this._flowRuns.commitRuns(ctx.nextFlowRuns, uri, this._workspace.filesEpoch);
      }
      stampOrigin(program, phase);
      return {
        result: this.buildAttemptResult({
          uri,
          program,
          state,
          story,
          produced: !!state.produced,
          compileThrew: false,
          thrown: undefined,
          ctx,
          flowAssetAccum: emitted.flowAssetAccum,
          capturedSceneAssets: emitted.capturedSceneAssets,
        }),
      };
    } catch (e) {
      stampOrigin(program, phase);
      if (restoreWatch !== undefined) watchStatements(restoreWatch);
      return this.handleAttemptError({
        error: e,
        uri,
        program,
        state,
        story,
        ctx,
        disableReuse,
        failedPhase: phase,
      });
    }
  }

  protected handleAttemptError(params: {
    error: unknown;
    uri: string;
    program: SparkProgram;
    state: SparkdownCompilerState;
    story: boolean;
    ctx: AttemptContext;
    disableReuse: boolean;
    failedPhase: DiagnosticOrigin;
  }): AttemptOutcome {
    const { error, uri, program, state, story, ctx, disableReuse, failedPhase } = params;
    for (const p of [
      "ink/parse",
      "scopeDefineInstances",
      "ink/canonicalizeSyntheticNames",
      "program/resolve",
      "program/chunks",
    ]) {
      profile("end", this._profilerId, p, uri);
    }
    const memoRetry =
      error instanceof MemoizedStatementNeeded
        ? new StatementMemoRetry(
            [memoOf(error.statement) as StatementMemoEntry],
            error.message,
          )
        : error instanceof StatementMemoRetry
          ? error
          : undefined;
    const result = this.buildAttemptResult({
      uri,
      program,
      state,
      story,
      produced: false,
      compileThrew: true,
      thrown: error,
      ctx,
      flowAssetAccum: undefined,
      capturedSceneAssets: undefined,
    });
    if (memoRetry) {
      this._flowRuns.restoreDisableFlag(disableReuse, ctx.commit);
      return { result, memoRetry };
    }
    console.error(error instanceof StatementFailure ? error.error : error);
    if (failedPhase === "chunks" && !ctx.flowReuseDisabled) {
      this._flowRuns.restoreDisableFlag(disableReuse, ctx.commit);
    } else {
      this._flowRuns.resetOnCompileError(ctx.commit);
    }
    return { result };
  }

  protected scopeStoryDefines(
    parsedStory: Story,
    uri: string,
    ctx: AttemptContext,
  ): void {
    profile("start", this._profilerId, "scopeDefineInstances", uri);
    let preludeVAs = new Set<ParsedObject>();
    const preludeStory = this._cachedPreludeParsedStory;
    ctx.renamedNames = this._syntheticNames.seedRenamedNames();
    if (preludeStory && this._workspace.documents.has(this._prelude.uri)) {
      if (this._scopedPrelude?.story === preludeStory) {
        preludeVAs = this._scopedPrelude.declarations;
      } else {
        scopeDefineInstances([preludeStory], {
          collect: preludeVAs,
          renamed: ctx.renamedNames,
        });
        this._scopedPrelude = { story: preludeStory, declarations: preludeVAs };
      }
    }
    const userVAs = this._defineScope.scope(
      ctx.defineScopeBlocks,
      ctx.renamedNames,
      ctx.previewUndo
        ? {
            undo: ctx.previewUndo,
            rolledBack: () => this._syntheticNames.rolledBackNames,
          }
        : undefined,
    );
    if (DefineScopeRecord.verify) {
      DefineScopeRecord.check(parsedStory, userVAs, preludeVAs);
    }
    this.applyBuiltinOverrides(preludeVAs);
    profile("end", this._profilerId, "scopeDefineInstances", uri);
  }

  protected resolveAndCheckStory(
    parsedStory: Story,
    uri: string,
    program: SparkProgram,
    story: boolean,
    ctx: AttemptContext,
    enter: (next: DiagnosticOrigin) => void,
  ) {
    profile("start", this._profilerId, "ink/canonicalizeSyntheticNames", uri);
    this._syntheticNames.canonicalize(
      parsedStory,
      ctx.commit,
      ctx.renamedNames,
      ctx.previewUndo,
    );
    profile("end", this._profilerId, "ink/canonicalizeSyntheticNames", uri);
    this._memos.dropNumberedMemos(ctx.memoCandidates, (obj) =>
      this._syntheticNames.isSynthFree(obj),
    );
    const usePreludeGlobals =
      this._workspace.config.useBuiltinsPrelude !== false &&
      !this._workspace.config.seedBuiltinsIntoStory;
    if (usePreludeGlobals) {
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
        carriedMemos: (blocks) =>
          this._memos.noteCarriedMemos({
            blocks,
            statementRecords: ctx.statementRecords,
            prevCompilationIds: this._prevCompilationIds,
            memoCandidates: ctx.memoCandidates,
            isSynthFree: (obj) => this._syntheticNames.isSynthFree(obj),
          }),
      },
      (message, type, source, detail) =>
        ctx.onDiagnostic(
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
    this._syntheticNames.commitRenamedNames(ctx.renamedNames);
    enter("unreachable-branches");
    if (reachability) {
      reportUnreachableBranches(
        reachability.unreached,
        (scriptUri) => this._workspace.documents.get(scriptUri),
        (scriptUri) => this._workspace.flowEndsOf(scriptUri),
        ctx.onDiagnostic,
      );
    }
    enter("builtin-global-collisions");
    if (usePreludeGlobals) {
      reportBuiltinGlobalCollisions(
        parsedStory,
        this._prelude.globalNames(),
        program,
        uri,
      );
    }
    return tables;
  }

  protected emitAndCaptureChunks(
    parsedStory: Story,
    tables: ReturnType<ProgramResolver["resolve"]>,
    program: SparkProgram,
    state: SparkdownCompilerState,
    uri: string,
    ctx: AttemptContext,
    enter: (next: DiagnosticOrigin) => void,
  ) {
    enter("chunks");
    let outcome: ReturnType<StoryChunkBuilder["buildProgramChunks"]>;
    try {
      outcome = this._chunks.buildProgramChunks({
        parsedStory,
        tables,
        program,
        uri,
        preludeUri: this._prelude.uri,
        uriPathsAsWritten: this._workspace.config.uriPathsAsWritten,
        commit: ctx.commit,
        profilerId: this._profilerId,
        documents: this._workspace.documents,
        flowEndsOf: (scriptUri) => this._workspace.flowEndsOf(scriptUri),
        blockOf: (obj) => this._placedBy.get(obj),
        record: (block) =>
          ctx.statementRecords.get(block) ??
          this._memos.preludeStatementRecords.get(block),
        compilationIds: ctx.compilationIds,
        chunkStoreChanges: ctx.chunkStoreChanges,
        runFiles: state.fileResolutionState?.runFiles ?? new Map(),
        onCommitted: () => {
          this._memos.completeMemos(
            this._programResolver,
            this._chunks.chunkStore,
            ctx.memoCandidates,
          );
          this._programResolver?.committed();
        },
        onMaybeReseed: () => this.maybeReseedBinaryTable(),
      });
    } finally {
      ctx.declarationWarnings = this._chunks.lastDeclarationWarnings;
    }
    ctx.unsupported = outcome.unsupported;
    ctx.variableLiterals = outcome.variableLiterals;
    ctx.styleVariables = outcome.styleVariables;
    if (!outcome.produced) {
      ctx.passWork.pass("sceneAssetTexts", "keys");
      ctx.passWork.pass("sceneAssetCaptures", "keys");
      return { capturedSceneAssets: undefined, flowAssetAccum: undefined };
    }
    state.produced = true;
    state.structDefinitions = program.chunks!.tables?.structDefinitions ?? {};
    return this._chunks.captureSceneAssets(program, ctx.commit, ctx.passWork);
  }

  protected buildAttemptResult(params: {
    uri: string;
    program: SparkProgram;
    state: SparkdownCompilerState;
    story: boolean;
    produced: boolean;
    compileThrew: boolean;
    thrown: unknown;
    ctx: AttemptContext;
    flowAssetAccum: Map<string, SceneAssetCapture> | undefined;
    capturedSceneAssets: CapturedProgramAssets | undefined;
  }): StoryAssembleResult & { memoBlocks: Set<CompiledBlock> } {
    const {
      uri,
      program,
      state,
      story,
      produced,
      compileThrew,
      thrown,
      ctx,
      flowAssetAccum,
      capturedSceneAssets,
    } = params;
    return {
      uri,
      program,
      state,
      story,
      produced,
      compileThrew,
      thrown,
      changeHazard: ctx.changeHazard,
      contextContributions: ctx.contextContributions,
      deferredDiagnostics: [],
      unsupported: ctx.unsupported,
      declarationWarnings: ctx.declarationWarnings,
      flowAssetAccum,
      capturedSceneAssets,
      variableLiterals: ctx.variableLiterals,
      styleVariables: ctx.styleVariables,
      censusEntries: ctx.censusEntries,
      memoBlocks: ctx.memoBlocks,
    };
  }

  protected createChunkPassContext(params: {
    uri: string;
    fileHandler: IFileHandler;
    state: SparkdownCompilerState;
    program: SparkProgram;
    ctx: AttemptContext;
    declarationOnly: boolean;
    chunkRecords: readonly ChunkRecord[];
  }): ChunkPassContext {
    const { uri, fileHandler, state, program, ctx, declarationOnly, chunkRecords } = params;
    const document = this._workspace.documents.get(uri);
    const fileName = debugFileName(uri);
    const tree = declarationOnly ? this._workspace.documents.tree(uri) : undefined;
    const topLevel =
      tree && document
        ? this._workspace.topLevelStatementsOf(uri, tree, document, ctx.passWork)
        : undefined;
    return {
      uri,
      fileName,
      preludeUri: this._prelude.uri,
      uriPathsAsWritten: this._workspace.config.uriPathsAsWritten,
      document,
      documents: this._workspace.documents,
      allFiles: () => this._workspace.allFiles(),
      projectLuauFilesOf: (scriptUri) => this._workspace.projectLuauFilesOf(scriptUri),
      fileHandler,
      state,
      program,
      commit: ctx.commit,
      injectingPrelude: ctx.injectingPrelude,
      flowReuseDisabled: ctx.flowReuseDisabled,
      onDiagnostic: ctx.onDiagnostic,
      previewUndo: ctx.previewUndo,
      restampParams: {
        uri,
        fileName,
        version: document?.version ?? 0,
        previewUndo: ctx.previewUndo,
        offsetDebugMetadata: (dm, offset, ver) => this.offsetDebugMetadata(dm, offset, ver),
      },
      chunkRecords,
      topLevel,
      refused: (rec) => refusedAtTopLevel(topLevel?.get(rec.from), rec.block.content),
      sceneResumes: this._workspace.sceneResumesOf(uri, ctx.passWork),
      reportedByFastTier: declarationOnly && !this._workspace.config.skipValidation,
      prevCompilationIds: this._prevCompilationIds,
      compilationIds: ctx.compilationIds,
      defineScopeBlocks: ctx.defineScopeBlocks,
      chunkStoreChanges: ctx.chunkStoreChanges,
      statementRecords: ctx.statementRecords,
      memoBlocks: ctx.memoBlocks,
      memoCandidates: ctx.memoCandidates,
      nextFlowRuns: ctx.nextFlowRuns,
      contextContributions: ctx.contextContributions,
      reuseSkipBlocks: new Set<object>(),
      runsByFlow: new Map<ParsedObject, FlowRun>(),
      blockWalk: ctx.passWork.pass(BLOCK_WALK, "statements"),
      flowRunsWork: ctx.passWork.pass(FLOW_RUNS, "flow runs"),
      topLevelIncludedFileObjs: [],
      topLevelFlowBaseObjs: [],
      bindingEvaluators: new Map<string, FlowBase>(),
      supersededEvaluators: new Set<FlowBase>(),
      topLevelWeaveObjs: [],
      topLevelContent: [],
      placedBy: this._placedBy,
      sparkleSpanOffset: this._sparkleSpanOffset,
      flowRuns: this._flowRuns,
      memos: this._memos,
      hasChunkBlock: (block) => this._chunks.hasBlock(block),
      isUnchangedChunkBlock: (block) => this._chunks.isUnchangedBlock(block),
      invalidateResolver: () => this._programResolver?.invalidate(),
      parseVirtualDocument: (virtualUri) =>
        this.parseIncrementally(virtualUri, fileHandler, true, state, program, ctx),
    };
  }

  parseIncrementally(
    uri: string,
    fileHandler: IFileHandler,
    isInclude: boolean,
    state: SparkdownCompilerState,
    program: SparkProgram,
    ctx: AttemptContext,
    declarationOnly = false,
  ): Story {
    const preludeIncluded: IncludedFile[] = [];
    if (
      !isInclude &&
      this._workspace.config.seedBuiltinsIntoStory &&
      this._workspace.config.useBuiltinsPrelude
    ) {
      preludeIncluded.push(
        new IncludedFile(this.ensurePreludeStory(fileHandler, state, program, ctx)),
      );
    }
    const source = isInclude && !ctx.injectingPrelude ? this.includedWalkSource(uri, declarationOnly) : undefined;
    const output: WalkOutput = { ...ctx, uri, program };
    const reused =
      source && !ctx.flowReuseDisabled
        ? this._includedWalks.reuse(output, source, (block) => this.isCarriedBlock(block))
        : undefined;
    if (reused) {
      ctx.passWork.pass(BLOCK_WALK, "statements").reused += reused.records;
      ctx.passWork.pass(FLOW_RUNS, "flow runs").reused += reused.flowRuns;
      return reused.story;
    }
    const start = this._includedWalks.begin(output);
    const chunkRecords = collectChunkRecords(
      this._workspace.documents.annotations(uri),
    );
    if (
      this._flowRuns.scanChunksForCensus({
        uri,
        chunkRecords,
        injectingPrelude: ctx.injectingPrelude,
        prevCompilationIds: this._prevCompilationIds,
        censusEntries: ctx.censusEntries,
      })
    ) {
      ctx.changeHazard = true;
    }
    const passCtx = this.createChunkPassContext({
      uri,
      fileHandler,
      state,
      program,
      ctx,
      declarationOnly,
      chunkRecords,
    });
    passCtx.topLevelIncludedFileObjs.push(...preludeIncluded);
    for (let chunkIdx = 0; chunkIdx < chunkRecords.length; chunkIdx++) {
      processChunkRecord(passCtx, chunkRecords[chunkIdx]!, chunkIdx);
    }
    const projectFileObjs: IncludedFile[] = [];
    if (!isInclude) {
      for (const member of state.projectScripts ?? []) {
        projectFileObjs.push(
          new IncludedFile(
            this.parseIncrementally(member, fileHandler, true, state, program, ctx, true),
          ),
        );
      }
    }
    const topLevelFlows =
      passCtx.supersededEvaluators.size > 0
        ? passCtx.topLevelFlowBaseObjs.filter((flow) => !passCtx.supersededEvaluators.has(flow))
        : passCtx.topLevelFlowBaseObjs;
    for (const flow of topLevelFlows) autoTerminateFlow(flow);
    const parsedStory = new Story(
      [
        ...passCtx.topLevelIncludedFileObjs,
        ...passCtx.topLevelWeaveObjs.flatMap((w) => w.content),
        ...projectFileObjs,
        ...topLevelFlows,
      ],
      isInclude,
    );
    if (source && ctx.commit) {
      this._includedWalks.keep(output, start, source, chunkRecords, parsedStory, this._flowRuns);
    }
    return parsedStory;
  }

  protected includedWalkSource(uri: string, declarationOnly: boolean): WalkSource {
    const { documents, config } = this._workspace;
    return {
      compilations: documents.annotations(uri).compilations,
      tree: documents.tree(uri),
      version: documents.get(uri)?.version,
      declarationOnly,
      skipValidation: !!config.skipValidation,
    };
  }

  protected isCarriedBlock(block: object): boolean {
    return !!this._prevCompilationIds?.has(block) && this._chunks.isUnchangedBlock(block);
  }

  protected ensurePreludeStory(
    fileHandler: IFileHandler,
    state: SparkdownCompilerState,
    program: SparkProgram,
    ctx: AttemptContext,
  ): Story {
    if (this._cachedPreludeParsedStory) return this._cachedPreludeParsedStory;
    this._workspace.ensurePreludeDocument();
    const wasInjecting = ctx.injectingPrelude;
    ctx.injectingPrelude = true;
    try {
      this._cachedPreludeParsedStory = this.parseIncrementally(
        this._prelude.uri,
        fileHandler,
        true,
        state,
        program,
        ctx,
      );
    } finally {
      ctx.injectingPrelude = wasInjecting;
    }
    return this._cachedPreludeParsedStory;
  }

  protected relowerMemos(
    retry: StatementMemoRetry,
    all: boolean,
    memoBlocks: ReadonlySet<CompiledBlock>,
    previewUndo?: (() => void)[],
  ): void {
    this._memos.relowerMemos(
      retry,
      all,
      memoBlocks,
      this._workspace.documents,
      previewUndo,
    );
  }

  protected applyBuiltinOverrides(preludeVAs: ReadonlySet<ParsedObject>): void {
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
        for (const [name, tree] of Object.entries(trees) as [string, object][]) {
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
