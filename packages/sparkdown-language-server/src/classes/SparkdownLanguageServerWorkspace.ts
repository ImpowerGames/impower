import type { ImageSizeAnswer } from "@impower/sparkdown/src/workspace/utils/imageSize";
import { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import {
  RuntimeDiagnosticsMessage,
  type RuntimeDiagnosticsParams,
} from "@impower/spark-editor-protocol/src/protocols/workspace/RuntimeDiagnosticsMessage";
import {
  CompileProgramMessage,
  CompileProgramParams,
  type CompileProgramResult,
} from "@impower/sparkdown/src/compiler/messages";
import {
  SparkdownDocumentContentChangeEvent,
  SparkdownDocumentRegistry,
} from "@impower/sparkdown/src/compiler/documents";
import {
  CheckedTypesMessage,
  CompletionsAtMessage,
  ReadAnalysisArtifactMessage,
  TypeAtMessage,
  type CheckedTypesParams,
} from "@impower/sparkdown/src/typecheck/typecheckMessages";
import {
  COMPLETION_WAIT_MS,
  type CompletionsAtResult,
  type TypeAtResult,
  type TypeQueryResult,
  type TypeQueryTarget,
} from "@impower/sparkdown/src/typecheck/typeQueries";
import { withinLimit } from "@impower/sparkdown/src/typecheck/withinLimit";
import { FAST_TIER_ORIGIN } from "@impower/sparkdown/src/compiler/types";
import type { MarkupContent, Position, SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { FastTier } from "@impower/sparkdown/src/compiler/documents";
import type { SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { reconcileLuauSyntax, relateFastTier } from "@impower/sparkdown/src/compiler/diagnostics";
import { builtinTypeNames, ImageCompositeCache } from "@impower/sparkdown/src/compiler/syntax";
import { profile } from "@impower/sparkdown/src/compiler/diagnostics";
import { editsOnlyStoryText, isLuauFile, type ParsedStory } from "@impower/sparkdown/src/compiler/syntax";
import { buildSVGSource } from "@impower/sparkdown/src/compiler/syntax";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { projectRootUri } from "@impower/sparkdown/src/compiler/syntax";
import { hasLuauExtension, withoutLuauExtension } from "@impower/sparkdown/src/compiler/syntax";
import { isInProject, projectLuauFiles } from "@impower/sparkdown/src/compiler/workspace";
import {
  findRunName,
  findRunPath,
} from "@impower/sparkdown/src/compiler/story";
import { decodeSVGSource } from "@impower/sparkdown/src/attributes";
import { channelRefs, morphRefsForStruct, morphSourceToken } from "@impower/sparkdown/src/morph/channel";
import { resolvePictureLook } from "@impower/sparkdown/src/morph/look";
import type { ImagePick } from "@impower/sparkdown/src/compiler/syntax";
import { MorphBaker } from "@impower/sparkdown/src/morph/baker";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import { createMorphHost, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { layeredMorphArtwork } from "@impower/sparkdown/src/morph/layered";
import { morphArtworkFiles, morphDiagnosticUri, morphEditorDiagnostics, type MorphEditorDiagnostic } from "@impower/sparkdown/src/morph/diagnostics";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphBakeDiagnostic, MorphRef } from "@impower/sparkdown/src/morph/types";
import COMPILER_INLINE_WORKER_STRING from "@impower/sparkdown/src/worker/sparkdown.worker";
import { CompilerRestartedError, SparkdownWorkspace } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";
import { getCodeActions, getDiagnosticActions, type ActionableDiagnostic } from "../utils/providers/getCodeActions";
import { diffDirtyRange } from "../utils/providers/getFormatDirtyRange";
import { getTodoNotes } from "../utils/providers/getTodoNotes";
import { type ReplacedText, replacedTextOf } from "../utils/replacedText";
import { moveDiagnostics } from "../utils/movedDiagnostics";
import { nextTask } from "@impower/sparkdown/src/workspace/utils/timing/nextTask";
import { type DocumentEdit, DocumentEdits, KEPT_EDITS } from "./DocumentEdits";
import { KeptRun } from "./KeptRun";
import { LuauRereads, type ScriptChange } from "./LuauRereads";
import { ProgramTypeWarnings } from "./ProgramTypeWarnings";
import {
  type CodeAction,
  type CodeActionParams,
  type Connection,
  type Diagnostic,
  Disposable,
  type DocumentDiagnosticParams,
  type DocumentDiagnosticReport,
  DocumentDiagnosticRequest,
  ErrorCodes,
  ExecuteCommandRequest,
  FileChangeType,
  FoldingRangeRefreshRequest,
  PublishDiagnosticsNotification,
  ResponseError,
  SemanticTokensRefreshRequest,
  TextDocumentSyncKind,
} from "vscode-languageserver";

export const LUAU_DOCUMENT_OWNER = "luau-document";

class FastTierLog extends DocumentEdits {
  constructor(
    floor: number,
    readonly generation: number,
  ) {
    super(floor);
  }
}

interface ScriptText {
  text: string;
  version: number;
  generation: number;
}

interface ProjectBaseline {
  program: SparkProgram;
  owner: string | undefined;
  compiledVersion: number;
  version: number;
  trail: DocumentEdit[] | undefined;
  compiled: SparkDiagnostic[];
}

interface RunReport {
  params: RuntimeDiagnosticsParams;
  files: number;
}

interface ClosedScript {
  text: string;
  version: number;
  generation: number;
  baseline: ProjectBaseline | undefined;
}

const LUAU_DOCUMENT_DELAY = 300;

const LUAU_REREAD_KEY_DELAY = 1000;

const LUAU_REREAD_BUSY_DELAY = 50;

const DID_CHECK_TYPES = "$/sparkdown/didCheckTypes";

const RAISED_ORIGINS: ReadonlySet<string> = new Set(["declaration-errors", "declaration-warnings", "compile-throw"]);

interface MorphConsumer {
  variant: string;
  ref: MorphRef;
  uri?: string;
  files?: Record<string, string>;
}

export class SparkdownLanguageServerWorkspace extends SparkdownWorkspace {
  protected _documents: SparkdownDocumentRegistry;

  readonly imageCompositeCache = new ImageCompositeCache();

  protected _fastTier: FastTier;

  protected _builtinGlobalNames = "";

  protected _builtinTypeNames = "";

  protected _workspaceFolders?: { uri: string; name: string }[];
  get workspaceFolders() {
    return this._workspaceFolders;
  }

  _connection: Connection;

  constructor(connection: Connection, profilerId?: string, morphInlineWorkerContent?: string) {
    super(COMPILER_INLINE_WORKER_STRING, profilerId);
    this._fastTier = new FastTier([
      "characters",
      "colors",
      "declarations",
      "formatting",
      "links",
      "lenses",
      "references",
      "semantics",
    ]);
    this._documents = this._fastTier.documents;
    this._documents.profilerId = profilerId;
    this._connection = connection;
    this._morphInlineWorkerContent = morphInlineWorkerContent;
    this.listenToCompiler(this._compilerChannelConnection);
  }

  protected _typeWarnings?: ProgramTypeWarnings;

  protected get typeWarnings(): ProgramTypeWarnings {
    return (this._typeWarnings ??= new ProgramTypeWarnings((program) => this.programSources.get(program)));
  }

  private _compiledSince?: WeakMap<CompileProgramResult, number>;

  private get compiledSince(): WeakMap<CompileProgramResult, number> {
    return (this._compiledSince ??= new WeakMap());
  }

  private _checkedPrograms?: Map<string, { lastCheckMs: number }>;

  protected get checkedPrograms(): Map<string, { lastCheckMs: number }> {
    return (this._checkedPrograms ??= new Map());
  }

  private _listedWithoutTypes?: Set<string>;

  protected get listedWithoutTypes(): Set<string> {
    return (this._listedWithoutTypes ??= new Set());
  }

  protected override onCompilerRestarted(compiler: MessageConnection) {
    this.typeWarnings.clear();
    this.checkedPrograms.clear();
    this.luauDocumentDiagnostics.clear();
    this.luauRereads.clear();
    this._compiledFilesRevisions.clear();
    this._openDocuments.forEach((uri) => this.scheduleLuauDocument(uri));
    this.listenToCompiler(compiler);
  }

  protected listenToCompiler(compiler: MessageConnection) {
    compiler.addEventListener("message", ({ data: message }) => {
      if (ReadAnalysisArtifactMessage.isRequest(message)) {
        compiler.sendResponse(message, async () => ({
          bytes: await this.readAnalysisArtifact(message.params.name),
        }));
      } else if (CheckedTypesMessage.isNotification(message)) {
        this.publishCheckedTypes(message.params);
      }
    });
  }

  protected publishCheckedTypes(checked: CheckedTypesParams) {
    const settled = this.typeWarnings.settle(checked);
    if (!settled) {
      return;
    }
    const { program, uris, since } = settled;
    const isFirst = !this.checkedPrograms.has(program.uri);
    this.checkedPrograms.set(program.uri, { lastCheckMs: isFirst ? 0 : performance.now() - since });
    this.announceCheckedTypes();
    const open = this.luauDocumentDiagnostics.get(program.uri);
    if (open?.program === program) {
      open.own = this.getDiagnostics(program, program.uri);
      this.publishOpenLuauDocument(program.uri);
    } else if (this.compiledProgram(program.uri) === program) {
      for (const uri of uris) {
        this.publishProgramDiagnostics(uri, program, program.uri);
      }
    }
  }

  typeAt(uri: string, position: Position, { maxLength }: { maxLength?: number } = {}): Promise<TypeAtResult> {
    return this.askTypes(uri, (target) =>
      this._compilerChannelConnection.sendRequest(TypeAtMessage, { ...target, position, maxLength }),
    );
  }

  async typeInTime(uri: string, position: Position, maxLength: number): Promise<TypeAtResult> {
    const ask = this.askTypes(
      uri,
      (target) => this._compilerChannelConnection.sendRequest(TypeAtMessage, { ...target, position, maxLength }),
      () => this.typesComeInTime(uri),
    );
    const answer = await withinLimit(ask, COMPLETION_WAIT_MS).catch((e): undefined => {
      console.error(e);
    });
    return answer ?? { status: "outdated" };
  }

  async completionsAt(uri: string, position: Position, { maxLength }: { maxLength?: number } = {}): Promise<CompletionsAtResult> {
    const answer = await withinLimit(
      this.askTypes(
        uri,
        (target) => this._compilerChannelConnection.sendRequest(CompletionsAtMessage, { ...target, position, maxLength }),
        () => this.typesComeInTime(uri),
      ),
      COMPLETION_WAIT_MS,
    ).catch((e): undefined => {
      console.error(e);
    });
    if (answer && answer.status !== "outdated") {
      return answer;
    }
    this.listedWithoutTypes.add(uri);
    return { status: "outdated" };
  }

  protected typesSource(uri: string): { entry: string; isCurrent: boolean } {
    const main = this.getMainScriptUri(uri);
    let entry = main && this.belongsToMain(uri) ? main : this.compileEntryFor(uri);
    if (isLuauFile(uri)) {
      const readers = this.standaloneRootsFor(uri);
      entry = readers.find((reader) => reader === main) ?? readers[0] ?? uri;
    }
    return { entry, isCurrent: this.typesProgram(entry) !== undefined };
  }

  protected override standaloneRootsFor(uri: string): string[] {
    return super.standaloneRootsFor(uri).filter((root) => !this.belongsToMain(root));
  }

  protected belongsToMain(uri: string): boolean {
    const main = this.getMainScriptUri(uri);
    return (
      main !== undefined &&
      main !== uri &&
      isInProject(projectRootUri(main)!, uri, this.mainScriptFilename, (script) => this._watchedFiles.has(script))
    );
  }

  protected lastTypesProgram(entry: string): SparkProgram | undefined {
    return isLuauFile(entry) ? this.luauDocumentDiagnostics.get(entry)?.program : this.program(entry);
  }

  protected typesProgram(entry: string): SparkProgram | undefined {
    const program = this.lastTypesProgram(entry);
    return program && this.programCurrent(program) ? program : undefined;
  }

  protected override programCurrent(program: SparkProgram): boolean {
    return this.luauDocumentDiagnostics.get(program.uri)?.program === program
      ? this.scriptsCurrent(program.scripts)
      : super.programCurrent(program);
  }

  typeNames(uri: string): readonly string[] {
    return this.lastTypesProgram(this.typesSource(uri).entry)?.typeNames ?? [];
  }

  protected holdsTypes({ entry, isCurrent }: { entry: string; isCurrent: boolean }): boolean {
    return isCurrent && !this.typeWarnings.expects(entry);
  }

  protected typesComeInTime(uri: string): boolean {
    const source = this.typesSource(uri);
    const checked = this.checkedPrograms.get(source.entry);
    return checked !== undefined && (this.holdsTypes(source) || checked.lastCheckMs <= COMPLETION_WAIT_MS);
  }

  protected announceCheckedTypes() {
    for (const uri of this.listedWithoutTypes) {
      const version = this._documentVersions.get(uri);
      if (version === undefined || this.holdsTypes(this.typesSource(uri))) {
        this.listedWithoutTypes.delete(uri);
        if (version !== undefined) {
          this.sendNotification(DID_CHECK_TYPES, { uri });
        }
      }
    }
  }

  protected async askTypes<T extends object>(
    uri: string,
    ask: (target: TypeQueryTarget) => Promise<TypeQueryResult<T>>,
    comesInTime = () => true,
  ): Promise<TypeQueryResult<T>> {
    const version = this._documentVersions.get(uri);
    if (version === undefined) {
      return { status: "outdated" };
    }
    try {
      const program = await this.programToAsk(uri, version, comesInTime);
      if (!program) {
        return { status: "outdated" };
      }
      return await ask({ program: program.uri, textDocument: { uri, version } });
    } catch (e) {
      if (e instanceof CompilerRestartedError) {
        return { status: "outdated" };
      }
      throw e;
    }
  }

  protected async programToAsk(uri: string, version: number, comesInTime: () => boolean, asked?: string): Promise<SparkProgram | undefined> {
    if (comesInTime()) {
      await this._fileUpdates;
    }
    const { entry } = this.typesSource(uri);
    if (entry === asked || !comesInTime()) {
      return undefined;
    }
    const program = await (isLuauFile(entry) ? this.currentLuauDocument(entry) : this.currentProgram(entry));
    if (program?.scripts?.[uri] === version) {
      return program;
    }
    return asked ? undefined : this.programToAsk(uri, version, comesInTime, entry);
  }

  protected async currentLuauDocument(uri: string): Promise<SparkProgram | undefined> {
    const running = () => this._luauDocumentRuns?.get(uri);
    if (!this.typesProgram(uri)) {
      await running()?.catch(() => {});
    }
    if (!this.typesProgram(uri) && this.holdsScript(uri)) {
      await (running() ?? this.compileLuauDocument(uri));
    }
    return this.typesProgram(uri);
  }

  protected async readAnalysisArtifact(name: string): Promise<Uint8Array<ArrayBuffer>> {
    return this._connection.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.readAnalysisArtifact",
      arguments: [name],
    });
  }

  loadDocuments(config: {
    files: {
      uri: string;
      name: string;
      ext: string;
      type: string;
      text?: string;
    }[];
  }) {
    if (config.files) {
      for (const file of config.files) {
        file.name = this.getFileName(file.uri);
        file.ext = this.getFileExtension(file.uri);
        file.type = this.getFileType(file.uri);
        if (file.type === "script" && !hasLuauExtension(file.uri)) {
          this._documents.add({
            textDocument: {
              uri: file.uri,
              languageId: "sparkdown",
              version: 0,
              text: file.text || "",
            },
          });
        }
      }
    }
  }

  loadWorkspaceFolders(workspaceFolders: { uri: string; name: string }[]) {
    this._workspaceFolders = workspaceFolders;
  }

  runLuauFiles(uri: string): string[] {
    return projectLuauFiles(
      this.getMainScriptUri(uri) ?? uri,
      this._watchedFiles.keys(),
      (script) => this._watchedFiles.has(script),
      this.mainScriptFilename,
      this.compilerConfig?.uriPathsAsWritten,
    );
  }

  resolveRun(uri: string, operand: string): string | undefined {
    const text = operand.trim();
    const quoted = /^(["']).*\1$/.test(text) && text.length > 1;
    const written = quoted ? text.slice(1, -1) : text;
    if (!withoutLuauExtension(written).trim()) {
      return undefined;
    }
    if (quoted) {
      return findRunPath(
        uri,
        written,
        [...this._watchedFiles.keys()].filter(hasLuauExtension),
        this.compilerConfig?.uriPathsAsWritten,
      );
    }
    if (written.includes("/")) {
      return undefined;
    }
    const { matches } = findRunName(
      written,
      this.runLuauFiles(uri),
      this.compilerConfig?.uriPathsAsWritten,
    );
    return matches.length === 1 ? matches[0] : undefined;
  }

  uris() {
    return this._documents.keys();
  }

  fileUris() {
    return this._watchedFiles.keys();
  }

  hasFile(uri: string): boolean {
    return this._watchedFiles.has(uri) || this.document(uri) != null;
  }

  runNameTaken(uri: string, name: string, except: string): boolean {
    return (
      findRunName(
        name,
        [
          ...new Set([
            ...this.runLuauFiles(uri),
            ...[...this._documents.keys()].filter(hasLuauExtension),
          ]),
        ].filter((script) => script !== except),
        this.compilerConfig?.uriPathsAsWritten,
      ).matches.length > 0
    );
  }

  scriptTexts(): { uri: string; text: string }[] {
    const scripts = new Map<string, string>();
    for (const uri of this._documents.keys()) {
      scripts.set(uri, this._documents.get(uri)?.getText() ?? "");
    }
    for (const [uri, file] of this._watchedFiles) {
      if (!scripts.has(uri) && hasLuauExtension(uri)) {
        scripts.set(uri, this._documentTexts.get(uri)?.getText() ?? file.text ?? "");
      }
    }
    return Array.from(scripts, ([uri, text]) => ({ uri, text }));
  }

  document(uri: string) {
    return this._documents.get(uri);
  }

  tree(uri: string) {
    return this._documents.tree(uri);
  }

  luauCache(uri: string) {
    return this._documents.luauCacheFor(uri);
  }

  annotations(uri: string) {
    return this._documents.annotations(uri);
  }

  protected _lastFormattedText = new Map<string, string>();

  formatDirtyRange(
    uri: string,
    currentText: string,
  ): { from: number; to: number } | undefined {
    const baseline = this._lastFormattedText.get(uri);
    if (baseline == null) {
      return undefined;
    }
    return diffDirtyRange(baseline, currentText) ?? { from: 0, to: 0 };
  }

  markFormatted(uri: string, formattedText: string) {
    this._lastFormattedText.set(uri, formattedText);
  }

  clearFormatCache(uri: string) {
    this._lastFormattedText.delete(uri);
  }

  override async sendNotification<P, M extends string>(
    method: M,
    params: P,
  ): Promise<void> {
    this._connection?.sendNotification(method, params);
  }

  override async sendRequest<P, M extends string, R>(
    method: M,
    params: P,
  ): Promise<R> {
    return this._connection?.sendRequest(method, params);
  }

  override async getFileText(uri: string): Promise<string> {
    return this._connection.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileText",
      arguments: [uri],
    });
  }

  override async getFileSrc(uri: string): Promise<string> {
    return this._connection?.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileSrc",
      arguments: [uri],
    });
  }

  override async getFileBytes(uri: string): Promise<string | undefined> {
    return this._connection?.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileBytes",
      arguments: [uri],
    });
  }

  override async getFileImageSize(
    uri: string,
  ): Promise<ImageSizeAnswer | undefined> {
    return this._connection?.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileImageSize",
      arguments: [uri],
    });
  }

  override async getFileVersion(uri: string): Promise<number> {
    return this._connection?.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileVersion",
      arguments: [uri],
    });
  }

  override async getFileLanguageId(uri: string): Promise<string> {
    return this._connection?.sendRequest(ExecuteCommandRequest.type, {
      command: "sparkdown.getFileLanguageId",
      arguments: [uri],
    });
  }

  override async initialize(
    params: Parameters<SparkdownWorkspace["initialize"]>[0],
  ) {
    const result = await super.initialize(params);
    this.scheduleBackgroundParses();
    return result;
  }

  protected scheduleBackgroundParses() {
    const uris = Array.from(this._documents.keys()).sort(
      (a, b) =>
        (this._documents.get(a)?.length ?? 0) -
        (this._documents.get(b)?.length ?? 0),
    );
    let i = 0;
    const step = () => {
      if (i >= uris.length) {
        return;
      }
      const uri = uris[i++]!;
      try {
        if (this._documents.has(uri)) {
          this._documents.tree(uri);
        }
      } catch (e) {
        console.error("background parse failed", uri, e);
      }
      setTimeout(step, 50);
    };
    setTimeout(step, 500);
  }

  override async onOpenTextDocument(params: {
    textDocument: {
      uri: string;
      languageId: string;
      version: number;
      text: string;
    };
  }) {
    const uri = params.textDocument.uri;
    this._deletedEntries?.delete(uri);
    const previous = this._documents.get(uri);
    const kept: ScriptText | undefined =
      previous !== undefined && previous.getText() === params.textDocument.text.replace(/\r\n|\r/g, "\n")
        ? { text: previous.getText(), version: previous.version, generation: this.sourceGeneration(uri) }
        : undefined;
    const reopened = !this.tracksFastTier(uri);
    this._documents.add(params);
    if (!kept) {
      this.replaceSource(uri);
      this._keptRun?.forget(uri);
    }
    this.typeWarnings.opened(uri, params.textDocument.version);
    if (isLuauFile(uri)) {
      this.openLuauDocuments.add(uri);
    }
    if (!kept) {
      this.rereadLuauDocuments(uri, "code", LUAU_REREAD_KEY_DELAY);
    }
    this.scheduleLuauDocument(uri);
    this.openFastTier(uri, params.textDocument.version, kept, reopened);
  }

  override async onChangeTextDocument(params: {
    textDocument: {
      uri: string;
      version: number;
    };
    contentChanges: SparkdownDocumentContentChangeEvent[];
  }) {
    const readers = this.luauDocumentsReading(params.textDocument.uri);
    const before = readers.length > 0 ? this.parsedStory(params.textDocument.uri) : undefined;
    const replaced = replacedTextOf(params.contentChanges, this._documents.get(params.textDocument.uri));
    const applied = this._documents.update(params);
    const after = before && applied ? this.parsedStory(params.textDocument.uri) : undefined;
    this.rereadLuauDocuments(
      params.textDocument.uri,
      before && after && editsOnlyStoryText(before, after) ? "text" : "code",
      LUAU_REREAD_KEY_DELAY,
      readers,
    );
    if ((this.receivedVersions.get(params.textDocument.uri) ?? -Infinity) <= params.textDocument.version) {
      this.receivedVersions.delete(params.textDocument.uri);
    }
    this.scheduleLuauDocument(params.textDocument.uri);
    if (applied) {
      this.typeWarnings.edited(params.textDocument.uri, params.textDocument.version, replaced);
      this._keptRun?.edited(params.textDocument.uri, replaced);
      this.editFastTier(params.textDocument.uri, params.textDocument.version, replaced);
    } else if (this.fastTierSkips.has(params.textDocument.uri) && !this.newerChangeWaiting(params.textDocument.uri)) {
      this.scheduleFastTierPublish(params.textDocument.uri);
    }
  }

  override onCloseTextDocument(params: { textDocument: { uri: string } }) {
    const uri = params.textDocument.uri;
    const document = this._documents.get(uri);
    const log = this.fastTierEdits.get(uri);
    if (log && document) {
      this.closedScripts.set(uri, {
        text: document.getText(),
        version: document.version,
        generation: log.generation,
        baseline: this.projectBaselines.get(uri),
      });
    }
    this.typeWarnings.closed(uri);
    this.closeFastTier(uri);
    if (log) {
      this._fastTier.release(uri);
    }
    if (!isLuauFile(uri)) {
      return;
    }
    this.cancelLuauDocument(uri);
    this.luauDocumentDiagnostics.delete(uri);
    this.openLuauDocuments.delete(uri);
    this.luauRereads.forget(uri);
    if (this._lastPublishedDiagnostics.get(uri)?.owner === LUAU_DOCUMENT_OWNER) {
      this._lastPublishedDiagnostics.delete(uri);
      this.forgetWrittenMessages(uri, "push");
      const [raised] = this.entriesRaisingIn(uri);
      if (raised) {
        this.publishDiagnostics(uri, raised.diagnostics, raised.entry);
        return;
      }
      this.sendNotification(PublishDiagnosticsNotification.method, {
        uri,
        diagnostics: [],
      });
    }
  }

  protected _luauDocumentCompiles = new Map<string, ReturnType<typeof setTimeout>>();

  protected cancelLuauDocument(uri: string) {
    clearTimeout(this._luauDocumentCompiles.get(uri));
    this._luauDocumentCompiles.delete(uri);
  }

  protected scheduleLuauDocument(uri: string) {
    if (!isLuauFile(uri)) {
      return;
    }
    this.cancelLuauDocument(uri);
    this._luauDocumentCompiles.set(
      uri,
      setTimeout(() => {
        this.compileLuauDocument(uri).catch((e) => console.error(e));
      }, LUAU_DOCUMENT_DELAY),
    );
  }

  protected _luauDocumentRuns?: Map<string, Promise<void>>;

  protected compileLuauDocument(uri: string): Promise<void> {
    this.cancelLuauDocument(uri);
    const runs = (this._luauDocumentRuns ??= new Map());
    const run = this.publishLuauDocument(uri).finally(() => {
      if (runs.get(uri) === run) {
        runs.delete(uri);
      }
    });
    runs.set(uri, run);
    return run;
  }

  async publishLuauDocument(uri: string) {
    const since = performance.now();
    await this.compilerReady();
    let posted: Promise<void> | undefined;
    while (posted !== this._documentUpdatesPosted) {
      posted = this._documentUpdatesPosted;
      await posted;
    }
    const generation = this.sourceGeneration(uri);
    const read = this.luauRereads.readPoint(this._fileUpdatesByUri.size === 0);
    const result = await this._compilerChannelConnection.sendRequest(
      CompileProgramMessage.type,
      { textDocument: { uri } },
    );
    if (!result.program?.summary) {
      this._programTransport.decode(result.program);
    }
    if (
      !this.textDocumentIsOpen(uri) ||
      this.sourceGeneration(uri) !== generation ||
      result.program?.scripts?.[uri] !== this._documentVersions.get(uri)
    ) {
      return;
    }
    this.luauRereads.read(uri, read);
    this.typeWarnings.expect(result.program, result.typeCheck, since);
    this.typeWarnings.carry(result.program, this.luauDocumentDiagnostics.get(uri)?.program);
    const own = this.getDiagnostics(result.program, uri);
    this.luauDocumentDiagnostics.set(uri, { program: result.program, own });
    this.publishOpenLuauDocument(uri);
  }

  protected _openLuauDocuments?: Set<string>;

  protected get openLuauDocuments(): Set<string> {
    return (this._openLuauDocuments ??= new Set());
  }

  protected _luauRereads?: LuauRereads;

  protected get luauRereads(): LuauRereads {
    return (this._luauRereads ??= new LuauRereads());
  }

  protected _luauRereadTimer?: ReturnType<typeof setTimeout>;

  protected _luauRereadAt = 0;

  protected luauDocumentsReading(script: string, kind: "edit" | "file" = "edit"): string[] {
    const holds = (uri: string) => this._watchedFiles.has(uri) || this._documents.has(uri);
    return [...this.openLuauDocuments].filter((uri) => {
      if (uri === script) {
        return false;
      }
      const scripts = this.luauDocumentDiagnostics.get(uri)?.program.scripts;
      if (scripts && Object.hasOwn(scripts, script)) {
        return true;
      }
      if (kind === "edit" && scripts && isLuauFile(script)) {
        return false;
      }
      return isInProject(
        projectRootUri(uri)!,
        script,
        this.mainScriptFilename,
        (main) => (kind === "edit" || main !== script) && holds(main),
      );
    });
  }

  protected parsedStory(uri: string): ParsedStory | undefined {
    const tree = isLuauFile(uri) ? undefined : this._documents.tree(uri);
    const text = this._documents.get(uri)?.getText();
    return tree && text !== undefined ? { tree, text } : undefined;
  }

  protected rereadLuauDocuments(
    script: string,
    change: ScriptChange,
    delay: number,
    readers = this.luauDocumentsReading(script, change === "file" ? "file" : "edit"),
  ) {
    for (const uri of readers) {
      this.luauRereads.mark(uri, script, change);
    }
    if (this.luauRereads.size > 0) {
      this.armLuauRereads(delay);
    }
  }

  protected armLuauRereads(delay: number) {
    const now = performance.now();
    this._luauRereadAt = Math.max(this._luauRereadAt, now + delay);
    clearTimeout(this._luauRereadTimer);
    this._luauRereadTimer = setTimeout(() => {
      this._luauRereadTimer = undefined;
      this.runLuauRereads().catch((e) => console.error(e));
    }, this._luauRereadAt - now);
  }

  protected isCompilingOrWaiting(): boolean {
    return (
      this._compiles.running > 0 ||
      this._changeCompileRunning ||
      this._pendingChangeCompileUris.size > 0 ||
      this._fileUpdatesByUri.size > 0 ||
      this._luauDocumentCompiles.size > 0 ||
      (this._luauDocumentRuns?.size ?? 0) > 0
    );
  }

  protected async runLuauRereads() {
    for (const uri of this.luauRereads.files()) {
      if (this._luauRereadTimer !== undefined) {
        return;
      }
      if (this.isCompilingOrWaiting()) {
        this.armLuauRereads(LUAU_REREAD_BUSY_DELAY);
        return;
      }
      if (this.luauRereads.isDue(uri, (script) => this.storyTextMatters(uri, script))) {
        await this.compileLuauDocument(uri).catch((e) => console.error(e));
      }
    }
  }

  protected storyTextMatters(uri: string, script: string): boolean {
    const open = this.luauDocumentDiagnostics.get(uri);
    if (!open) {
      return true;
    }
    const name = this.getFileName(script);
    const namesPlace = open.own.some(({ message, relatedInformation }: SparkDiagnostic) => {
      const written = typeof message === "string" ? message : message.value;
      return (
        (/line [0-9]/.test(written) && written.includes(name)) ||
        relatedInformation?.some(({ location }) => location.uri === script)
      );
    });
    return namesPlace || this._fastTier.holdsMisreadCode(script);
  }

  protected _luauDocumentDiagnostics?: Map<
    string,
    { program: SparkProgram; own: ReturnType<SparkdownWorkspace["getDiagnostics"]> }
  >;

  protected get luauDocumentDiagnostics() {
    return (this._luauDocumentDiagnostics ??= new Map());
  }

  protected publishOpenLuauDocument(uri: string) {
    const document = this.luauDocumentDiagnostics.get(uri);
    if (!document) {
      return;
    }
    const raised = new Map(
      this.entriesRaisingIn(uri)
        .flatMap(({ diagnostics }) => diagnostics)
        .map((diagnostic) => [JSON.stringify([diagnostic.range, diagnostic.message]), diagnostic] as const),
    );
    this.publishDiagnostics(uri, [...document.own, ...raised.values()], LUAU_DOCUMENT_OWNER, document.program);
  }

  protected entriesRaisingIn(uri: string) {
    const version = this._documentVersions.get(uri);
    return [...this._entryPrograms]
      .filter(
        ([entry, program]) =>
          entry !== uri &&
          program.scripts?.[uri] === version &&
          this._programStates.get(entry)?.program?.uri === entry,
      )
      .map(([entry, program]) => ({
        entry,
        diagnostics: this.withPlainMessages(
          (program.diagnostics?.[uri] ?? []).filter((d) => d.origin && RAISED_ORIGINS.has(d.origin)),
        ),
      }))
      .filter(({ diagnostics }) => diagnostics.length > 0);
  }

  protected _lastPublishedDiagnostics = new Map<
    string,
    {
      fingerprint: string;
      version: number | undefined;
      diagnostics: ReturnType<SparkdownWorkspace["getDiagnostics"]>;
      owner: string | undefined;
      fastTier?: boolean;
    }
  >();

  // workaround(vscode): the hover and completion markdown sanitizer loads only http(s) and data: image srcs, so filtered SVG previews stay data URIs (https://github.com/microsoft/vscode/blob/main/src/vs/base/browser/markdownRenderer.ts)
  protected attachLazyImageData(program: {
    context?: { image?: Record<string, any> };
  }): void {
    const images = program?.context?.image;
    if (!images) {
      return;
    }
    for (const image of Object.values(images)) {
      if (
        !image ||
        typeof image !== "object" ||
        "data" in image ||
        image.ext !== "svg" ||
        typeof image.uri !== "string"
      ) {
        continue;
      }
      Object.defineProperty(image, "data", {
        configurable: true,
        enumerable: true,
        get: () => {
          const file = this._watchedFiles.get(image.uri);
          const value = file?.data ?? (file?.text ? buildSVGSource(file.text) : undefined);
          Object.defineProperty(image, "data", {
            configurable: true,
            enumerable: true,
            writable: true,
            value,
          });
          return value;
        },
      });
    }
  }

  protected _morphService?: MorphBakeService;
  protected _morphDiagnostics?: Map<string, MorphBakeDiagnostic[]>;
  protected static readonly MORPH_DIAGNOSTIC_KEYS = 512;
  protected static readonly MORPH_PREVIEW_WAIT_MS = 1500;

  protected get morphService() {
    return (this._morphService ??= new MorphBakeService({ bake: this.morphBaker.bake }));
  }

  protected _morphInlineWorkerContent?: string;
  protected _morphBaker?: MorphBaker;

  protected get morphBaker() {
    const content = this._morphInlineWorkerContent;
    return (this._morphBaker ??= new MorphBaker(content ? { start: () => this.startMorphWorker(content) } : {}));
  }

  protected _morphWorkerUrl?: string;

  protected startMorphWorker(content: string): Worker {
    this._morphWorkerUrl ??= URL.createObjectURL(new Blob([content], { type: "text/javascript" }));
    return new Worker(this._morphWorkerUrl);
  }

  protected morphBakesStopped = false;

  stopMorphBakes() {
    this.morphBakesStopped = true;
    for (const batch of this.morphBakeBatches.values()) batch.abort();
    this.morphBakeBatches.clear();
    this.morphBaker.stop();
    if (this._morphWorkerUrl) URL.revokeObjectURL(this._morphWorkerUrl);
    this._morphWorkerUrl = undefined;
  }

  protected get morphDiagnostics() {
    return (this._morphDiagnostics ??= new Map());
  }

  protected _morphBakeBatches?: Map<string, AbortController>;

  protected get morphBakeBatches() {
    return (this._morphBakeBatches ??= new Map());
  }

  protected _decodedArtwork?: WeakMap<object, { data: string; text: string; hash: string }>;

  protected morphHost(program: SparkProgram): MorphHost {
    return createMorphHost({
      service: this.morphService,
      channel: () => program.morphs,
      readSource: async (ref) => this.readMorphSource(program, ref),
    });
  }

  protected entryMorphHost(owner: string): MorphHost {
    return createMorphHost({
      service: this.morphService,
      channel: () => this._entryPrograms.get(owner)?.morphs,
      readSource: async (ref) => this.readMorphSource(this._entryPrograms.get(owner), ref),
    });
  }

  protected readMorphSource(program: SparkProgram | undefined, ref: MorphRef): { text: string; hash?: string; uri?: string } | undefined {
    if (!program) return undefined;
    const image = ref.layered ? undefined : getContextEntry(program.context, "image", ref.image);
    if (!image) {
      const artwork = layeredMorphArtwork(program.context, getContextEntry(program.context, "layeredimage", ref.image));
      return artwork ? { text: artwork.text, ...(artwork.uri === undefined ? {} : { uri: artwork.uri }) } : undefined;
    }
    const uri = typeof image?.uri === "string" ? image.uri : undefined;
    const file = uri ? this._watchedFiles.get(uri) : undefined;
    const artwork =
      this.decodedArtwork(file, file?.text) ??
      this.decodedArtwork(file, file?.data) ??
      this.decodedArtwork(image, image.data);
    return artwork ? { text: artwork.text, hash: artwork.hash, ...(uri ? { uri } : {}) } : undefined;
  }

  protected decodedArtwork(holder: object | undefined, data: unknown): { text: string; hash: string } | undefined {
    if (!holder || typeof data !== "string" || !data) return undefined;
    const cache = (this._decodedArtwork ??= new WeakMap());
    let decoded = cache.get(holder);
    if (decoded?.data !== data) {
      const text = decodeSVGSource(data);
      decoded = { data, text, hash: hashText(text) };
      cache.set(holder, decoded);
    }
    return decoded.text ? decoded : undefined;
  }

  protected morphRefs(program: SparkProgram): MorphConsumer[] {
    return channelRefs(program.morphs).flatMap(({ variant, ref }) => {
      const artwork = morphArtworkFiles(program.context, ref);
      return artwork ? [{ variant, ref, ...artwork }] : [];
    });
  }

  protected morphDiagnosticUri(consumer: MorphConsumer, diagnostic: MorphBakeDiagnostic): string | undefined {
    return morphDiagnosticUri(consumer, diagnostic);
  }

  protected _programMorphRefs?: WeakMap<SparkProgram, MorphConsumer[]>;

  protected programMorphRefs(program: SparkProgram): MorphConsumer[] {
    const cache = (this._programMorphRefs ??= new WeakMap());
    let refs = cache.get(program);
    if (!refs) {
      refs = this.morphRefs(program);
      cache.set(program, refs);
    }
    return refs;
  }

  protected _morphDiagnosticsGeneration?: number;

  protected _programMorphEditorDiagnostics?: WeakMap<
    SparkProgram,
    { generation: number; shown: ReadonlySet<string> | undefined; byUri: Map<string, MorphEditorDiagnostic[]> }
  >;

  protected _shownMorphs?: WeakMap<SparkProgram, ReadonlySet<string>>;

  protected get shownMorphs(): WeakMap<SparkProgram, ReadonlySet<string>> {
    return (this._shownMorphs ??= new WeakMap());
  }

  protected carryShownMorphs(program: SparkProgram, previous: SparkProgram | undefined) {
    if (this.programMorphRefs(program).every(({ ref }) => this.morphDiagnostics.has(ref.key))) {
      this.shownMorphs.delete(program);
      return;
    }
    const shown = previous ? (this.shownMorphs.get(previous) ?? this.morphKeys(previous)) : new Set<string>();
    this.shownMorphs.set(program, shown);
  }

  protected morphKeys(program: SparkProgram): ReadonlySet<string> {
    return new Set(this.programMorphRefs(program).map(({ ref }) => ref.key));
  }

  protected programMorphEditorDiagnostics(program: SparkProgram): Map<string, MorphEditorDiagnostic[]> {
    const cache = (this._programMorphEditorDiagnostics ??= new WeakMap());
    const cached = cache.get(program);
    const generation = this._morphDiagnosticsGeneration ?? 0;
    const shown = this.shownMorphs.get(program);
    if (cached?.generation === generation && cached.shown === shown) return cached.byUri;
    const consumers = this.programMorphRefs(program);
    const byUri = morphEditorDiagnostics(
      (shown ? consumers.filter(({ ref }) => shown.has(ref.key)) : consumers).map((consumer) => ({
        ...consumer,
        diagnostics: this.morphDiagnostics.get(consumer.ref.key) ?? [],
      })),
    );
    cache.set(program, { generation, shown, byUri });
    return byUri;
  }

  protected recordMorphDiagnostics(key: string, diagnostics: MorphBakeDiagnostic[]) {
    this._morphDiagnosticsGeneration = (this._morphDiagnosticsGeneration ?? 0) + 1;
    this.morphDiagnostics.delete(key);
    this.morphDiagnostics.set(key, diagnostics);
  }

  protected pruneMorphDiagnostics(programs: Iterable<SparkProgram>) {
    const limit = SparkdownLanguageServerWorkspace.MORPH_DIAGNOSTIC_KEYS;
    if (this.morphDiagnostics.size <= limit) return;
    const live = new Set<string>();
    for (const program of programs) {
      for (const { ref } of this.programMorphRefs(program)) live.add(ref.key);
    }
    let unreferenced = 0;
    for (const key of this.morphDiagnostics.keys()) if (!live.has(key)) unreferenced += 1;
    for (const key of this.morphDiagnostics.keys()) {
      if (unreferenced <= limit) break;
      if (live.has(key)) continue;
      this.morphDiagnostics.delete(key);
      unreferenced -= 1;
    }
  }

  protected morphDiagnosticsFor(program: SparkProgram, uri: string): ReturnType<SparkdownWorkspace["getDiagnostics"]> {
    return this.programMorphEditorDiagnostics(program).get(uri) ?? [];
  }

  protected bakeProgramMorphs(program: SparkProgram, owner: string | undefined) {
    if (this.morphBakesStopped) return;
    const consumers = this.programMorphRefs(program);
    this.pruneMorphDiagnostics(new Set([program, ...this._entryPrograms.values()]));
    const pending = new Map<string, { variant: string; ref: MorphRef }>();
    for (const { variant, ref } of consumers) {
      if (!this.morphDiagnostics.has(ref.key) && !pending.has(ref.key)) pending.set(ref.key, { variant, ref });
    }
    const superseded = owner ? this.morphBakeBatches.get(owner) : undefined;
    if (pending.size === 0) {
      if (owner) this.morphBakeBatches.delete(owner);
      superseded?.abort();
      return;
    }
    const controller = new AbortController();
    if (owner) this.morphBakeBatches.set(owner, controller);
    const host = owner ? this.entryMorphHost(owner) : this.morphHost(program);
    const requests = [...pending.values()].map(({ variant, ref }) =>
      host.resolve(ref, { signal: controller.signal, variant }).then(
        (handle) => {
          this.recordMorphDiagnostics(ref.key, handle.artifact.diagnostics);
          handle.release();
        },
        (error) => {
          if (controller.signal.aborted || this.morphBakesStopped) return;
          this.recordMorphDiagnostics(ref.key, [
            {
              code: "source-unreadable",
              severity: "warning",
              message: `It could not be baked: ${error instanceof Error ? error.message : String(error)}`,
              morphs: ref.morphs,
              variant,
            },
          ]);
        },
      ),
    );
    superseded?.abort();
    void Promise.allSettled(requests).then(() => {
      if (owner && this.morphBakeBatches.get(owner) === controller) this.morphBakeBatches.delete(owner);
      if (controller.signal.aborted || this.morphBakesStopped) return;
      if (owner && this._entryPrograms.get(owner) !== program) return;
      const shown = this.shownMorphs.get(program);
      this.shownMorphs.delete(program);
      const uris = new Set(
        consumers
          .filter(({ ref }) => pending.has(ref.key) || !shown?.has(ref.key))
          .flatMap((consumer) => [
            consumer.uri,
            ...(this.morphDiagnostics.get(consumer.ref.key) ?? []).map((d: MorphBakeDiagnostic) => this.morphDiagnosticUri(consumer, d)),
          ])
          .filter((uri): uri is string => !!uri),
      );
      for (const uri of uris) this.publishProgramDiagnostics(uri, program, owner);
    });
  }

  protected programOfContext(context: SparkProgram["context"]): SparkProgram | undefined {
    if (!context) return undefined;
    return [...this._entryPrograms.values()].find(
      (p) => p.context === context || (!!p.context?.["image"] && p.context["image"] === context["image"]),
    );
  }

  morphLook(context: SparkProgram["context"], struct: any, pick?: ImagePick) {
    return resolvePictureLook(context, this.programOfContext(context)?.morphs, struct, pick === undefined ? {} : { pick });
  }

  morphShownLayers(context: SparkProgram["context"], struct: any, pick?: ImagePick) {
    return this.morphLook(context, struct, pick).rest;
  }

  async morphRestRender(context: SparkProgram["context"], struct: any, pick?: string): Promise<string | undefined> {
    if (!context) return undefined;
    const program = this.programOfContext(context);
    const refs = program ? morphRefsForStruct(context, program.morphs, struct, pick) : [];
    const ref = refs.length === 1 ? refs[0] : undefined;
    if (!program || !ref || ref.layered || !getContextEntry(context, "image", ref.image)) return undefined;
    const wait = new Promise<undefined>((resolve) =>
      setTimeout(() => resolve(undefined), SparkdownLanguageServerWorkspace.MORPH_PREVIEW_WAIT_MS),
    );
    const resolved = this.morphHost(program)
      .resolve(ref)
      .then((handle) => {
        const rest = handle.artifact.status === "live" ? handle.artifact.rest : undefined;
        handle.release();
        return rest;
      })
      .catch(() => undefined);
    return Promise.race([resolved, wait]);
  }

  protected publishDiagnostics(
    uri: string,
    diagnostics: ReturnType<SparkdownWorkspace["getDiagnostics"]>,
    owner: string | undefined,
    program?: SparkProgram,
    written?: { diagnostics: readonly SparkDiagnostic[]; messages: Map<string, MarkupContent> },
  ) {
    const last = this._lastPublishedDiagnostics.get(uri);
    if (
      last?.owner === LUAU_DOCUMENT_OWNER &&
      owner !== LUAU_DOCUMENT_OWNER &&
      this.textDocumentIsOpen(uri)
    ) {
      return;
    }
    if (written) {
      this.rememberWrittenIn(uri, "push", written.diagnostics, written.messages);
    } else if (program) {
      this.rememberWrittenMessages(program, uri, "push");
    }
    const version = this._documentVersions.get(uri);
    const fingerprint = JSON.stringify(diagnostics);
    this._lastPublishedDiagnostics.set(uri, { fingerprint, version, diagnostics, owner, fastTier: written !== undefined });
    if (last && last.fingerprint === fingerprint && last.version === version) {
      return;
    }
    this.sendNotification(PublishDiagnosticsNotification.method, {
      uri,
      diagnostics,
      version,
    });
  }

  protected _projectBaselines?: Map<string, ProjectBaseline>;

  protected get projectBaselines(): Map<string, ProjectBaseline> {
    return (this._projectBaselines ??= new Map());
  }

  protected _fastTierEdits?: Map<string, FastTierLog>;

  protected get fastTierEdits(): Map<string, FastTierLog> {
    return (this._fastTierEdits ??= new Map());
  }

  protected _closedScripts?: Map<string, ClosedScript>;

  protected get closedScripts(): Map<string, ClosedScript> {
    return (this._closedScripts ??= new Map());
  }

  protected _fastTierPublishes?: Map<string, ReturnType<typeof setTimeout>>;

  protected get fastTierPublishes(): Map<string, ReturnType<typeof setTimeout>> {
    return (this._fastTierPublishes ??= new Map());
  }

  protected _receivedVersions?: Map<string, number>;

  protected get receivedVersions(): Map<string, number> {
    return (this._receivedVersions ??= new Map());
  }

  protected _fastTierSkips?: Map<string, number>;

  protected get fastTierSkips(): Map<string, number> {
    return (this._fastTierSkips ??= new Map());
  }

  protected static readonly FAST_TIER_DELAY = 5;

  protected static readonly FAST_TIER_SKIPS = 2;

  receiveMessage(message: unknown) {
    const { method, params } = (message ?? {}) as {
      method?: string;
      params?: { textDocument?: { uri?: string; version?: number }; contentChanges?: unknown[] };
    };
    const uri = params?.textDocument?.uri;
    const version = params?.textDocument?.version;
    if (method !== "textDocument/didChange" || uri === undefined || version === undefined || !params?.contentChanges?.length) {
      return;
    }
    if (version > (this.receivedVersions.get(uri) ?? -Infinity)) {
      this.receivedVersions.set(uri, version);
    }
  }

  protected newerChangeWaiting(uri: string): boolean {
    const document = this._documents.get(uri);
    const received = this.receivedVersions.get(uri);
    return document !== undefined && received !== undefined && received > document.version;
  }

  protected static readonly FAST_TIER_WARM_DELAY = 200;

  protected static readonly FAST_TIER_WARM_SLICE = 8;

  protected _fastTierWarmups?: Map<string, () => void>;

  protected get fastTierWarmups(): Map<string, () => void> {
    return (this._fastTierWarmups ??= new Map());
  }

  protected _fastTierWarmPublishes?: Set<string>;

  protected get fastTierWarmPublishes(): Set<string> {
    return (this._fastTierWarmPublishes ??= new Set());
  }

  protected warmFastTier(uri: string) {
    if (!this.tracksFastTier(uri) || this._fastTier.isReady(uri) || this.fastTierWarmups.has(uri)) {
      return;
    }
    this.scheduleFastTierWarmup(
      uri,
      this._fastTier.isWarming(uri) ? 0 : SparkdownLanguageServerWorkspace.FAST_TIER_WARM_DELAY,
      () => this.warmFastTierSlice(uri),
    );
  }

  protected scheduleFastTierWarmup(uri: string, delay: number, step: () => void) {
    let cancelled = false;
    const run = () => {
      if (!cancelled) {
        this.fastTierWarmups.delete(uri);
        step();
      }
    };
    if (delay > 0) {
      const timer = setTimeout(run, delay);
      this.fastTierWarmups.set(uri, () => {
        cancelled = true;
        clearTimeout(timer);
      });
    } else {
      nextTask(run);
      this.fastTierWarmups.set(uri, () => {
        cancelled = true;
      });
    }
  }

  protected cancelFastTierWarmup(uri: string) {
    this.fastTierWarmups.get(uri)?.();
    this.fastTierWarmups.delete(uri);
  }

  protected warmFastTierSlice(uri: string) {
    if (!this.tracksFastTier(uri)) {
      return;
    }
    if (this._fastTier.isReady(uri)) {
      if (this.fastTierWarmPublishes.delete(uri)) {
        this.publishFastTier(uri);
      }
      return;
    }
    const started = performance.now();
    const lowered = this._fastTier.warm(uri, () => performance.now() - started < SparkdownLanguageServerWorkspace.FAST_TIER_WARM_SLICE);
    this.scheduleFastTierWarmup(uri, 0, () => (lowered ? this.finishFastTierWarmup(uri) : this.warmFastTierSlice(uri)));
  }

  protected finishFastTierWarmup(uri: string) {
    if (this.fastTierWarmPublishes.delete(uri)) {
      this.publishFastTier(uri);
    } else if (this.tracksFastTier(uri)) {
      this._fastTier.diagnostics(uri);
    }
  }

  protected tracksFastTier(uri: string): boolean {
    return this.fastTierEdits.has(uri);
  }

  protected openFastTier(uri: string, version: number, kept: ScriptText | undefined, reopened: boolean) {
    const carried = reopened ? this.closedScripts.get(uri) : kept && { ...kept, baseline: this.projectBaselines.get(uri) };
    this.closedScripts.delete(uri);
    this.closeFastTier(uri);
    if (!this.textDocumentIsOpen(uri) || !this.isScriptDocument(uri) || !this._documents.has(uri)) {
      return;
    }
    this.fastTierEdits.set(uri, new FastTierLog(version, this.sourceGeneration(uri)));
    const holding = this.programsHolding(uri);
    if (holding.length > 0) {
      this.warmFastTier(uri);
    }
    if (!kept) {
      return;
    }
    const program = holding.find((p) => this.compiledText(p, uri, kept, carried, reopened));
    if (program) {
      this.takeBaseline(uri, program, program.uri ?? uri, version, []);
      return;
    }
    const baseline = carried?.text === kept.text ? carried.baseline : undefined;
    if (!baseline || !this.isEntryProgram(baseline.program)) {
      return;
    }
    if (baseline.trail) {
      this.takeBaseline(uri, baseline.program, baseline.owner, version, baseline.trail);
    } else {
      this.projectBaselines.set(uri, { ...baseline, compiledVersion: version, version });
    }
  }

  protected isEntryProgram(program: SparkProgram): boolean {
    return !program.uri || this.compiledProgram(program.uri) === program;
  }

  protected programsHolding(uri: string): SparkProgram[] {
    const state = this._programStates.get(uri)?.program;
    const programs = [state?.uri ? this.compiledProgram(state.uri) : state, ...this._entryPrograms.values()];
    return [...new Set(programs)].filter(
      (program): program is SparkProgram => program?.scripts?.[uri] !== undefined,
    );
  }

  protected compiledText(
    program: SparkProgram,
    uri: string,
    kept: ScriptText,
    carried: ClosedScript | undefined,
    reopened: boolean,
  ): boolean {
    const compiled = program.scripts?.[uri];
    const sources = this.programSources.get(program);
    if (!sources) {
      return compiled === kept.version;
    }
    if (sources[uri] === kept.generation && (reopened || compiled === kept.version)) {
      return true;
    }
    return carried?.text === kept.text && sources[uri] === carried.generation && compiled === carried.version;
  }

  protected _programSources?: WeakMap<SparkProgram, Record<string, number>>;

  protected get programSources(): WeakMap<SparkProgram, Record<string, number>> {
    return (this._programSources ??= new WeakMap());
  }

  protected compiledFromCurrentSource(program: SparkProgram, uri: string): boolean {
    const sources = this.programSources.get(program);
    return !sources || sources[uri] === this.sourceGeneration(uri);
  }

  protected cancelFastTierPublish(uri: string) {
    clearTimeout(this.fastTierPublishes.get(uri));
    this.fastTierPublishes.delete(uri);
    this.fastTierWarmPublishes.delete(uri);
  }

  protected closeFastTier(uri: string) {
    this.cancelFastTierPublish(uri);
    this.cancelFastTierWarmup(uri);
    this.fastTierEdits.delete(uri);
    this.projectBaselines.delete(uri);
    this.receivedVersions.delete(uri);
    this.fastTierSkips.delete(uri);
  }

  protected editFastTier(uri: string, version: number, replaced: ReplacedText[]) {
    if (!this.tracksFastTier(uri)) {
      return;
    }
    this.fastTierEdits.get(uri)!.add(version, replaced);
    const baseline = this.projectBaselines.get(uri);
    if (baseline) {
      baseline.compiled = moveDiagnostics(baseline.compiled, uri, replaced);
      baseline.version = version;
      baseline.trail?.push({ version, replaced });
      if ((baseline.trail?.length ?? 0) > KEPT_EDITS) {
        baseline.trail = undefined;
      }
    }
    this.scheduleFastTierPublish(uri);
  }

  protected scheduleFastTierPublish(uri: string) {
    clearTimeout(this.fastTierPublishes.get(uri));
    this.fastTierPublishes.set(
      uri,
      setTimeout(() => this.publishFastTier(uri), SparkdownLanguageServerWorkspace.FAST_TIER_DELAY),
    );
  }

  protected adoptProjectResult(uri: string, program: SparkProgram, owner: string | undefined, compiledVersion: number): boolean {
    const log = this.fastTierEdits.get(uri);
    const current = this.projectBaselines.get(uri);
    const version = this._documents.get(uri)?.version;
    if (
      !log ||
      version === undefined ||
      compiledVersion < log.floor ||
      compiledVersion > version ||
      (current && current.compiledVersion > compiledVersion) ||
      !this.compiledFromCurrentSource(program, uri)
    ) {
      return false;
    }
    log.dropThrough(compiledVersion);
    this.takeBaseline(uri, program, owner, compiledVersion, log.since(compiledVersion));
    return true;
  }

  protected takeBaseline(
    uri: string,
    program: SparkProgram,
    owner: string | undefined,
    compiledVersion: number,
    trail: DocumentEdit[],
  ) {
    let compiled = [
      ...(program.diagnostics?.[uri] ?? []).filter((d) => d.origin !== FAST_TIER_ORIGIN),
      ...this.morphDiagnosticsFor(program, uri),
    ];
    for (const edit of trail) {
      compiled = moveDiagnostics(compiled, uri, edit.replaced);
    }
    const report = this.matchingReport();
    if (report) {
      this._keptRun?.replace(uri, trail.reduce((moved, edit) => moveDiagnostics(moved, uri, edit.replaced), this.reportedIn(report, uri)));
    }
    this.projectBaselines.set(uri, {
      program,
      owner,
      compiledVersion,
      version: this._documents.get(uri)!.version,
      trail,
      compiled,
    });
  }

  protected publishProgramDiagnostics(uri: string, program: SparkProgram, owner: string | undefined) {
    if (this.tracksFastTier(uri)) {
      this.warmFastTier(uri);
      const current = this.projectBaselines.get(uri);
      const compiledVersion = program.scripts?.[uri];
      if (current?.program === program && current.trail) {
        this.takeBaseline(uri, program, owner, current.compiledVersion, current.trail);
      } else if (current?.program === program) {
        if (this.matchingReport()) {
          this._keptRun?.replace(uri, []);
        }
      } else if (compiledVersion === undefined) {
        if (owner === undefined) {
          return;
        }
        const ownedBaseline = current?.owner === owner;
        if (ownedBaseline) {
          this.projectBaselines.delete(uri);
        }
        if (ownedBaseline || this._lastPublishedDiagnostics.get(uri)?.owner === owner) {
          this.publishFastTier(uri);
        }
        return;
      } else if (!this.adoptProjectResult(uri, program, owner, compiledVersion)) {
        return;
      }
      if (this.projectBaselines.get(uri)!.trail?.length !== 0) {
        this.publishFastTier(uri);
        return;
      }
      this.cancelFastTierPublish(uri);
      this.fastTierSkips.delete(uri);
    }
    this.publishDiagnostics(uri, this.getDiagnostics(program, uri), owner, program);
  }

  override async configureCompiler(config: SparkdownCompilerConfig) {
    const result = await super.configureCompiler(config);
    this.useBuiltinTypes(config.definitions?.builtins);
    return result;
  }

  protected override async compileDocument(uri: string) {
    const since = performance.now();
    const result = await super.compileDocument(uri);
    this.compiledSince.set(result, since);
    return result;
  }

  protected override onAcceptedCompile(result: CompileProgramResult) {
    this.typeWarnings.expect(result.program, result.typeCheck, this.compiledSince.get(result) ?? performance.now());
    this.useBuiltinGlobalNames(result.builtinGlobalNames);
    this.useBuiltinTypeNames(result.builtinTypeNames);
  }

  protected useBuiltinTypes(builtins: object | undefined) {
    if (builtins === undefined) {
      return;
    }
    const builtinTypes = builtinTypeNames(builtins);
    if (builtinTypes === this._fastTier.builtinTypes) {
      return;
    }
    this._fastTier.useBuiltinTypes(builtinTypes);
    this.republishFastTier();
  }

  protected useBuiltinGlobalNames(globals: readonly string[] | undefined) {
    const key = globals?.join(",");
    if (key === undefined || key === this._builtinGlobalNames) {
      return;
    }
    this._builtinGlobalNames = key;
    this._fastTier.useBuiltinNames(new Set(globals));
    this.republishFastTier();
  }

  protected useBuiltinTypeNames(types: readonly string[] | undefined) {
    const key = types?.join(",");
    if (key === undefined || key === this._builtinTypeNames) {
      return;
    }
    this._builtinTypeNames = key;
    this._fastTier.useLoweringTypeNames(new Set(types));
    this.republishFastTier();
  }

  protected republishFastTier() {
    for (const uri of this.fastTierEdits.keys()) {
      if (this._lastPublishedDiagnostics.get(uri)?.fastTier) {
        this.scheduleFastTierPublish(uri);
      }
    }
  }

  protected publishFastTier(uri: string) {
    this.cancelFastTierPublish(uri);
    if (!this.tracksFastTier(uri)) {
      return;
    }
    const document = this._documents.get(uri);
    if (!document) {
      return;
    }
    if (this._fastTier.isWarming(uri)) {
      this.fastTierWarmPublishes.add(uri);
      this.warmFastTier(uri);
      return;
    }
    const skips = this.fastTierSkips.get(uri) ?? 0;
    if (this.newerChangeWaiting(uri) && skips < SparkdownLanguageServerWorkspace.FAST_TIER_SKIPS) {
      this.fastTierSkips.set(uri, skips + 1);
      return;
    }
    this.fastTierSkips.delete(uri);
    profile("start", this._profilerId, "fastTierDiagnostics", uri);
    const fast = this._fastTier.diagnostics(uri)!;
    const baseline = this.projectBaselines.get(uri);
    const project = baseline?.version === document.version ? baseline : undefined;
    const compiled = project?.compiled ?? [];
    const { withheld, superseded, restored } = reconcileLuauSyntax(fast, compiled, document);
    const related = relateFastTier(fast, compiled);
    const raw = [
      ...fast.diagnostics.filter((d) => !withheld.has(d) && !related.yielded.has(d)),
      ...restored,
      ...compiled.filter((d) => !superseded.has(d) && !related.superseded.has(d)),
    ];
    const messages = this.writtenMessagesIn(raw);
    const diagnostics = [
      ...this.withDiagnosticActions(
        [...this.withPlainMessages(raw), ...this.todoNotesFor(uri)],
        uri,
        project?.program,
        messages,
      ),
      ...((project && this._keptRun?.in(uri)) ?? []),
    ];
    this.publishDiagnostics(
      uri,
      diagnostics,
      project?.owner,
      undefined,
      { diagnostics: raw, messages },
    );
    profile("end", this._profilerId, "fastTierDiagnostics", uri, {
      validationNodes: this._documents.validationNodes(uri),
      diagnostics: diagnostics.length,
    });
  }

  protected _runtimeDiagnostics?: RunReport;

  protected static readonly RUN_REPORT_WAIT = 2000;

  protected _keptRun?: KeptRun;

  protected _keptRunExpiry?: ReturnType<typeof setTimeout>;

  protected _fileChanges = 0;

  protected _programFileChanges?: WeakMap<SparkProgram, number>;

  protected get programFileChanges() {
    return (this._programFileChanges ??= new WeakMap());
  }

  protected runtimeMorphDiagnostics(params: RuntimeDiagnosticsParams | undefined) {
    const program = params ? this.compiledProgram(params.program.uri) : undefined;
    if (!params?.morphBakes?.length || !program || this.programFileChanges.get(program) !== this._fileChanges) {
      return new Map<string, MorphEditorDiagnostic[]>();
    }
    return morphEditorDiagnostics(
      params.morphBakes.flatMap((bake) => {
        const image = getContextEntry(program.context, bake.layered ? "layeredimage" : "image", bake.image);
        if (bake.source === undefined || bake.source !== morphSourceToken(program.context, image)) return [];
        const artwork = morphArtworkFiles(program.context, bake);
        return artwork ? [{ variant: bake.variant, ...artwork, diagnostics: bake.diagnostics }] : [];
      }),
    );
  }

  protected runtimeMorphUris(params: RuntimeDiagnosticsParams | undefined): string[] {
    const program = params ? this.compiledProgram(params.program.uri) : undefined;
    if (!params?.morphBakes?.length || !program) return [];
    return params.morphBakes.flatMap((bake) => {
      const artwork = morphArtworkFiles(program.context, bake);
      return artwork ? [artwork.uri, ...Object.values(artwork.files ?? {})].filter((uri): uri is string => !!uri) : [];
    });
  }

  reportRuntimeDiagnostics(params: RuntimeDiagnosticsParams) {
    const last = this._runtimeDiagnostics?.params;
    const uris = new Set([
      ...Object.keys(last?.diagnostics ?? {}),
      ...Object.keys(params.diagnostics ?? {}),
      ...this.runtimeMorphUris(last),
      ...this.runtimeMorphUris(params),
      ...(this._keptRun?.uris() ?? []),
    ]);
    this._runtimeDiagnostics = { params, files: this._fileChanges };
    if (!this.keepMatchingRun() && this._keptRun?.entry !== params.program.uri) {
      this.dropKeptRun();
    }
    this.publishRuntimeDiagnostics(uris, [params.program.uri, last?.program.uri]);
  }

  protected keepMatchingRun(): boolean {
    const report = this.matchingReport();
    if (!report) {
      return false;
    }
    const previous = this._keptRun;
    this.dropKeptRun();
    const run = new KeptRun(report.params.program.uri, report.files);
    for (const uri of [...Object.keys(report.params.diagnostics ?? {}), ...this.runtimeMorphDiagnostics(report.params).keys()]) {
      const reported = this.reportedIn(report, uri);
      run.replace(uri, reported.length > 0 && this.tracksFastTier(uri) ? (previous?.in(uri) ?? []) : reported);
    }
    this._keptRun = run;
    return true;
  }

  protected dropKeptRun() {
    clearTimeout(this._keptRunExpiry);
    this._keptRunExpiry = undefined;
    this._keptRun = undefined;
  }

  protected holdKeptRun() {
    if (this.keepMatchingRun() || !this._keptRun) {
      return;
    }
    if (this._keptRun.files !== this._fileChanges) {
      this.dropKeptRun();
      return;
    }
    this._keptRunExpiry ??= setTimeout(() => {
      const run = this._keptRun;
      this.dropKeptRun();
      if (run) {
        this.publishRuntimeDiagnostics(run.uris(), [run.entry]);
      }
    }, SparkdownLanguageServerWorkspace.RUN_REPORT_WAIT);
  }

  protected publishRuntimeDiagnostics(uris: Iterable<string>, runEntries: (string | undefined)[]) {
    for (const uri of uris) {
      const published = this._lastPublishedDiagnostics.get(uri)?.owner;
      const owner = published === LUAU_DOCUMENT_OWNER ? undefined : published;
      const entries = [
        owner,
        ...runEntries,
        this.getMainScriptUri(uri),
        uri,
      ].filter((candidate): candidate is string => !!candidate && !!this.compiledProgram(candidate));
      const entryUri = entries.find((candidate) => this.compiledProgram(candidate)!.scripts?.[uri] !== undefined) ?? entries[0];
      const program = entryUri ? this.compiledProgram(entryUri) : undefined;
      if (!program || !entryUri) {
        continue;
      }
      this.publishProgramDiagnostics(uri, program, program.uri ?? entryUri);
    }
  }

  protected _entryPrograms = new Map<string, SparkProgram>();

  protected _deletedEntries?: Set<string>;

  protected compiledProgram(uri: string): SparkProgram | undefined {
    return this._entryPrograms.get(uri);
  }

  protected ranProgram(
    ran: RunReport,
    program: SparkProgram,
  ) {
    if (ran.files !== this._fileChanges) {
      return false;
    }
    const { uri, scripts: ranScripts = {} } = ran.params.program;
    if (program.uri && uri && program.uri !== uri) {
      return false;
    }
    const scripts = program.scripts ?? {};
    const names = Object.keys(ranScripts);
    return (
      names.length > 0 &&
      names.length === Object.keys(scripts).length &&
      names.every((name) => scripts[name] === ranScripts[name])
    );
  }

  projectRootOf(
    uri: string,
    program: SparkProgram | undefined = this.program(uri),
  ) {
    return projectRootUri(program?.uri ?? uri);
  }

  codeActions(params: CodeActionParams): CodeAction[] {
    const uri = params.textDocument.uri;
    const sent = new Map<object, Diagnostic>();
    const diagnostics = params.context.diagnostics.map((diagnostic) => {
      const written = this.writtenMessage(uri, diagnostic.range, diagnostic.message);
      if (!written) {
        return diagnostic;
      }
      const restored: ActionableDiagnostic = { ...diagnostic, message: written };
      sent.set(restored, diagnostic);
      return restored;
    });
    const actions = getCodeActions(
      this.document(uri),
      diagnostics,
      this.projectRootOf(uri),
      this.tree(uri),
    );
    return actions.map((action) =>
      action.diagnostics
        ? { ...action, diagnostics: action.diagnostics.map((diagnostic) => sent.get(diagnostic) ?? diagnostic) }
        : action,
    );
  }

  protected withDiagnosticActions<
    T extends ReturnType<SparkdownWorkspace["getDiagnostics"]>[number],
  >(
    diagnostics: T[],
    uri: string,
    program: SparkProgram | undefined,
    writtenMessages: Map<string, MarkupContent> = program ? this.writtenMessagesOf(program, uri) : new Map(),
  ): T[] {
    const document = this.document(uri);
    if (!document || this.clientCapabilities?.textDocument?.codeAction) {
      return diagnostics;
    }
    const projectRoot = this.projectRootOf(uri, program);
    const tree = this.tree(uri);
    return diagnostics.map((diagnostic) => {
      const written =
        typeof diagnostic.message === "string"
          ? writtenMessages.get(this.strippedMessageKey(diagnostic.range, diagnostic.message))
          : undefined;
      const actions = getDiagnosticActions(
        document,
        written ? { ...diagnostic, message: written } : diagnostic,
        projectRoot,
        tree,
      );
      if (actions.length > 0) {
        return { ...diagnostic, data: actions };
      }
      const { data: _data, ...rest } = diagnostic;
      return rest as T;
    });
  }

  protected todoNotesFor(uri: string) {
    const document = this.document(uri);
    if (!document || isLuauFile(uri) || !/todo/i.test(document.getText())) return [];
    return getTodoNotes(document, this.tree(uri));
  }

  override getDiagnostics(program: SparkProgram, uri: string) {
    return [
      ...this.withDiagnosticActions(
        [
          ...super.getDiagnostics(program, uri),
          ...this.morphDiagnosticsFor(program, uri),
          ...this.todoNotesFor(uri),
        ],
        uri,
        program,
      ),
      ...this.runtimeDiagnosticsFor(uri),
    ];
  }

  protected runtimeDiagnosticsFor(uri: string): SparkDiagnostic[] {
    const report = this.matchingReport();
    if (report) {
      return this.reportedIn(report, uri);
    }
    return this.openLuauDocuments.has(uri) ? [] : (this._keptRun?.in(uri) ?? []);
  }

  protected matchingReport(): RunReport | undefined {
    const report = this._runtimeDiagnostics;
    const ran = report && this.compiledProgram(report.params.program.uri);
    return ran && this.ranProgram(report, ran) ? report : undefined;
  }

  protected reportedIn({ params }: RunReport, uri: string): SparkDiagnostic[] {
    const reported = [...(params.diagnostics?.[uri] ?? []), ...(this.runtimeMorphDiagnostics(params).get(uri) ?? [])];
    const seen = new Set<string>();
    const runtime = reported.filter((d) => {
      const key = JSON.stringify([d.severity, d.message, d.range]);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return runtime as SparkDiagnostic[];
  }

  override onCompiledTextDocument(params: {
    textDocument?: { uri: string };
    program: any;
    sources?: Record<string, number>;
  }): void {
    const owner = params.program.uri ?? params.textDocument?.uri;
    if (owner && this._deletedEntries?.has(owner)) {
      return;
    }
    if (params.sources) {
      this.programSources.set(params.program, params.sources);
    }
    this.attachLazyImageData(params.program);
    this.typeWarnings.carry(params.program, owner ? this._entryPrograms.get(owner) : undefined);
    this.carryShownMorphs(params.program, owner ? this._entryPrograms.get(owner) : undefined);
    if (owner) {
      this._entryPrograms.set(owner, params.program);
    }
    this.programFileChanges.set(params.program, this._fileChanges);
    this.holdKeptRun();
    const morphUris = [...this.programMorphEditorDiagnostics(params.program).keys()];
    const noteUris = Object.keys(params.program.scripts ?? {}).filter(
      (uri) => this.isScriptDocument(uri) && this.todoNotesFor(uri).length > 0,
    );
    const uris = new Set([
      ...this._documentVersions.keys(),
      ...Object.keys(params.program.diagnostics ?? {}),
      ...this._lastPublishedDiagnostics.keys(),
      ...morphUris,
      ...noteUris,
    ]);
    for (const uri of uris) {
      const last = this._lastPublishedDiagnostics.get(uri);
      if (hasLuauExtension(uri) && last?.owner === LUAU_DOCUMENT_OWNER) {
        if (last.version === this._documentVersions.get(uri)) {
          this.publishOpenLuauDocument(uri);
        }
        continue;
      }
      if (
        !this.isScriptDocument(uri) &&
        last &&
        last.owner !== owner &&
        !Object.prototype.hasOwnProperty.call(params.program.diagnostics ?? {}, uri) &&
        !morphUris.includes(uri)
      ) {
        continue;
      }
      this.publishProgramDiagnostics(uri, params.program, owner);
    }
    this.bakeProgramMorphs(params.program, owner);
    this.requestRefresh(FoldingRangeRefreshRequest.method);
    this.requestRefresh(SemanticTokensRefreshRequest.method);
  }

  protected requestRefresh(method: string) {
    Promise.resolve(this.sendRequest(method, {})).catch(() => {});
  }

  protected override openDocumentText(uri: string) {
    return this._documents.get(uri)?.getText();
  }

  override onCreatedFile(file: {
    uri: string;
    name: string;
    ext: string;
    type: string;
    src?: string;
    text?: string | undefined;
    version?: number | null;
    languageId?: string | null;
  }) {
    this._fileChanges += 1;
    this.rereadLuauDocuments(file.uri, "file", LUAU_DOCUMENT_DELAY);
    this._deletedEntries?.delete(file.uri);
    if (
      file &&
      file.type === "script" &&
      !hasLuauExtension(file.uri) &&
      file.version !== undefined &&
      file.languageId !== undefined
    ) {
      this._documents.set(
        {
          textDocument: {
            uri: file.uri,
            text: file.text! || "",
            version: file.version,
            languageId: file.languageId,
          },
        },
        { defer: true },
      );
    }
  }

  override onChangedFile(file: {
    uri: string;
    name: string;
    ext: string;
    type: string;
    src?: string;
    text?: string | undefined;
    version?: number | null;
    languageId?: string | null;
  }) {
    this._fileChanges += 1;
    this.rereadLuauDocuments(file.uri, "file", LUAU_DOCUMENT_DELAY);
    this._morphService?.invalidate((entry) => entry.uri === file?.uri);
    if (
      file &&
      file.type === "script" &&
      !hasLuauExtension(file.uri) &&
      file.version !== undefined &&
      file.languageId !== undefined
    ) {
      this._documents.set(
        {
          textDocument: {
            uri: file.uri,
            text: file.text! || "",
            version: file.version,
            languageId: file.languageId,
          },
        },
        { defer: true },
      );
    }
  }

  override onDeletedFile(file: {
    uri: string;
    name: string;
    ext: string;
    type: string;
    src?: string;
    text?: string | undefined;
    version?: number | null;
    languageId?: string | null;
  }) {
    this._fileChanges += 1;
    this.rereadLuauDocuments(file.uri, "file", LUAU_DOCUMENT_DELAY);
    this.luauRereads.forget(file.uri);
    this._morphService?.invalidate((entry) => entry.uri === file.uri);
    const ranScripts = Object.keys(this._entryPrograms.get(file.uri)?.scripts ?? {});
    this._entryPrograms.delete(file.uri);
    if (this._keptRun?.entry === file.uri) {
      this.dropKeptRun();
    }
    (this._deletedEntries ??= new Set()).add(file.uri);
    this._morphBakeBatches?.get(file.uri)?.abort();
    this._morphBakeBatches?.delete(file.uri);
    this._documents.remove({ textDocument: { uri: file.uri } });
    this.typeWarnings.forget(file.uri);
    this.checkedPrograms.delete(file.uri);
    this.luauDocumentDiagnostics.delete(file.uri);
    this.closeFastTier(file.uri);
    this.closedScripts.delete(file.uri);
    this._lastFormattedText.delete(file.uri);
    this.forgetWrittenMessages(file.uri);
    for (const [uri, published] of this._lastPublishedDiagnostics) {
      if (uri !== file.uri && (published.owner !== file.uri || this.tracksFastTier(uri))) continue;
      this.sendNotification(PublishDiagnosticsNotification.method, {
        uri,
        diagnostics: [],
      });
      this._lastPublishedDiagnostics.delete(uri);
      this.forgetWrittenMessages(uri, "push");
    }
    for (const uri of [...this.fastTierEdits.keys()]) {
      const owned = this.projectBaselines.get(uri)?.owner === file.uri;
      if (owned) {
        this.projectBaselines.delete(uri);
      }
      if (owned || this._lastPublishedDiagnostics.get(uri)?.owner === file.uri) {
        this.publishFastTier(uri);
      }
    }
    for (const uri of ranScripts) {
      const last = this._lastPublishedDiagnostics.get(uri);
      if (last?.owner === LUAU_DOCUMENT_OWNER && last.version === this._documentVersions.get(uri)) {
        this.publishOpenLuauDocument(uri);
      }
    }
  }

  private isScriptDocument(uri: string): boolean {
    if (hasLuauExtension(uri)) {
      return false;
    }
    return this.getFileType(uri) === "script" ||
      this._documents.get(uri)?.languageId === "sparkdown";
  }

  private getFileDiagnostics(uri: string) {
    if (!this.isScriptDocument(uri)) {
      return this._lastPublishedDiagnostics.get(uri)?.diagnostics ?? [];
    }
    const mainUri = this.getMainScriptUri(uri);
    const program = this.program(mainUri ?? uri);
    return program ? this.getDiagnostics(program, uri) : [];
  }

  async pullDocumentDiagnostics(
    params: DocumentDiagnosticParams,
  ): Promise<DocumentDiagnosticReport> {
    const uri = params.textDocument.uri;
    const document = this._documents.get(uri);
    if (!document || !this.isScriptDocument(uri)) {
      const published = this._lastPublishedDiagnostics.get(uri);
      const publishedVersion =
        published?.owner === LUAU_DOCUMENT_OWNER ? published.version : undefined;
      return {
        kind: "full",
        ...(publishedVersion != null ? { resultId: `${publishedVersion}` } : {}),
        items: this.getFileDiagnostics(uri),
      } as DocumentDiagnosticReport;
    }
    const program = await this.compile(uri, false);
    const resultId = `${document?.version ?? -1}`;
    if (document && program) {
      const items = this.getDiagnostics(program, uri);
      this.rememberWrittenMessages(program, uri, "pull");
      return {
        kind: "full",
        resultId,
        items,
      } as DocumentDiagnosticReport;
    }
    return { kind: "unchanged", resultId };
  }

  private luauEntries(uri: string): Map<string, boolean> {
    const version = this._documentVersions.get(uri);
    const entries = new Map(
      this.standaloneRootsFor(uri).map((root): [string, boolean] => [root, this.program(root)!.scripts[uri] !== version]),
    );
    const mainUri = this.getMainScriptUri(uri);
    if (mainUri && ![...entries.keys()].some((entry) => this.getMainScriptUri(entry) === mainUri) && !this.typesProgram(mainUri)) {
      return new Map([[mainUri, false], ...entries]);
    }
    return entries;
  }

  protected override async compileChange(uri: string): Promise<void> {
    if (!hasLuauExtension(uri)) {
      return super.compileChange(uri);
    }
    for (const [entry, stale] of this.luauEntries(uri)) {
      const waits = this._pendingChangeCompileUris.has(entry) || this.compilingLatestOf(entry);
      await super.compile(entry, stale || waits);
    }
  }

  override async compile(uri: string, force: boolean): Promise<SparkProgram | undefined> {
    if (hasLuauExtension(uri)) {
      let compiled: SparkProgram | undefined;
      for (const [entry, stale] of this.luauEntries(uri)) {
        compiled = await super.compile(entry, force || stale);
      }
      return compiled;
    }
    if (!this.isScriptDocument(uri)) {
      const mainUri = this.getMainScriptUri(uri);
      return mainUri ? this.program(mainUri) : undefined;
    }
    return super.compile(uri, force);
  }

  public listen(): Disposable {
    (this._connection as any).__textDocumentSync =
      TextDocumentSyncKind.Incremental;
    const disposables: Disposable[] = [];
    disposables.push(
      this._connection.onNotification(
        RuntimeDiagnosticsMessage.method,
        (params: RuntimeDiagnosticsParams) => {
          this.reportRuntimeDiagnostics(params);
        },
      ),
    );
    disposables.push(
      this._connection.onRequest("sparkdown/fileDiagnostics", (params: { uri: string }) => {
        return this.getFileDiagnostics(params.uri);
      }),
    );
    disposables.push(
      this._connection.onRequest(
        DocumentDiagnosticRequest.method,
        (params: DocumentDiagnosticParams) =>
          this.pullDocumentDiagnostics(params),
      ),
    );
    disposables.push(
      this._connection.onRequest(
        CompileProgramMessage.method,
        async (
          params: CompileProgramParams,
        ): Promise<SparkProgram | undefined> => {
          const uri =
            params.textDocument?.uri ?? (params as { uri?: string }).uri;
          if (!uri) {
            return undefined;
          }
          return this.compile(uri, false);
        },
      ),
    );
    disposables.push(
      this._connection.onDidOpenTextDocument((event) => {
        return this.openTextDocument(event);
      }),
    );
    disposables.push(
      this._connection.onDidCloseTextDocument((event) => {
        return this.closeTextDocument(event);
      }),
    );
    disposables.push(
      this._connection.onDidChangeTextDocument((event) => {
        return this.changeTextDocument(event);
      }),
    );
    disposables.push(
      this._connection.onDidChangeWatchedFiles(async (params) => {
        const changes = params.changes;
        await Promise.all(
          changes
            .filter((change) => change.type == FileChangeType.Deleted)
            .map((change) => this.deleteFile(change.uri)),
        );
        await Promise.all(
          changes
            .filter((change) => change.type == FileChangeType.Created)
            .map((change) => this.createFile(change.uri)),
        );
        await Promise.all(
          changes
            .filter((change) => change.type == FileChangeType.Changed)
            .map((change) => this.changeFile(change.uri)),
        );
      }),
    );
    disposables.push(
      this._connection.onRequest(
        "workspace/textDocumentContent",
        (params: { uri: string }) => {
          const document = this._documents.get(params.uri);
          if (!document) {
            throw new ResponseError(
              ErrorCodes.InvalidRequest,
              `Document does not exist: ${params.uri}`,
            );
          }
          const text = document.getText();
          return { text };
        },
      ),
    );
    return Disposable.create(() => {
      for (const disposable of disposables) {
        disposable.dispose();
      }
    });
  }
}
