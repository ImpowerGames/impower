import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import { ProjectValidationRunner } from "./validators/ProjectValidationRunner";
import { CompilerWorkspace } from "./workspace/CompilerWorkspace";
import { ChunkStore } from "../program/ChunkStore";
import type { ProgramRoot } from "../program/ProgramRoot";
import { rootChanges } from "../program/rootChanges";
import { IncrementalContextBuilder } from "./context/IncrementalContextBuilder";
import { buildDefinesContext, readProgramDefine } from "./context/buildContextFromStory";
import { inheritDefaults } from "./context/inheritDefaults";
import { inheritDefaults as inheritBuiltinDefaults } from "./builtins/builtinStructs";
import { DefinitionInspectorService } from "./inspector/DefinitionInspectorService";
import type { DefinitionInspection } from "./inspector/definitionInspectionTypes";
import { StoryAssembler } from "./story/StoryAssembler";
import { SYNTH_TYPE, type DefinitionEditResult, type InspectSynthParams, type InspectSynthResponse, type TypedDefinitionResolver } from "./types/inspectionTypes";
import type { ProgramChangeSummary, SparkProgram } from "./types/programTypes";
import type { SparkdownCompilerConfig } from "./types/configTypes";
import { getContextEntry } from "./syntax/contextEntries";
import { invertContentChanges } from "./workspace/invertContentChanges";
import { profile } from "./diagnostics/profile";
import { ProgramValidationStage } from "./validators/opaque/ProgramValidationStage";
import { declaredGlobalNames, lintBuiltinNames, PRELUDE_PROVIDER, setPreludeCompilerFactory } from "./builtins/builtinsPrelude";
import { type AddCompilerFileParams, type RemoveCompilerFileParams, RemovedCompilerFileMessage, type RemovedCompilerFileParams, type SelectCompilerDocumentParams, SelectedCompilerDocumentMessage, type SelectedCompilerDocumentParams, type UpdateCompilerDocumentParams, type UpdateCompilerFileParams } from "./messages/lifecycleMessages";
import { CompiledProgramMessage, type CompiledProgramParams, type CompileProgramParams, type PreviewCompileProgramParams, type PreviewCompileProgramResult } from "./messages/compilationMessages";
import type { EditDefinitionParams, InspectDefinitionParams, InspectDefinitionResponse } from "./messages/inspectionMessages";

export { declaredGlobalNames, lintBuiltinNames };

export type SparkdownCompilerEvents = {
  "compiler/didCompile": (params: CompiledProgramParams & { produced: boolean }) => void;
  "compiler/didSelect": (params: SelectedCompilerDocumentParams) => void;
  "compiler/didRemove": (params: RemovedCompilerFileParams) => void;
  "compiler/didPreviewCompile": (params: PreviewCompileProgramParams & { program: SparkProgram; produced: boolean }) => void;
};

export class SparkdownCompiler {
  protected _profilerId?: string;
  protected _runner = new ProjectValidationRunner();
  protected _workspace = new CompilerWorkspace(PRELUDE_PROVIDER, this._runner.work);
  protected _context = new IncrementalContextBuilder();
  protected _story = new StoryAssembler(this._workspace.createStoryHost(), PRELUDE_PROVIDER);
  protected _validation = new ProgramValidationStage(this.createValidationHost(), this._runner);
  protected _inspector = new DefinitionInspectorService(this._workspace.createInspectorHost());

  protected _changeSequence = 0;
  protected _lastChangeId?: number;
  protected _lastChangeRoot?: ProgramRoot;
  protected _changeHazard = false;
  protected _editedFrom = new Map<string, number>();
  protected _changeFilesEpoch = -1;
  protected _lastCompileResult?: {
    uri: string;
    scripts: Record<string, number>;
    filesEpoch: number;
    program: SparkProgram;
    produced: boolean;
  };
  protected _canonical?: { uri: string; scripts: Record<string, number> };
  protected _previewedSinceCanonical = false;
  protected _lastPreviewVersion = 0;

  protected _events: { [K in keyof SparkdownCompilerEvents]: Set<SparkdownCompilerEvents[K]> } = {
    "compiler/didCompile": new Set(),
    "compiler/didSelect": new Set(),
    "compiler/didRemove": new Set(),
    "compiler/didPreviewCompile": new Set(),
  };

  get profilerId() { return this._profilerId; }
  set profilerId(value: string | undefined) {
    this._profilerId = value;
    this._workspace.profilerId = value;
    this._story.profilerId = value;
    this._validation.profilerId = value;
  }
  get config() { return this._workspace.config; }
  get documents() { return this._workspace.documents; }
  get files() { return this._workspace.files; }
  get contextBaseBuilds() { return this._context.baseBuilds; }
  get morphWorkStats() { return this._validation.morphWorkStats; }
  get validationWorkStats() { return this._runner.work.reading(); }
  get validationRunner() { return this._runner; }
  get defineScopeStats() { return this._story.defineScopeStats; }
  get lastProgramBuild() { return this._story.lastProgramBuild; }
  get chunkStore() { return this._story.chunkStore; }
  get programResolver() { return this._story.programResolver; }
  get typecheckStats() { return this._validation.typecheckStats; }

  addEventListener<K extends keyof SparkdownCompilerEvents>(event: K, listener: SparkdownCompilerEvents[K]) {
    this._events[event].add(listener);
  }
  removeEventListener<K extends keyof SparkdownCompilerEvents>(event: K, listener: SparkdownCompilerEvents[K]) {
    this._events[event].delete(listener);
  }

  configure(config: SparkdownCompilerConfig) {
    return this._workspace.configure(config, {
      statementMemo: this._story.memoHost,
      onInvalidate: () => this._story.invalidateResolver(),
      onRelowerAll: () => this._story.withMemosDisabled(() => this._workspace.relowerAllCompilations()),
      onResetDocument: (uri) => this._inspector.resetDocument(uri),
    });
  }

  builtinGlobalNames(): string[] { return this._workspace.builtinGlobalNames(); }
  builtinTypeNames(): string[] { return this._workspace.builtinTypeNames(); }
  flowEndsOf(uri: string) { return this._workspace.flowEndsOf(uri); }
  sceneSpansOf(uri: string, ends: readonly (readonly [number, number])[]) { return this._workspace.sceneSpansOf(uri, ends); }
  uiSpansOf(uri: string) { return this._workspace.uiSpansOf(uri); }
  structureOf(uri: string) { return this._workspace.structureOf(uri); }
  memoStats(uri: string) { return this._workspace.memoStats(uri); }
  resolveFile(rootUri: string, relativePath: string) { return this._workspace.resolveFile(rootUri, relativePath); }

  addFile(params: AddCompilerFileParams) {
    this._inspector.resetDocument(params.file.uri);
    return this._workspace.addFile(params);
  }
  updateFile(params: UpdateCompilerFileParams) {
    const { changedText, result } = this._workspace.updateFile(params);
    if (changedText) this._inspector.resetDocument(params.file.uri);
    return result;
  }
  updateDocument(params: UpdateCompilerDocumentParams) {
    const { applied, unchanged } = this._workspace.updateDocument(params);
    if (applied && !unchanged) {
      this.noteDocumentEdits(params.textDocument.uri, params.contentChanges);
      this._inspector.mapDocumentChanges(params.textDocument.uri, params.contentChanges);
    }
    return applied;
  }
  removeFile(params: RemoveCompilerFileParams) {
    this._inspector.resetDocument(params.file.uri);
    const removed = this._workspace.removeFile(params);
    this._events[RemovedCompilerFileMessage.method].forEach((l) => l?.({ textDocument: { uri: params.file.uri } }));
    return removed;
  }

  isProgramOutdated(): boolean {
    const canonical = this._canonical;
    if (!canonical) return false;
    return !Object.entries(canonical.scripts).every(
      ([scriptUri, version]) => this.documents.get(scriptUri)?.version === version,
    );
  }

  registerDefinitionInspection(type: string, inspection: DefinitionInspection): () => void {
    return this._inspector.registerInspection(type, inspection);
  }
  inspectDefinition(params: InspectDefinitionParams, programs: Iterable<SparkProgram>, resolve: TypedDefinitionResolver): InspectDefinitionResponse {
    return this._inspector.inspectDefinition(params, programs, resolve);
  }
  inspectSynth(params: InspectSynthParams, programs: Iterable<SparkProgram>, resolve: (program: SparkProgram, binding: string) => Record<string, unknown> | undefined): InspectSynthResponse {
    return this._inspector.inspectSynth(params, programs, resolve);
  }
  editDefinition(params: EditDefinitionParams): DefinitionEditResult {
    return this._inspector.editDefinition(params);
  }

  selectDocument(params: SelectCompilerDocumentParams) {
    if (this._previewedSinceCanonical && this._canonical && !this.isProgramOutdated()) {
      this.compile({ textDocument: { uri: this._canonical.uri } });
    }
    params.programOutdated = this.isProgramOutdated();
    this._events[SelectedCompilerDocumentMessage.method].forEach((l) => l?.(params));
    return params;
  }

  compile(params: CompileProgramParams) {
    const result: { textDocument: { uri: string; version: number }; program: SparkProgram; produced?: boolean } =
      this.compilePipeline(params, true);
    result.produced = !!result.produced;
    const event = result as typeof result & { produced: boolean };
    this._canonical = this._lastCompileResult
      ? { uri: this._lastCompileResult.uri, scripts: this._lastCompileResult.scripts }
      : undefined;
    this._previewedSinceCanonical = false;
    this._events[CompiledProgramMessage.method].forEach((l) => l?.(event));
    delete result.produced;
    return result;
  }

  previewCompile(params: PreviewCompileProgramParams): PreviewCompileProgramResult {
    const { textDocument, contentChanges, root, startFrom } = params;
    const document = this.documents.get(textDocument.uri);
    if (!document || document.version !== textDocument.version) {
      return { textDocument, outdated: true };
    }
    const snapshot = this._workspace.snapshotForPreview(textDocument.uri, contentChanges);
    const previewVersion = --this._lastPreviewVersion;
    let applied = false;
    let compiled: ReturnType<SparkdownCompiler["compilePipeline"]>;
    const passWork = this._runner.work.swap(new Map());
    try {
      compiled = this._story.withProvisionalMemos(() => {
        applied = this.documents.update({
          textDocument: { uri: textDocument.uri, version: previewVersion },
          contentChanges,
        });
        if (applied) this.noteDocumentEdits(textDocument.uri, contentChanges);
        let next = this.compilePipeline({ textDocument: root, startFrom }, false);
        if (next.program.scripts[textDocument.uri] == null) {
          next = this.compilePipeline({ textDocument, startFrom }, false);
        }
        return next;
      });
    } finally {
      this._runner.work.swap(passWork);
      profile("start", this._profilerId, "previewRollback", textDocument.uri);
      if (snapshot) this._workspace.restorePreviewSnapshot(snapshot);
      profile("end", this._profilerId, "previewRollback", textDocument.uri);
      if (applied) {
        this.noteDocumentEdits(textDocument.uri, invertContentChanges(document.getText(), contentChanges));
        this._previewedSinceCanonical = true;
      }
    }
    const event = { ...params, program: compiled.program, produced: compiled.produced };
    this._events["compiler/didPreviewCompile"].forEach((l) => l?.(event));
    return { textDocument, program: compiled.program, checkpoint: event.checkpoint, simulationFailure: event.simulationFailure };
  }

  protected compilePipeline(params: CompileProgramParams, commit: boolean) {
    const uri = params.textDocument.uri;
    const startFrom = params.startFrom;
    const cached = commit ? this._lastCompileResult : undefined;
    if (
      cached &&
      cached.uri === uri &&
      cached.filesEpoch === this._workspace.filesEpoch &&
      Object.entries(cached.scripts).every(([scriptUri, version]) => this.documents.get(scriptUri)?.version === version)
    ) {
      cached.program.startFrom = startFrom ?? this.config.startFrom;
      cached.program.changes = this.stampChangeSummary(!this._changeHazard, cached.program.chunks);
      return { textDocument: { uri, version: this.documents.get(uri)?.version ?? -1 }, program: cached.program, produced: cached.produced };
    }

    this._runner.work.begin();
    const program: SparkProgram = {
      uri,
      scripts: { [uri]: this.documents.get(uri)?.version ?? -1 },
      files: {},
      filesEpoch: this._workspace.filesEpoch,
    };
    const frontMatter = this._workspace.frontMatterOf(uri);
    if (frontMatter) program.frontMatter = frontMatter;

    const assembly = this._story.assemble(uri, program, {
      commit,
      lastCanonicalUri: this._lastCompileResult?.uri,
      lastCanonicalFilesEpoch: this._lastCompileResult?.filesEpoch,
      passWork: this._runner.work,
      onContextReset: () => this._context.begin(),
      onContextContribution: (contribution) => this._context.contribute(contribution),
    });
    if (commit) this._changeHazard = assembly.changeHazard;

    this._validation.run({
      program,
      commit,
      story: assembly.story,
      compileThrew: assembly.compileThrew,
      projectScripts: assembly.state.projectScripts ?? [],
      flowAssetAccum: assembly.flowAssetAccum,
      capturedFlowUris: assembly.capturedSceneAssets?.flows,
      variableLiterals: assembly.variableLiterals,
      styleVariables: assembly.styleVariables,
      censusEntries: assembly.censusEntries,
      populateFiles: () => this._workspace.populateFiles(program, commit),
      warnSharedLuauNames: () => this._workspace.warnSharedLuauNames(program, commit),
      populateDeclarationLocations: () => this._workspace.populateDeclarationLocations(program),
      buildContext: () => this.buildProgramContext(assembly.state.structDefinitions, program, commit),
    });

    this._story.finalizeDiagnostics(assembly);
    if (this.config.workspace !== undefined) program.workspace = this.config.workspace;
    program.startFrom = startFrom ?? this.config.startFrom;
    program.changes = this.stampChangeSummary(false, program.chunks);
    if (commit) {
      this._lastCompileResult = assembly.compileThrew
        ? undefined
        : { uri, scripts: { ...program.scripts }, filesEpoch: this._workspace.filesEpoch, program, produced: assembly.produced };
    }
    return { textDocument: { uri, version: this.documents.get(uri)!.version }, program, produced: assembly.produced };
  }

  protected buildProgramContext(definitions: Record<string, any> | undefined, program: SparkProgram, commit: boolean) {
    const built = this._context.build(this._workspace.contextSources(definitions, program), {
      commit,
      work: this._runner.work.pass("buildContext", "keys"),
      implicitWork: this._runner.work.pass("populateImplicitDefs", "marks"),
      implicitTableWork: this._runner.work.pass("implicitTables", "keys"),
      profilerId: this._profilerId,
    });
    program.context = built.context;
    program.contextRevision = built.revision;
    profile("start", this._profilerId, "contextDiagnosticsReplay", program.uri);
    for (const [diagnosticUri, diagnostics] of Object.entries(built.diagnostics)) {
      if (diagnostics.length > 0) ((program.diagnostics ??= {})[diagnosticUri] ??= []).push(...diagnostics);
    }
    profile("end", this._profilerId, "contextDiagnosticsReplay", program.uri);
  }

  protected noteDocumentEdits(uri: string, contentChanges: readonly TextDocumentContentChangeEvent[]) {
    for (const change of contentChanges) {
      const line = Math.max(0, "range" in change ? change.range.start.line : 0);
      const previous = this._editedFrom.get(uri);
      if (previous == null || line < previous) this._editedFrom.set(uri, line);
    }
  }

  protected stampChangeSummary(confined: boolean, root?: ProgramRoot): ProgramChangeSummary {
    const changedFrom: { [uri: string]: number } = {};
    for (const [uri, line] of this._editedFrom) {
      const at = Math.max(0, line);
      const previous = changedFrom[uri];
      if (previous == null || at < previous) changedFrom[uri] = at;
    }
    const summary: ProgramChangeSummary = {
      id: ++this._changeSequence,
      since: this._lastChangeId,
      changedFrom,
      confined: confined && this._workspace.filesEpoch === this._changeFilesEpoch,
    };
    if (root) {
      const before = this._lastChangeId !== undefined ? this._lastChangeRoot : undefined;
      const build = this._story.chunkStore?.lastBuild;
      profile("start", this._profilerId, "program/changes");
      summary.chunks = rootChanges(before, root, build);
      profile("end", this._profilerId, "program/changes");
      if (ChunkStore.verifyBuilds && build?.root === root) {
        const whole = JSON.stringify(rootChanges(before, root));
        if (JSON.stringify(summary.chunks) !== whole) {
          throw new Error(`ChunkStore.verifyBuilds: the change summary ${JSON.stringify(summary.chunks)} is not the whole-root comparison's ${whole}`);
        }
      }
    }
    this._lastChangeRoot = root;
    this._lastChangeId = summary.id;
    this._changeFilesEpoch = this._workspace.filesEpoch;
    this._editedFrom.clear();
    this._changeHazard = false;
    return summary;
  }

  protected createValidationHost() {
    const compiler = this;
    const workspace = this._workspace;
    return {
      get documents() { return workspace.documents; },
      get config() { return workspace.config; },
      get preludeUri() { return workspace.preludeUri; },
      inherit: (base: any, override: any) => inheritDefaults(base, override),
      lintBuiltinNames,
      displayScriptPath: (scriptUri: string, mainUri: string) => workspace.displayScriptPath(scriptUri, mainUri),
      scriptFacts: (uri: string) => workspace.scriptFacts(uri),
      loweredStatements: (uri: string) => workspace.loweredStatements(uri),
      projectPlace: (scripts: readonly string[]) => workspace.projectPlace(scripts),
      declaredParentTypes: (program: SparkProgram) => workspace.declaredParentTypes(program),
      authoredContext: (program: SparkProgram) => compiler._context.authored(program.context) ?? program.context,
      implicitAdded: (program: SparkProgram) => compiler._context.implicitAdded(program.context),
      validateSynthFields: (program: SparkProgram) => {
        const defines = program.chunks ? compiler._story.chunkStore?.runtimeDefines(program.chunks) : undefined;
        if (!defines) return;
        const defaults = inheritBuiltinDefaults(getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default"), workspace.synthHost.defaults());
        compiler._inspector.collectSynthFieldDiagnostics(program, workspace.preludeUri, (binding) =>
          binding === "$default" ? defaults : readProgramDefine(defines, program, binding, defaults),
        );
      },
    };
  }
}

setPreludeCompilerFactory(() => new SparkdownCompiler());
