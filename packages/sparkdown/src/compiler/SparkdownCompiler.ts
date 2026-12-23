import { STORY_VM_BACKEND, type ProgramVmBackend } from "../program/ProgramVmBackend";
import { inheritDefaults as inheritBuiltinDefaults } from "./builtins/builtinStructs";
import { declaredGlobalNames, lintBuiltinNames, PRELUDE_PROVIDER } from "./compiledPrelude";
import { CompileSessionTracker } from "./CompileSessionTracker";
import { buildDefinesContext, readProgramDefine } from "./context/buildContextFromStory";
import { IncrementalContextBuilder } from "./context/IncrementalContextBuilder";
import { inheritDefaults } from "./context/inheritDefaults";
import { profile } from "./diagnostics/profile";
import { DefinitionInspectorService, type DefinitionInspection } from "./inspector/DefinitionInspectorService";
import { ProgramMaterializer } from "./materialize/ProgramMaterializer";
import { CompiledProgramMessage, type CompiledProgramParams, type CompileProgramParams, type PreviewCompileProgramParams, type PreviewCompileProgramResult } from "./messages/compilationMessages";
import type { EditDefinitionParams, InspectDefinitionParams } from "./messages/inspectionMessages";
import { RemovedCompilerFileMessage, SelectedCompilerDocumentMessage, type AddCompilerFileParams, type RemoveCompilerFileParams, type RemovedCompilerFileParams, type SelectCompilerDocumentParams, type SelectedCompilerDocumentParams, type UpdateCompilerDocumentParams, type UpdateCompilerFileParams } from "./messages/lifecycleMessages";
import { StoryAssembler } from "./story/StoryAssembler";
import { StoryChunkBuilder } from "./story/StoryChunkBuilder";
import { getContextEntry } from "./syntax/contextEntries";
import type { SparkdownCompilerConfig } from "./types/configTypes";
import { SYNTH_TYPE, type DefinitionEditResult, type InspectDefinitionResponse, type InspectSynthParams, type InspectSynthResponse, type TypedDefinitionResolver } from "./types/inspectionTypes";
import type { SparkProgram } from "./types/programTypes";
import { ProgramValidationStage } from "./validators/ProgramValidationStage";
import { ProjectValidationRunner, type ValidationSession } from "./validators/ProjectValidationRunner";
import { CompilerWorkspace } from "./workspace/CompilerWorkspace";
import { invertContentChanges } from "./workspace/invertContentChanges";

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
  protected readonly _story: StoryAssembler;
  protected _materializer = new ProgramMaterializer<ValidationSession>(this._workspace.createMaterializeHost(), () => this._context, this._runner);
  protected _validation = new ProgramValidationStage(this.createValidationHost(), this._runner);
  protected _inspector = new DefinitionInspectorService(this._workspace.createInspectorHost());
  protected _session = new CompileSessionTracker();
  protected _events: { [K in keyof SparkdownCompilerEvents]: Set<SparkdownCompilerEvents[K]> } = {
    "compiler/didCompile": new Set(),
    "compiler/didSelect": new Set(),
    "compiler/didRemove": new Set(),
    "compiler/didPreviewCompile": new Set(),
  };

  constructor(vmBackend: ProgramVmBackend = STORY_VM_BACKEND) {
    this._story = new StoryAssembler(this._workspace.createStoryHost(), PRELUDE_PROVIDER, new StoryChunkBuilder(vmBackend));
  }

  protected get _lastCompileResult() { return this._session.lastCompileResult; }
  protected get _editedFrom() { return this._session.editedFrom; }
  get profilerId() { return this._profilerId; }
  set profilerId(value: string | undefined) {
    this._profilerId = value;
    this._workspace.profilerId = value;
    this._story.profilerId = value;
    this._materializer.profilerId = value;
    this._validation.profilerId = value;
  }
  get config() { return this._workspace.config; }
  get documents() { return this._workspace.documents; }
  get files() { return this._workspace.files; }
  get contextBaseBuilds() { return this._context.baseBuilds; }
  get morphWorkStats() { return this._materializer.morphWorkStats; }
  get validationWorkStats() { return this._runner.work.reading(); }
  get validationRunner() { return this._runner; }
  get defineScopeStats() { return this._story.defineScopeStats; }
  get lastProgramBuild() { return this._story.lastProgramBuild; }
  get chunkStore() { return this._story.chunkStore; }
  get programResolver() { return this._story.programResolver; }
  get typecheckStats() { return this._validation.typecheckStats; }

  addEventListener<K extends keyof SparkdownCompilerEvents>(event: K, listener: SparkdownCompilerEvents[K]) { this._events[event].add(listener); }
  removeEventListener<K extends keyof SparkdownCompilerEvents>(event: K, listener: SparkdownCompilerEvents[K]) { this._events[event].delete(listener); }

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
      this._session.noteDocumentEdits(params.textDocument.uri, params.contentChanges);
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

  isProgramOutdated(): boolean { return this._session.isProgramOutdated(this.documents); }
  registerDefinitionInspection(type: string, inspection: DefinitionInspection): () => void { return this._inspector.registerInspection(type, inspection); }
  inspectDefinition(params: InspectDefinitionParams, programs: Iterable<SparkProgram>, resolve: TypedDefinitionResolver): InspectDefinitionResponse { return this._inspector.inspectDefinition(params, programs, resolve); }
  inspectSynth(params: InspectSynthParams, programs: Iterable<SparkProgram>, resolve: (program: SparkProgram, binding: string) => Record<string, unknown> | undefined): InspectSynthResponse { return this._inspector.inspectSynth(params, programs, resolve); }
  editDefinition(params: EditDefinitionParams): DefinitionEditResult { return this._inspector.editDefinition(params); }

  selectDocument(params: SelectCompilerDocumentParams) {
    const refreshUri = this._session.needsCanonicalRefresh(this.documents);
    if (refreshUri) this.compile({ textDocument: { uri: refreshUri } });
    params.programOutdated = this.isProgramOutdated();
    this._events[SelectedCompilerDocumentMessage.method].forEach((l) => l?.(params));
    return params;
  }

  compile(params: CompileProgramParams): CompiledProgramParams {
    const { textDocument, program, produced } = this.compilePipeline(params, true);
    this._session.commitCanonical();
    const event: CompiledProgramParams & { produced: boolean } = { textDocument, program, produced };
    this._events[CompiledProgramMessage.method].forEach((l) => l?.(event));
    const { produced: _produced, ...result } = event;
    return result;
  }

  previewCompile(params: PreviewCompileProgramParams): PreviewCompileProgramResult {
    const { textDocument, contentChanges, root, startFrom } = params;
    const document = this.documents.get(textDocument.uri);
    if (!document || document.version !== textDocument.version) return { textDocument, outdated: true };
    const snapshot = this._workspace.snapshotForPreview(textDocument.uri, contentChanges);
    const previewVersion = this._session.nextPreviewVersion();
    let applied = false;
    let compiled: ReturnType<SparkdownCompiler["compilePipeline"]>;
    const passWork = this._runner.work.swap(new Map());
    try {
      compiled = this._story.withProvisionalMemos(() => {
        applied = this.documents.update({ textDocument: { uri: textDocument.uri, version: previewVersion }, contentChanges });
        if (applied) this._session.noteDocumentEdits(textDocument.uri, contentChanges);
        let next = this.compilePipeline({ textDocument: root, startFrom }, false);
        if (next.program.scripts[textDocument.uri] == null) next = this.compilePipeline({ textDocument, startFrom }, false);
        return next;
      });
    } finally {
      this._runner.work.swap(passWork);
      profile("start", this._profilerId, "previewRollback", textDocument.uri);
      if (snapshot) this._workspace.restorePreviewSnapshot(snapshot);
      profile("end", this._profilerId, "previewRollback", textDocument.uri);
      if (applied) {
        this._session.noteDocumentEdits(textDocument.uri, invertContentChanges(document.getText(), contentChanges));
        this._session.markPreviewed();
      }
    }
    const event = { ...params, program: compiled.program, produced: compiled.produced };
    this._events["compiler/didPreviewCompile"].forEach((l) => l?.(event));
    return { textDocument, program: compiled.program, checkpoint: event.checkpoint, simulationFailure: event.simulationFailure };
  }

  protected compilePipeline(params: CompileProgramParams, commit: boolean) {
    const { textDocument: { uri }, startFrom } = params;
    const cached = commit ? this._session.cachedCompile(uri, this._workspace.filesEpoch, this.documents) : undefined;
    if (cached) {
      cached.program.startFrom = startFrom ?? this.config.startFrom;
      cached.program.changes = this.stampChanges(!this._session.changeHazard, cached.program.chunks);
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
      lastCanonicalUri: this._session.lastCanonicalUri,
      lastCanonicalFilesEpoch: this._session.lastCanonicalFilesEpoch,
      passWork: this._runner.work,
    });
    if (commit) this._session.noteChangeHazard(assembly.changeHazard);
    const materialized = this._materializer.materialize({
      program,
      commit,
      story: assembly.story,
      compileThrew: assembly.compileThrew,
      contextContributions: assembly.contributions.context,
      definitionLayers: assembly.contributions.definitionLayers,
      structDefinitions: assembly.state.structDefinitions,
      flowAssetAccum: assembly.flowAssetAccum,
      capturedFlowUris: assembly.capturedSceneAssets?.flows,
      variableLiterals: assembly.variableLiterals,
      styleVariables: assembly.styleVariables,
    });
    this._validation.run({
      program,
      commit,
      story: assembly.story,
      projectScripts: assembly.state.projectScripts ?? [],
      variableLiterals: assembly.variableLiterals,
      censusEntries: assembly.censusEntries,
      morphSources: materialized.morphSources,
      deferredDiagnostics: assembly.deferredDiagnostics,
      passSummaries: materialized.passSummaries,
      session: materialized.session,
    });
    if (this.config.workspace !== undefined) program.workspace = this.config.workspace;
    program.startFrom = startFrom ?? this.config.startFrom;
    program.changes = this.stampChanges(false, program.chunks);
    if (commit) this._session.recordCompileResult(uri, this._workspace.filesEpoch, program, assembly.produced, assembly.compileThrew);
    return { textDocument: { uri, version: this.documents.get(uri)!.version }, program, produced: assembly.produced };
  }

  protected stampChanges(confined: boolean, root: SparkProgram["chunks"]) {
    return this._session.stampChangeSummary({ confined, filesEpoch: this._workspace.filesEpoch, root, lastBuild: this._story.chunkStore?.lastBuild, profilerId: this._profilerId });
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
      builtinGlobalNames: () => (workspace.config.useBuiltinsPrelude === false ? new Set<string>() : PRELUDE_PROVIDER.globalNames()),
      displayScriptPath: (scriptUri: string, mainUri: string) => workspace.displayScriptPath(scriptUri, mainUri),
      scriptFacts: (uri: string) => workspace.scriptFacts(uri),
      loweredStatements: (uri: string) => workspace.loweredStatements(uri),
      projectPlace: (scripts: readonly string[]) => workspace.projectPlace(scripts),
      onMorphIssueCollected: () => compiler._materializer.noteMorphIssueCollection(),
      validateSynthFields: (program: SparkProgram) => {
        compiler._inspector.collectSynthFieldDiagnostics(program, workspace.preludeUri, () => {
          const defines = program.chunks ? compiler._story.chunkStore?.runtimeDefines(program.chunks) : undefined;
          if (!defines) return undefined;
          const defaults = inheritBuiltinDefaults(
            getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default"),
            workspace.synthHost.defaults(),
          );
          return (binding) => (binding === "$default" ? defaults : readProgramDefine(defines, program, binding, defaults));
        });
      },
    };
  }
}
