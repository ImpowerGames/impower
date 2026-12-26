import { ImageVocabularyCache, imageFileForCompiler } from "../utils/prepareImageFile";
import { isRasterImageFile, type ImageSize } from "../utils/imageSize";
import { fontStyleSuffixOf } from "../../attributes/fontFileName";
import { Port1MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port1MessageConnection";
import { WorkerMessageConnection } from "@impower/jsonrpc/src/browser/classes/WorkerMessageConnection";
import { globToRegex } from "@impower/jsonrpc/src/common/utils/globToRegex";
import { TextDocument } from "vscode-languageserver-textdocument";
import type { File,Range } from "../../compiler/index";
import type { MarkupContent, SparkDiagnostic } from "../../compiler/types/diagnosticTypes";
import { AddCompilerFileMessage } from "../../compiler/messages/lifecycleMessages";
import {
  CompiledProgramMessage,
  type CompiledProgramParams,
} from "../../compiler/messages/compilationMessages";
import {
  CompileProgramMessage,
  type CompileProgramResult,
} from "../../compiler/messages/compilationMessages";
import { CompilerInitializeMessage } from "../../compiler/messages/lifecycleMessages";
import { ConfigureCompilerMessage } from "../../compiler/messages/lifecycleMessages";
import {
  LocateProgramMessage,
  type LocateQuery,
} from "../../compiler/messages/compilationMessages";
import {
  PreviewCompileProgramMessage,
  type PreviewCompileProgramResult,
} from "../../compiler/messages/compilationMessages";
import { RemoveCompilerFileMessage } from "../../compiler/messages/lifecycleMessages";
import {
  SelectCompilerDocumentMessage,
  type SelectCompilerDocumentResult,
} from "../../compiler/messages/lifecycleMessages";
import { SelectedCompilerDocumentMessage } from "../../compiler/messages/lifecycleMessages";
import { UpdateCompilerDocumentMessage } from "../../compiler/messages/lifecycleMessages";
import { UpdateCompilerFileMessage } from "../../compiler/messages/lifecycleMessages";
import type { SparkdownDocumentContentChangeEvent } from "../../compiler/documents/SparkdownDocumentRegistry";
import { type SparkdownCompilerConfig } from "../../compiler/types/configTypes";
import type {
  AsyncProgramLocator,
  LineBeat,
  ProgramAddress,
  SourceLocation,
} from "../../compiler/types/programAddress";
import { type SparkProgram } from "../../compiler/types/programTypes";
import { isSameProgram } from "../../compiler/workspace/programSummary";
import { playRefusalOf } from "../../compiler/workspace/programSummary";
import { assetNameOf, encodedAssetNameOf } from "../../attributes/imageFileName";
import { profile } from "../utils/logging/profile";
import { ProgramTransportDecoder } from "../utils/programTransport";
import { debounce } from "../utils/timing/debounce";

const DEBOUNCE_DELAY = 600;

export class CompilerRestartedError extends Error {
  override name = "CompilerRestartedError";
  constructor() {
    super("The compiler's worker was restarted before it answered");
  }
}

const unlessRestarted = (e: unknown) => {
  if (!(e instanceof CompilerRestartedError)) {
    throw e;
  }
};

const OVERTAKEN = Symbol("overtaken");

interface StartedCompile {
  uri: string;
  root: string;
  document: string;
  versions: Map<string, number>;
  filesRevision: number;
  superseded: boolean;
  removed: Set<string>;
}

interface ProgramState {
  program?: SparkProgram;
  version: number;
  compilingDocumentVersion?: number;
  compiledDocumentVersion?: number;
}

export interface ClientCapabilities {
  textDocument?: {
    diagnostic?: {
      dynamicRegistration?: boolean;
      relatedDocumentSupport?: boolean;
      markupMessageSupport?: boolean;
    };
    codeAction?: object;
  };
}

export abstract class SparkdownWorkspace {
  protected _compilerChannelConnection!: Port1MessageConnection;

  protected _compilerInlineWorkerContent: string;

  protected _compilerWorkerUrl?: string;

  protected _compilerWorker?: Worker;

  protected _mirrorDocumentTexts = false;

  protected _documentTexts = new Map<string, TextDocument>();

  protected _configuredDocumentVersions = new Map<string, number>();

  get mainScriptFilename() {
    return "main.sd";
  }

  protected _profilerId?: string;
  get profilerId() {
    return this._profilerId;
  }
  set profilerId(value) {
    this._profilerId = value;
  }

  protected _compilerConfig?: SparkdownCompilerConfig;
  get compilerConfig() {
    return this._compilerConfig;
  }

  protected _clientCapabilities?: ClientCapabilities;
  get clientCapabilities() {
    return this._clientCapabilities;
  }

  protected _scriptFilePattern?: RegExp;

  protected _imageFilePattern?: RegExp;

  protected _audioFilePattern?: RegExp;

  protected _videoFilePattern?: RegExp;

  protected _fontFilePattern?: RegExp;

  protected _worldFilePattern?: RegExp;

  protected _urlTypeCache = new Map<string, string>();

  protected _lastCompiledUri?: string;

  protected _watchedFiles = new Map<string, File>();

  protected _imageVocabularyCache = new ImageVocabularyCache();

  protected _programStates = new Map<string, ProgramState>();

  protected _documentVersions = new Map<string, number>();

  protected _sourceGenerations = new Map<string, number>();

  sourceGeneration(uri: string) {
    return this._sourceGenerations.get(uri) ?? 0;
  }

  protected replaceSource(uri: string) {
    const type = this.getFileType(uri);
    if (type && type !== "script") return;
    this._sourceGenerations.set(uri, this.sourceGeneration(uri) + 1);
  }

  protected openDocumentText(uri: string): string | undefined {
    return this._documentTexts.get(uri)?.getText();
  }

  protected withOpenContent<T extends { uri: string; text?: string; version?: number | null }>(file: T): T {
    if (!this._openDocuments.has(file.uri)) return file;
    const text = this.openDocumentText(file.uri);
    return text === undefined ? file : { ...file, text, version: this._documentVersions.get(file.uri) ?? file.version };
  }

  protected _documentSelected?: {
    file: string;
    line: number;
  };

  protected _openDocuments = new Set<string>();

  protected _onNextCompiled = new Map<
    string,
    ((program: SparkProgram | undefined | typeof OVERTAKEN) => void)[]
  >();

  omitImageData = false;

  slimProgramNotifications = false;

  private _resolveInitializingCompiler!: () => void;

  private _initializingCompiler?: Promise<void>;
  get initializingCompiler() {
    if (this._initializedCompiler) {
      return Promise.resolve();
    }
    return this._initializingCompiler;
  }

  protected _initializedCompiler = false;
  get initializedCompiler() {
    return this._initializedCompiler;
  }

  protected _compilerConfigured = false;
  protected _resolveCompilerConfigured?: () => void;
  protected _compilerConfiguring = new Promise<void>((resolve) => {
    this._resolveCompilerConfigured = resolve;
  });
  get whenCompilerConfigured(): Promise<void> {
    if (this._compilerConfigured) {
      return Promise.resolve();
    }
    return this._compilerConfiguring;
  }

  protected _projectLoaded = false;
  protected _resolveProjectLoaded?: () => void;
  protected _projectLoading = new Promise<void>((resolve) => {
    this._resolveProjectLoaded = resolve;
  });

  protected markProjectLoaded() {
    this._projectLoaded = true;
    this._resolveProjectLoaded?.();
  }

  constructor(compilerInlineWorkerContent: string, profilerId?: string) {
    this._profilerId = profilerId;
    this._compilerInlineWorkerContent = compilerInlineWorkerContent;
    this.startCompilerWorker();
  }

  protected createCompilerWorker(): Worker {
    this._compilerWorkerUrl ??= URL.createObjectURL(
      new Blob([this._compilerInlineWorkerContent], {
        type: "text/javascript",
      }),
    );
    return new Worker(this._compilerWorkerUrl);
  }

  protected startCompilerWorker() {
    const compilerWorker = this.createCompilerWorker();
    compilerWorker.onerror = (e) => {
      console.error(e);
    };
    this._compilerWorker = compilerWorker;
    const channel = new MessageChannel();
    const workerConnection = new WorkerMessageConnection(compilerWorker);
    this._compilerChannelConnection = new Port1MessageConnection(channel.port1);
    if (this._profilerId) {
      this._compilerChannelConnection.profile(
        this._profilerId + " " + "workspace",
      );
    }
    this.connectToWorker(workerConnection, channel.port2);
  }

  async restartCompiler(): Promise<void> {
    const previous = this._compilerChannelConnection;
    this._compilerWorker?.terminate();
    this._initializedCompiler = false;
    this._compilerConfigured = false;
    const resolvePrevious = this._resolveCompilerConfigured;
    this._compilerConfiguring = new Promise<void>((resolve) => {
      this._resolveCompilerConfigured = () => {
        resolve();
        resolvePrevious?.();
      };
    });
    this._programTransport = new ProgramTransportDecoder();
    this.startCompilerWorker();
    this.onCompilerRestarted(this._compilerChannelConnection);
    previous.abandon(new CompilerRestartedError());
    previous.close();
    const config = this._compilerConfig;
    if (!config) {
      return;
    }
    try {
      await this.loadCompiler({
        ...config,
        files: this.currentCompilerFiles(),
        startFrom: this.compileStartFrom(),
      });
    } catch (e) {
      unlessRestarted(e);
      return;
    }
    const uri = this._lastCompiledUri;
    if (uri) {
      await this.compile(uri, true);
    }
  }

  protected currentCompilerFiles(): File[] {
    const files: File[] = [];
    this._configuredDocumentVersions.clear();
    for (const [uri, file] of this._watchedFiles) {
      const document = this._documentTexts.get(uri);
      const current = document
        ? { ...file, text: document.getText(), version: document.version }
        : file;
      if (document) {
        this._configuredDocumentVersions.set(uri, document.version);
      }
      files.push(
        imageFileForCompiler(current, this._compilerConfig?.stripImageData),
      );
    }
    return files;
  }

  protected onCompilerRestarted(_connection: Port1MessageConnection) {}

  protected async connectToWorker(
    workerConnection: WorkerMessageConnection,
    port2: MessagePort,
  ) {
    this._initializingCompiler = new Promise<void>((resolve) => {
      this._resolveInitializingCompiler = resolve;
    });
    await this._compilerChannelConnection.connect(workerConnection, port2);
    await this._compilerChannelConnection.sendRequest(
      CompilerInitializeMessage.type,
      {
        profilerId: this._profilerId,
      },
    );
    this._initializedCompiler = true;
    this._resolveInitializingCompiler();
  }

  async initialize(params: {
    rootUri: string | null;
    capabilities: ClientCapabilities;
    workspaceFolders?:
      | {
          uri: string;
          name: string;
        }[]
      | null;
    initializationOptions?: {
      settings: {
        scriptFiles?: string;
        imageFiles?: string;
        audioFiles?: string;
        videoFiles?: string;
        fontFiles?: string;
        worldFiles?: string;
      };
      uri?: string;
      omitImageData?: boolean;
      slimProgramNotifications?: boolean;
      compileDebounceDelay?: number;
      files?: Omit<File, "type" | "name" | "ext">[];
    } & Omit<SparkdownCompilerConfig, "files">;
  }): Promise<{
    textDocuments?: {
      uri: string;
      text: string;
      version: number | null;
      languageId: string | null;
    }[];
  }> {
    this._clientCapabilities = params.capabilities;
    try {
      return await this.loadProject(params);
    } finally {
      this.markProjectLoaded();
      if (!this._compilerConfig) {
        this._resolveCompilerConfigured?.();
      }
    }
  }

  protected async loadProject(
    params: Parameters<SparkdownWorkspace["initialize"]>[0],
  ): ReturnType<SparkdownWorkspace["initialize"]> {
    if (params.initializationOptions) {
      const {
        omitImageData,
        slimProgramNotifications,
        compileDebounceDelay,
        settings,
        uri,
        ...compilerConfig
      } = params.initializationOptions;
      if (omitImageData != null) {
        this.omitImageData = omitImageData;
      }
      if (slimProgramNotifications != null) {
        this.slimProgramNotifications = slimProgramNotifications;
      }
      if (compileDebounceDelay != null) {
        this._changeCompileDebounceDelay = compileDebounceDelay;
      }
      if (settings) {
        this.loadConfiguration(settings);
      }
      if (compilerConfig.startFrom) {
        this._documentSelected = compilerConfig.startFrom;
      }
      const files = compilerConfig.files
        ? await Promise.all(
            compilerConfig.files.map(async (file) => {
              const uri = file.uri;
              const name = this.getFileName(file.uri);
              let ext = this.getFileExtension(file.uri);
              let type = this.getFileType(file.uri);
              const urlResolved = await this.resolveUrlAssetType(ext, file.text);
              if (urlResolved) {
                type = urlResolved.type;
                ext = urlResolved.ext;
              }
              const [src, text, version, languageId, size] = await Promise.all([
                file.src ?? this.getFileSrc(file.uri),
                type === "script" || type === "text" || ext.toLowerCase() === "svg"
                  ? (file.text ?? this.getFileText(file.uri))
                  : undefined,
                file.version !== undefined
                  ? file.version
                  : this.getFileVersion(file.uri),
                file.languageId !== undefined
                  ? file.languageId
                  : this.getFileLanguageId(file.uri),
                file.width !== undefined && file.height !== undefined
                  ? { width: file.width, height: file.height }
                  : undefined,
              ]);
              const watchedFile = this._imageVocabularyCache.prepare({
                uri,
                name,
                ext,
                type,
                src,
                text,
                version,
                languageId,
                ...size,
              });
              this._watchedFiles.set(watchedFile.uri, watchedFile);
              this.onCreatedFile(watchedFile);
              return imageFileForCompiler(watchedFile, compilerConfig.stripImageData);
            }),
          )
        : undefined;
      const workspace =
        compilerConfig.workspace ??
        params.workspaceFolders?.[0]?.uri ??
        params.rootUri ??
        undefined;
      (async () => {
        await this.loadCompiler({
          ...compilerConfig,
          workspace,
          files,
        });
        if (uri) {
          await this.compile(uri, true);
        }
      })().catch((err) => {
        console.error("compiler configuration failed", err);
      });
      const textDocuments: {
        uri: string;
        text: string;
        version: number | null;
        languageId: string | null;
      }[] = [];
      for (const [, file] of this._watchedFiles) {
        if (
          file &&
          file.version !== undefined &&
          file.languageId !== undefined
        ) {
          textDocuments.push({
            ...file,
            text: file.text || "",
            version: file.version,
            languageId: file.languageId!,
          });
        }
      }
      return { textDocuments };
    }
    return {};
  }

  loadConfiguration(settings: any) {
    const scriptFiles = settings?.scriptFiles;
    if (scriptFiles) {
      this._scriptFilePattern = globToRegex(scriptFiles);
    }
    const imageFiles = settings?.imageFiles;
    if (imageFiles) {
      this._imageFilePattern = globToRegex(imageFiles);
    }
    const audioFiles = settings?.audioFiles;
    if (audioFiles) {
      this._audioFilePattern = globToRegex(audioFiles);
    }
    const videoFiles = settings?.videoFiles;
    if (videoFiles) {
      this._videoFilePattern = globToRegex(videoFiles);
    }
    const fontFiles = settings?.fontFiles;
    if (fontFiles) {
      this._fontFilePattern = globToRegex(fontFiles);
    }
    const worldFiles = settings?.worldFiles;
    if (worldFiles) {
      this._worldFilePattern = globToRegex(worldFiles);
    }
  }

  async loadCompiler(config: SparkdownCompilerConfig) {
    config = { mainScriptFilename: this.mainScriptFilename, ...config };
    this._compilerConfig = config;
    if (!this._initializedCompiler) {
      await this._initializingCompiler;
    }
    return this.configureCompiler(config);
  }

  async configureCompiler(config: SparkdownCompilerConfig) {
    const connection = this._compilerChannelConnection;
    try {
      return await connection.sendRequest(ConfigureCompilerMessage.type, config);
    } finally {
      if (this._compilerChannelConnection === connection) {
        this._compilerConfigured = true;
        this._resolveCompilerConfigured?.();
      }
    }
  }

  async loadFile(file: { uri: string }) {
    const name = this.getFileName(file.uri);
    const type = this.getFileType(file.uri);
    const ext = this.getFileExtension(file.uri);
    const sizeRequested =
      this._imageSizeRequests.has(file.uri) &&
      isRasterImageFile({ type, ext });
    const [src, text, version, languageId, size] = await Promise.all([
      this.getFileSrc(file.uri),
      type === "script" || type === "text" || ext.toLowerCase() === "svg"
        ? this.getFileText(file.uri)
        : undefined,
      this.getFileVersion(file.uri),
      this.getFileLanguageId(file.uri),
      sizeRequested
        ? this.readImageSize({ uri: file.uri, type, ext })
        : undefined,
    ]);

    const loaded = this._imageVocabularyCache.prepare({
      uri: file.uri,
      version,
      name,
      type,
      ext,
      src,
      text,
      languageId,
      ...size,
    });
    if (sizeRequested) {
      this._imageSizesRead.add(loaded);
    }
    return loaded;
  }

  protected _imageSizeRequests = new Set<string>();

  protected _imageSizesRead = new WeakSet<object>();

  protected requestImageSizes(programs: (SparkProgram | undefined)[]) {
    this._imageSizeRequests = new Set(
      programs.flatMap((program) => program?.imageSizeRequests ?? []),
    );
    const unsized: File[] = [];
    for (const uri of this._imageSizeRequests) {
      const file = this._watchedFiles.get(uri);
      if (
        file &&
        isRasterImageFile(file) &&
        (file.width === undefined || file.height === undefined) &&
        !this._imageSizesRead.has(file)
      ) {
        this._imageSizesRead.add(file);
        unsized.push(file);
      }
    }
    if (unsized.length > 0) {
      this.loadImageSizes(unsized).catch((e) => console.error(e));
    }
  }

  protected async readImageSize(file: {
    uri: string;
    type: string;
    ext: string;
  }): Promise<ImageSize | undefined> {
    if (!isRasterImageFile(file)) return undefined;
    try {
      const size = await this.getFileImageSize(file.uri);
      return size && size.width > 0 && size.height > 0
        ? { width: size.width, height: size.height }
        : undefined;
    } catch {
      return undefined;
    }
  }

  protected async loadImageSizes(unsized: File[]) {
    const updated = await Promise.all(
      unsized.map(async (file) => {
        const size = await this.readImageSize(file);
        if (!size) return false;
        return this.trackFileUpdate(file.uri, async () => {
          const current = this._watchedFiles.get(file.uri);
          if (current !== file) {
            return false;
          }
          if (!this._imageSizeRequests.has(file.uri)) {
            this._imageSizesRead.delete(file);
            return false;
          }
          const sized = { ...current, ...size };
          this._watchedFiles.set(file.uri, sized);
          await this.compilerReady();
          await this._compilerChannelConnection
            .sendRequest(UpdateCompilerFileMessage.type, {
              file: imageFileForCompiler(
                sized,
                this._compilerConfig?.stripImageData,
              ),
            })
            .catch(unlessRestarted);
          return true;
        });
      }),
    );
    if (
      updated.some(Boolean) &&
      this._lastCompiledUri &&
      this.holdsScript(this._lastCompiledUri)
    ) {
      await this.debouncedCompile(this._lastCompiledUri, true);
    }
  }

  getDirectoryUri(uri: string): string {
    return uri.split("/").slice(0, -1).join("/");
  }

  getFilenameWithExtension(uri: string): string {
    return uri.split("/").slice(-1).join("");
  }

  protected getEncodedFileName(uri: string): string {
    return encodedAssetNameOf(uri, this.getFileType(uri));
  }

  getFileName(uri: string): string {
    return assetNameOf(uri, this.getFileType(uri));
  }

  getFileType(uri: string): string {
    if (this._scriptFilePattern?.test(uri)) {
      return "script";
    }
    if (this._imageFilePattern?.test(uri)) {
      return "image";
    }
    if (this._audioFilePattern?.test(uri)) {
      return "audio";
    }
    if (this._videoFilePattern?.test(uri)) {
      return "video";
    }
    if (this._fontFilePattern?.test(uri)) {
      return "font";
    }
    if (this._worldFilePattern?.test(uri)) {
      return "world";
    }
    return "";
  }

  getFileExtension(uri: string): string {
    const filename = this.getFilenameWithExtension(uri);
    const dot = filename.lastIndexOf(".");
    return dot < 0 ? "" : filename.slice(dot + 1);
  }

  protected async resolveUrlAssetType(
    ext: string,
    urlText: string | undefined,
  ): Promise<{ type: string; ext: string } | null> {
    if (ext !== "url") {
      return null;
    }
    const url = (urlText ?? "").trim();
    if (!url) {
      return null;
    }
    const urlPath = url.split(/[?#]/)[0] || "";
    const urlExt = this.getFileExtension(urlPath);
    let type = this.getFileType(urlPath);
    if (!urlExt) {
      const headType = await this.resolveUrlTypeViaHead(url);
      if (headType) {
        type = headType;
      }
    }
    return {
      type,
      ext: urlExt || ext,
    };
  }

  protected categoryFromContentType(contentType: string): string {
    const t = (contentType.split(";")[0] || "").trim().toLowerCase();
    if (t.startsWith("image/")) return "image";
    if (t.startsWith("audio/")) return "audio";
    if (t.startsWith("video/")) return "video";
    if (t.startsWith("font/") || t.includes("font")) return "font";
    if (t.startsWith("text/")) return "text";
    return "";
  }

  protected async resolveUrlTypeViaHead(url: string): Promise<string> {
    const cached = this._urlTypeCache.get(url);
    if (cached !== undefined) {
      return cached;
    }
    let category = "";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(url, { method: "HEAD", signal: controller.signal });
      clearTimeout(timer);
      category = this.categoryFromContentType(
        res.headers.get("content-type") || "",
      );
    } catch {
      category = "";
    }
    this._urlTypeCache.set(url, category);
    return category;
  }

  getRenamedUri(uri: string, newName: string): string {
    const filename = this.getFilenameWithExtension(uri);
    const tail = filename.slice(this.getEncodedFileName(uri).length);
    return this.getDirectoryUri(uri) + "/" + newName + tail;
  }

  findFiles(name: string, type: string): string[] {
    const matchingUris: string[] = [];
    for (const uri of this._watchedFiles.keys()) {
      const fileName = this.getFileName(uri);
      const fileType = this.getFileType(uri);
      if (fileName === name && fileType === type) {
        matchingUris.push(uri);
      }
    }
    return matchingUris;
  }

  findFontFamilyFiles(family: string): { uri: string; suffix: string }[] {
    const matches: { uri: string; suffix: string }[] = [];
    for (const uri of this._watchedFiles.keys()) {
      if (this.getFileType(uri) !== "font") {
        continue;
      }
      const suffix = fontStyleSuffixOf(this.getFileName(uri), family);
      if (suffix !== undefined) {
        matches.push({ uri, suffix });
      }
    }
    return matches;
  }

  getMainScriptUri(uri: string): string | undefined {
    if (!uri) {
      return undefined;
    }
    const directoryUri = this.getDirectoryUri(uri);
    const mainScriptUri = directoryUri + "/" + this.mainScriptFilename;
    if (this._watchedFiles.has(mainScriptUri)) {
      return mainScriptUri;
    }
    return this.getMainScriptUri(directoryUri);
  }

  getProgramState(uri: string): ProgramState {
    const state = this._programStates.get(uri);
    if (state) {
      return state;
    }
    const newState = { version: 0 };
    this._programStates.set(uri, newState);
    return newState;
  }

  textDocumentExists(uri: string) {
    return this.textDocumentVersion(uri) != null;
  }

  textDocumentVersion(uri: string) {
    return this._documentVersions.get(uri);
  }

  textDocumentIsOpen(uri: string) {
    return this._openDocuments.has(uri);
  }

  protected async compilerReady() {
    await this.whenCompilerConfigured;
  }

  protected async projectLoaded() {
    if (!this._projectLoaded) {
      await this._projectLoading;
    }
  }

  protected async updateCompilerDocument(
    textDocument: { uri: string; version?: number },
    contentChanges: SparkdownDocumentContentChangeEvent[],
  ) {
    const posted = (async () => {
      await this.compilerReady();
      const configured = this._configuredDocumentVersions.get(
        textDocument.uri,
      );
      if (
        configured != null &&
        textDocument.version != null &&
        textDocument.version <= configured
      ) {
        return undefined;
      }
      this._configuredDocumentVersions.delete(textDocument.uri);
      const answer = this._compilerChannelConnection
        .sendRequest(UpdateCompilerDocumentMessage.type, {
          textDocument,
          contentChanges,
        })
        .catch((e) => {
          if (e instanceof CompilerRestartedError) {
            return undefined;
          }
          throw e;
        });
      return { answer };
    })();
    const update = posted.then((p) => p?.answer);
    this._documentUpdates = update.catch(() => {});
    this._documentUpdatesPosted = posted.then(
      () => {},
      () => {},
    );
    return update;
  }

  protected _documentUpdates: Promise<unknown> = Promise.resolve();

  protected _documentUpdatesPosted: Promise<void> = Promise.resolve();

  protected _programTransport = new ProgramTransportDecoder();

  protected _filesRevision = 0;
  get filesRevision() {
    return this._filesRevision;
  }

  protected _fileUpdates: Promise<unknown> = Promise.resolve();

  protected _fileUpdatesByUri = new Map<string, Promise<unknown>>();

  protected trackFileUpdate<T>(
    uri: string,
    update: () => Promise<T>,
  ): Promise<T> {
    this._filesRevision++;
    const previous = this._fileUpdatesByUri.get(uri);
    const done = previous ? previous.then(() => update()) : update();
    const settled = done.then(
      () => {},
      () => {},
    );
    this._fileUpdatesByUri.set(uri, settled);
    void settled.then(() => {
      if (this._fileUpdatesByUri.get(uri) === settled) {
        this._fileUpdatesByUri.delete(uri);
      }
    });
    this._fileUpdates = Promise.allSettled([this._fileUpdates, done]);
    return done;
  }

  async previewCompile(params: {
    textDocument: { uri: string; version: number };
    contentChanges: SparkdownDocumentContentChangeEvent[];
    startFrom: { file: string; line: number };
  }): Promise<PreviewCompileProgramResult> {
    const { textDocument } = params;
    const current = this._documentVersions.get(textDocument.uri);
    if (current != null && current !== textDocument.version) {
      return { textDocument, outdated: true };
    }
    await this._documentUpdates;
    await this._fileUpdates;
    await this.compilerReady();
    const root = this.getMainScriptUri(textDocument.uri) ?? textDocument.uri;
    profile("start", this._profilerId, "workspace" + " " + "previewCompile", root);
    try {
      const result = await this._compilerChannelConnection.sendRequest(
        PreviewCompileProgramMessage.type,
        { ...params, root: { uri: root } },
      );
      if (!result.program?.summary) {
        this._programTransport.decode(result.program);
      }
      return result;
    } finally {
      profile("end", this._profilerId, "workspace" + " " + "previewCompile", root);
    }
  }

  debouncedCompile = debounce(async (uri: string, force: boolean) => {
    return this.compile(uri, force);
  }, DEBOUNCE_DELAY);

  protected _changeCompileDebounceDelay = 50;
  protected debouncesFromEdit = false;
  protected _changeCompileTimer?: ReturnType<typeof setTimeout>;
  protected _changeCompileDeadline?: number;
  protected _changeCompileQuietAt?: number;
  protected _pendingChangeCompileUris = new Set<string>();
  protected _changeCompileRunning = false;
  protected _changeCompileDue = false;
  protected _compilesInFlight = 0;
  protected _compilesStarted = new Set<StartedCompile>();
  protected _compileSettledWaiters: (() => void)[] = [];

  protected scheduleChangeCompile(
    uri: string,
    changedAt?: number,
    delay = this._changeCompileDebounceDelay,
  ) {
    this._pendingChangeCompileUris.add(uri);
    const now = Date.now();
    const wait = Math.max(0, delay);
    const elapsed =
      changedAt == null ? 0 : Math.min(wait, Math.max(0, now - changedAt));
    this._changeCompileQuietAt = now - elapsed + wait;
    this._changeCompileDeadline ??= now - elapsed + wait * 4;
    this.armChangeCompiles();
  }

  protected armChangeCompiles() {
    if (this._changeCompileTimer != null) {
      clearTimeout(this._changeCompileTimer);
      this._changeCompileTimer = undefined;
    }
    if (this._changeCompileRunning || this._compilesInFlight > 0) {
      this._changeCompileDue = true;
      return;
    }
    this._changeCompileDue = false;
    if (this._pendingChangeCompileUris.size === 0) {
      this._changeCompileDeadline = undefined;
      this._changeCompileQuietAt = undefined;
      return;
    }
    const wait =
      Math.min(this._changeCompileQuietAt ?? 0, this._changeCompileDeadline ?? 0) -
      Date.now();
    if (wait <= 0) {
      this.runChangeCompiles();
      return;
    }
    this._changeCompileTimer = setTimeout(() => {
      this._changeCompileTimer = undefined;
      this.armChangeCompiles();
    }, wait);
  }

  protected runChangeCompiles() {
    this._changeCompileDeadline = undefined;
    this._changeCompileQuietAt = undefined;
    this._changeCompileRunning = true;
    const pendingUris = Array.from(this._pendingChangeCompileUris);
    void (async () => {
      for (const pendingUri of pendingUris) {
        this._pendingChangeCompileUris.delete(pendingUri);
        if (this.compilingVersionOf(pendingUri)) {
          continue;
        }
        try {
          await this.compile(pendingUri, false);
        } catch (e) {
          console.error(e);
        }
      }
    })().finally(() => {
      this._changeCompileRunning = false;
      if (this._changeCompileDue) {
        this.armChangeCompiles();
      }
      this.settleCompileWaiters();
    });
  }

  protected changeCompileScheduledFor(uri: string): boolean {
    const root = this.getMainScriptUri(uri) ?? uri;
    for (const pending of this._pendingChangeCompileUris) {
      if (pending === uri || (this.getMainScriptUri(pending) ?? pending) === root) {
        return true;
      }
    }
    return false;
  }

  protected compilingCurrent(uri: string): boolean {
    const root = this.getMainScriptUri(uri) ?? uri;
    for (const started of this._compilesStarted) {
      if (
        started.root === root &&
        started.filesRevision === this._filesRevision &&
        Array.from(this._documentVersions).every(
          ([uri, version]) => started.versions.get(uri) === version,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  protected compilingVersionOf(uri: string): boolean {
    const compiling = this._programStates.get(uri)?.compilingDocumentVersion;
    return compiling != null && this._documentVersions.get(uri)! <= compiling;
  }

  protected startDocumentCompile(started: StartedCompile, document: string) {
    this._compilesStarted.delete(started);
    started.document = document;
    started.superseded = false;
    this._compilesStarted.add(started);
    return this.compileDocument(document);
  }

  protected newerCompileOf(started: StartedCompile): boolean {
    const compiling = Array.from(this._compilesStarted).filter(
      ({ document }) => document === started.document,
    );
    return started.superseded || compiling.at(-1) !== started;
  }

  protected acceptCompile(
    started: StartedCompile,
    result: CompileProgramResult,
  ): boolean {
    const { document, removed } = started;
    if (
      this.newerCompileOf(started) ||
      removed.has(document) ||
      Object.keys(result.program?.scripts ?? {}).some((uri) => removed.has(uri))
    ) {
      return false;
    }
    for (const other of this._compilesStarted) {
      if (other !== started && other.document === document) {
        other.superseded = true;
      }
    }
    if (this._sentFilesRevisions.has(result)) {
      this._compiledFilesRevisions.set(
        document,
        this._sentFilesRevisions.get(result),
      );
    }
    return true;
  }

  protected endUnaccepted(
    started: StartedCompile,
    answer: undefined | typeof OVERTAKEN,
  ) {
    const { uri, root } = started;
    const state = this._programStates.get(uri);
    if (state) {
      state.compilingDocumentVersion = Array.from(this._compilesStarted)
        .filter((other) => other !== started && other.uri === uri)
        .at(-1)
        ?.versions.get(uri);
    }
    for (const waitingUri of new Set([uri, root])) {
      const callbacks = this._onNextCompiled.get(waitingUri);
      this._onNextCompiled.delete(waitingUri);
      callbacks?.forEach((c) => c(answer));
    }
  }

  protected dropOvertaken(started: StartedCompile) {
    this.endUnaccepted(started, OVERTAKEN);
    const last = this._lastCompiledUri;
    if (
      !this.newerCompileOf(started) &&
      this.holdsScript(started.root) &&
      !(last && (this.getMainScriptUri(last) ?? last) === started.root)
    ) {
      this.scheduleChangeCompile(
        this.holdsScript(started.uri) ? started.uri : started.root,
      );
    }
  }

  protected async programOfNewerCompile(
    uri: string,
  ): Promise<SparkProgram | undefined> {
    while (this.compilingCurrent(uri)) {
      await this.nextCompileSettled();
    }
    const program = this._programStates.get(uri)?.program;
    return program && this.programCurrent(program) ? program : undefined;
  }

  protected nextCompileSettled(): Promise<void> {
    return new Promise((resolve) => this._compileSettledWaiters.push(resolve));
  }

  protected settleCompileWaiters() {
    for (const resolve of this._compileSettledWaiters.splice(0)) {
      resolve();
    }
  }

  private standaloneRootsFor(uri: string): string[] {
    const roots: string[] = [];
    for (const [root, { program }] of this._programStates) {
      if (program?.uri === root && Object.hasOwn(program.scripts, uri) && this.holdsScript(root)) {
        roots.push(root);
      }
    }
    return roots;
  }

  protected compileEntryFor(uri: string): string {
    if (this.getMainScriptUri(uri)) return uri;
    const roots = this.standaloneRootsFor(uri);
    return roots.includes(uri) ? uri : roots[0] ?? uri;
  }

  async compile(
    uri: string,
    force: boolean,
  ): Promise<SparkProgram | undefined> {
    let anyDocChanged = false;
    for (let [documentUri] of this._programStates) {
      const state = this.getProgramState(documentUri);
      const current = this._documentVersions.get(documentUri);
      if (current != null && state.compiledDocumentVersion !== current) {
        anyDocChanged = true;
      }
    }
    const state = this.getProgramState(uri);
    if (!force && !anyDocChanged && state.program && this.programCurrent(state.program)) {
      const nextCompiledCallbacks = this._onNextCompiled.get(uri);
      if (nextCompiledCallbacks) {
        this._onNextCompiled.delete(uri);
        nextCompiledCallbacks.forEach((c) => c?.(state.program));
      }
      return state.program;
    }
    if (
      !force &&
      (this._pendingChangeCompileUris.has(uri) || this.compilingVersionOf(uri))
    ) {
      const program = await new Promise<
        SparkProgram | undefined | typeof OVERTAKEN
      >((resolve) => {
        const nextCompiledCallbacks = this._onNextCompiled.get(uri) || [];
        nextCompiledCallbacks.push(resolve);
        this._onNextCompiled.set(uri, nextCompiledCallbacks);
      });
      if (program === OVERTAKEN) {
        return (
          (await this.programOfNewerCompile(uri)) ?? this.compile(uri, false)
        );
      }
      return program && !this.programCurrent(program)
        ? this.compile(uri, false)
        : program;
    }
    const compiled = await this.startCompile(uri);
    return compiled || force ? compiled : this.programOfNewerCompile(uri);
  }

  protected async startCompile(uri: string): Promise<SparkProgram | undefined> {
    const state = this.getProgramState(uri);
    profile("start", this._profilerId, "workspace" + " " + "compile", uri);
    this._compilesInFlight++;
    const mainScriptUri = this.getMainScriptUri(uri);
    const started: StartedCompile = {
      uri,
      root: mainScriptUri ?? uri,
      document: mainScriptUri ?? uri,
      versions: new Map(this._documentVersions),
      filesRevision: this._filesRevision,
      superseded: false,
      removed: new Set(),
    };
    this._compilesStarted.add(started);
    try {
      state.compilingDocumentVersion = this._documentVersions.get(uri);
      let result: CompileProgramResult | undefined = undefined;
      let programUnchanged = false;
      let storyUnchanged = false;
      try {
        if (mainScriptUri) {
          result = await this.startDocumentCompile(started, mainScriptUri);
          const accepted = this.acceptCompile(started, result);
          if (
            started.removed.has(uri) ||
            (!accepted && (uri === mainScriptUri || result.program?.scripts[uri] != null))
          ) {
            this.dropOvertaken(started);
            return undefined;
          }
          const previousProgram = this._programStates.get(mainScriptUri)?.program;
          programUnchanged = result.program === previousProgram;
          storyUnchanged = !accepted || isSameProgram(result.program, previousProgram);
          if (accepted) {
            this.getProgramState(mainScriptUri).program = result.program;
          }
          if (accepted && result.program.scripts) {
            for (const [uri, version] of Object.entries(result.program.scripts)) {
              const state = this.getProgramState(uri);
              state.program = result.program;
              state.compilingDocumentVersion = undefined;
              state.compiledDocumentVersion = version;
              if (!programUnchanged) {
                state.version++;
              }
              this._onNextCompiled.get(uri)?.forEach((c) => c?.(result?.program));
              this._onNextCompiled.delete(uri);
            }
          }
        }
        if (uri !== mainScriptUri && result?.program?.scripts[uri] == null) {
          if (
            this.publishesStoryOfStandaloneCompiles &&
            mainScriptUri &&
            result?.program &&
            !storyUnchanged
          ) {
            this.publishCompiled(mainScriptUri, result, false);
          }
          result = await this.startDocumentCompile(started, uri);
          if (!this.acceptCompile(started, result)) {
            this.dropOvertaken(started);
            return undefined;
          }
          const state = this.getProgramState(uri);
          programUnchanged = result.program === state.program;
          state.program = result.program;
          state.compilingDocumentVersion = undefined;
          state.compiledDocumentVersion = result.program?.scripts[uri];
          if (!programUnchanged) {
            state.version++;
          }
          this._onNextCompiled.get(uri)?.forEach((c) => c?.(result?.program));
          this._onNextCompiled.delete(uri);
        }
      } catch (e) {
        this.endUnaccepted(
          started,
          this.newerCompileOf(started) ? OVERTAKEN : undefined,
        );
        if (e instanceof CompilerRestartedError) {
          return undefined;
        }
        throw e;
      }
      this.requestImageSizes([
        mainScriptUri ? this.getProgramState(mainScriptUri).program : undefined,
        result?.program,
      ]);
      if (result?.program) {
        this.publishCompiled(uri, result, programUnchanged);
      }
      return result?.program;
    } finally {
      profile("end", this._profilerId, "workspace" + " " + "compile", uri);
      this._compilesInFlight--;
      this._compilesStarted.delete(started);
      if (
        this._changeCompileDue &&
        !this._changeCompileRunning &&
        this._compilesInFlight === 0
      ) {
        this.armChangeCompiles();
      }
      this.settleCompileWaiters();
    }
  }

  protected programCurrent(program: SparkProgram): boolean {
    return (
      this._programStates.get(program.uri)?.program === program &&
      this._compiledFilesRevisions.get(program.uri) === this._filesRevision &&
      this.scriptsCurrent(program.scripts)
    );
  }

  protected scriptsCurrent(scripts: SparkProgram["scripts"] = {}): boolean {
    return Object.entries(scripts).every(([scriptUri, version]) => {
      const current = this._documentVersions.get(scriptUri);
      return current == null || current === version;
    });
  }

  protected publishesStoryOfStandaloneCompiles = false;

  protected publishCompiled(
    uri: string,
    result: CompileProgramResult,
    programUnchanged: boolean,
  ) {
    const state = this.getProgramState(uri);
    if (!programUnchanged) {
      result.program.version = state.version;
    }
    const notificationParams: CompiledProgramParams = this
      .slimProgramNotifications
      ? {
          ...result,
          program: {
            uri: result.program.uri,
            scripts: result.program.scripts,
            files: {},
            version: result.program.version,
            playRefusal: playRefusalOf(result.program),
            frontMatter: result.program.frontMatter,
          },
        }
      : result;
    this.sendNotification(CompiledProgramMessage.method, notificationParams);
    this.onCompiledTextDocument({
      textDocument: { uri },
      program: result.program,
      ...(notificationParams.sources ? { sources: notificationParams.sources } : {}),
    });
  }

  protected _strippedMarkdown?: Map<string, string>;

  stripMarkdown(markdown: string): string {
    if (!markdown) return "";
    const memo = (this._strippedMarkdown ??= new Map());
    const known = memo.get(markdown);
    if (known !== undefined) return known;
    const stripped = this.strippedMarkdown(markdown);
    if (memo.size >= 4096) memo.clear();
    memo.set(markdown, stripped);
    return stripped;
  }

  protected strippedMarkdown(markdown: string): string {
    let output = markdown;

    output = output.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");

    output = output.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

    output = output.replace(/^\s*>\s+/gm, "");

    output = output.replace(/^#{1,6}\s+(.*)$/gm, "$1");

    output = output.replace(/([\*_]{1,3})(\S.*?\S{0,1})\1/g, "$2");

    output = output.replace(/`(.+?)`/g, "'$1'");

    output = output.replace(/```([\s\S]*?)```/g, "$1");

    output = output.replace(/^([\s\t]*[\*\-\_]){3,}\s*$/gm, "");

    output = output.replace(/^[\s\t]*[\*\-\+]\s+/gm, "");
    output = output.replace(/^[\s\t]*\d+\.\s+/gm, "");

    return output.trim();
  }

  protected _strippedMessages?: Map<string, Map<string, MarkupContent>>;

  strippedMessageKey(range: Range, message: string): string {
    return `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character} ${message}`;
  }

  writtenMessage(uri: string, range: Range, message: string): MarkupContent | undefined {
    const key = this.strippedMessageKey(range, message);
    return (
      this._strippedMessages?.get(`push ${uri}`)?.get(key) ?? this._strippedMessages?.get(`pull ${uri}`)?.get(key)
    );
  }

  protected forgetWrittenMessages(uri: string, delivery?: "push" | "pull") {
    if (delivery !== "pull") {
      this._strippedMessages?.delete(`push ${uri}`);
    }
    if (delivery !== "push") {
      this._strippedMessages?.delete(`pull ${uri}`);
    }
  }

  protected writtenMessagesOf(program: SparkProgram, uri: string): Map<string, MarkupContent> {
    return this.writtenMessagesIn(program.diagnostics?.[uri] ?? []);
  }

  protected writtenMessagesIn(diagnostics: readonly SparkDiagnostic[]): Map<string, MarkupContent> {
    const written = new Map<string, MarkupContent>();
    if (this.clientCapabilities?.textDocument?.diagnostic?.markupMessageSupport) {
      return written;
    }
    for (const d of diagnostics) {
      if (typeof d.message !== "string") {
        written.set(this.strippedMessageKey(d.range, this.stripMarkdown(d.message.value)), d.message);
      }
    }
    return written;
  }

  protected rememberWrittenMessages(program: SparkProgram, uri: string, delivery: "push" | "pull") {
    this.rememberWrittenIn(uri, delivery, program.diagnostics?.[uri] ?? []);
  }

  protected rememberWrittenIn(
    uri: string,
    delivery: "push" | "pull",
    diagnostics: readonly SparkDiagnostic[],
    written: Map<string, MarkupContent> = this.writtenMessagesIn(diagnostics),
  ) {
    if (written.size > 0) {
      (this._strippedMessages ??= new Map()).set(`${delivery} ${uri}`, written);
    } else {
      this._strippedMessages?.delete(`${delivery} ${uri}`);
    }
  }

  getDiagnostics(program: SparkProgram, uri: string) {
    return this.withPlainMessages(program.diagnostics?.[uri] || []);
  }

  protected withPlainMessages(diagnostics: SparkDiagnostic[]): SparkDiagnostic[] {
    if (this.clientCapabilities?.textDocument?.diagnostic?.markupMessageSupport) {
      return diagnostics;
    }
    return diagnostics.map((d) =>
      typeof d.message === "string" ? d : { ...d, message: this.stripMarkdown(d.message.value) },
    );
  }

  protected async compileDocument(uri: string) {
    await this.compilerReady();
    await this._documentUpdatesPosted;
    this._lastCompiledUri = uri;
    const filesRevision = this._fileUpdatesByUri.size ? undefined : this._filesRevision;
    const startFrom = this.compileStartFrom();
    this._lastCompileStartFrom = startFrom;
    const generations = new Map(this._sourceGenerations);
    const updating = new Set(this._fileUpdatesByUri.keys());
    const result: CompileProgramResult & Pick<CompiledProgramParams, "sources"> =
      await this._compilerChannelConnection.sendRequest(
        CompileProgramMessage.type,
        {
          textDocument: { uri },
          startFrom,
        },
      );
    if (!result.program?.summary) {
      this._programTransport.decode(result.program);
    }
    const scripts = Object.keys(result.program?.scripts ?? {}).filter((script) => !updating.has(script));
    const stamped = {
      ...result,
      sources: Object.fromEntries(scripts.map((script) => [script, generations.get(script) ?? 0])),
    };
    this._sentFilesRevisions.set(stamped, filesRevision);
    return stamped;
  }

  locatorOf(program: SparkProgram): AsyncProgramLocator {
    const ask = async (query: LocateQuery) => {
      try {
        const [answer] = await this._compilerChannelConnection.sendRequest(
          LocateProgramMessage.type,
          { program: program.uri, queries: [query] },
        );
        return answer ?? undefined;
      } catch (e) {
        unlessRestarted(e);
        return undefined;
      }
    };
    return {
      addressAt: async (uri, line, query) =>
        (await ask({ addressAt: { uri, line, query } })) as
          | ProgramAddress
          | undefined,
      locationOf: async (address) =>
        (await ask({ locationOf: address })) as SourceLocation | undefined,
      beatAt: async (uri, line, query) =>
        (await ask({ beatAt: { uri, line, query } })) as LineBeat | undefined,
    };
  }

  protected _lastCompileStartFrom?: { file: string; line: number };

  protected compileAnswersEditSelection(uri: string) {
    const version = this._documentVersions.get(uri);
    const state = this.getProgramState(uri);
    if (
      state.compilingDocumentVersion != null &&
      state.compilingDocumentVersion === version
    ) {
      const sent = this._lastCompileStartFrom;
      const now = this.compileStartFrom();
      return sent?.file === now?.file && sent?.line === now?.line;
    }
    if (state.compiledDocumentVersion === version) {
      return false;
    }
    return this._pendingChangeCompileUris.has(uri);
  }

  protected _selectionsReceived = 0;
  protected _pointSelectionPublished = 0;

  protected receiveSelection() {
    return ++this._selectionsReceived;
  }

  protected publishSelection(
    received: number,
    result: SelectCompilerDocumentResult,
    movesCompilePoint: boolean,
  ) {
    if (received < this._pointSelectionPublished) {
      return;
    }
    if (movesCompilePoint) {
      this._pointSelectionPublished = received;
    }
    this.sendNotification(SelectedCompilerDocumentMessage.method, result);
  }

  protected compileStartFrom() {
    return this._documentSelected;
  }

  protected movesCompilePoint(_params: { userEvent?: boolean }): boolean {
    return true;
  }

  program(uri: string) {
    return this.getProgramState(uri).program;
  }

  protected _compiledFilesRevisions = new Map<string, number | undefined>();

  protected _sentFilesRevisions = new WeakMap<
    CompileProgramResult,
    number | undefined
  >();

  async currentProgram(
    uri: string,
    options?: { debounced?: boolean },
  ): Promise<SparkProgram | undefined> {
    for (;;) {
      await this._fileUpdates;
      const entry = this.compileEntryFor(uri);
      const program = this.program(entry);
      if (program && this.programCurrent(program)) {
        return program;
      }
      if (
        !(options?.debounced && this.changeCompileScheduledFor(entry)) &&
        !this.compilingCurrent(entry)
      ) {
        return (
          (await this.compile(entry, true)) ?? this.programAfterOvertaken(uri)
        );
      }
      await this.nextCompileSettled();
    }
  }

  protected async programAfterOvertaken(
    uri: string,
  ): Promise<SparkProgram | undefined> {
    await this._fileUpdates;
    const entry = this.compileEntryFor(uri);
    return (
      (await this.programOfNewerCompile(entry)) ?? this.compile(entry, false)
    );
  }

  protected holdsScript(uri: string) {
    return this.textDocumentExists(uri) || this._watchedFiles.has(uri);
  }

  async openTextDocument(params: {
    textDocument: {
      uri: string;
      languageId: string;
      version: number;
      text: string;
    };
  }) {
    const textDocument = params.textDocument;
    this._openDocuments.add(textDocument.uri);
    this._documentVersions.set(textDocument.uri, textDocument.version);
    this._configuredDocumentVersions.delete(textDocument.uri);
    if (this._mirrorDocumentTexts) {
      this._documentTexts.set(
        textDocument.uri,
        TextDocument.create(
          textDocument.uri,
          textDocument.languageId,
          textDocument.version,
          textDocument.text,
        ),
      );
    }
    this.updateCompilerDocument(textDocument, [
      { text: textDocument.text },
    ]).then(() => {
      this.debouncedCompile(textDocument.uri, false);
    });
    this.onOpenTextDocument(params);
  }

  async closeTextDocument(params: {
    textDocument: {
      uri: string;
    };
  }) {
    const textDocument = params.textDocument;
    this._openDocuments.delete(textDocument.uri);
    this.replaceSource(textDocument.uri);
    this.onCloseTextDocument(params);
  }

  async changeTextDocument(params: {
    textDocument: {
      uri: string;
      version: number;
    };
    contentChanges: SparkdownDocumentContentChangeEvent[];
    changedAt?: number;
    acceptsCompletion?: boolean;
  }) {
    const textDocument = params.textDocument;
    const contentChanges = params.contentChanges;
    this._documentVersions.set(textDocument.uri, textDocument.version);
    const mirrored = this._documentTexts.get(textDocument.uri);
    if (mirrored) {
      TextDocument.update(mirrored, contentChanges, textDocument.version);
    }
    this.updateCompilerDocument(textDocument, contentChanges).catch((e) =>
      console.error(e),
    );
    const roots = this.getMainScriptUri(textDocument.uri) ? [] : this.standaloneRootsFor(textDocument.uri);
    for (const uri of roots.length ? roots : [textDocument.uri]) {
      this.scheduleChangeCompile(
        uri,
        this.debouncesFromEdit ? params.changedAt : undefined,
        params.acceptsCompletion ? 0 : undefined,
      );
    }
    this.onChangeTextDocument(params);
  }

  async compileTextDocument(params: { textDocument: { uri: string } }) {
    const { textDocument } = params;
    this.compile(this.compileEntryFor(textDocument.uri), true);
  }

  async selectTextDocument(params: {
    textDocument: { uri: string };
    selectedRange: Range;
    docChanged: boolean;
    userEvent?: boolean;
  }) {
    const { textDocument, selectedRange } = params;
    const received = this.receiveSelection();
    const movesCompilePoint = this.movesCompilePoint(params);
    if (movesCompilePoint) {
      this._documentSelected = {
        file: textDocument.uri,
        line: selectedRange.start.line,
      };
    }
    if (
      movesCompilePoint &&
      params.docChanged &&
      this.compileAnswersEditSelection(textDocument.uri)
    ) {
      const result: SelectCompilerDocumentResult = {
        ...params,
        programOutdated: true,
      };
      this.publishSelection(received, result, movesCompilePoint);
      return result;
    }
    await this.compilerReady();
    let result: SelectCompilerDocumentResult;
    try {
      result = await this._compilerChannelConnection.sendRequest(
        SelectCompilerDocumentMessage.type,
        params,
      );
    } catch (e) {
      if (!(e instanceof CompilerRestartedError)) {
        throw e;
      }
      return { ...params };
    }
    this.publishSelection(received, result, movesCompilePoint);
    return result;
  }

  async createFile(uri: string) {
    if (!this._openDocuments.has(uri)) this.replaceSource(uri);
    const file = await this.trackFileUpdate(uri, async () => {
      await this.projectLoaded();
      if (this.getFileType(uri) === "script" && !this._openDocuments.has(uri)) {
        this._documentVersions.set(uri, 0);
      }
      this._configuredDocumentVersions.delete(uri);
      const file = await this.loadFile({ uri });
      this._watchedFiles.set(uri, file);
      const applied = this.withOpenContent(file);
      if (this.getFileType(uri) === "script" && !this._openDocuments.has(uri)) {
        this._documentVersions.set(uri, file.version ?? 0);
      }
      this.onCreatedFile(applied);
      await this.compilerReady();
      await this._compilerChannelConnection
        .sendRequest(AddCompilerFileMessage.type, {
          file: imageFileForCompiler(
            applied,
            this._compilerConfig?.stripImageData,
          ),
        })
        .catch(unlessRestarted);
      return file;
    });
    if (
      this._lastCompiledUri &&
      this.holdsScript(this._lastCompiledUri)
    ) {
      await this.debouncedCompile(this._lastCompiledUri, true);
    }
    return file;
  }

  protected changesFromFile(uri: string) {
    const type = this.getFileType(uri);
    return Boolean(type && (type !== "script" || !this._openDocuments.has(uri)));
  }

  async changeFile(uri: string) {
    if (this._projectLoaded && !this.changesFromFile(uri)) {
      return this._watchedFiles.get(uri);
    }
    this.replaceSource(uri);
    const file = await this.trackFileUpdate(uri, async () => {
      if (!this._projectLoaded) {
        await this.projectLoaded();
        if (!this.changesFromFile(uri)) {
          return undefined;
        }
      }
      const file = await this.loadFile({ uri });
      this._watchedFiles.set(uri, file);
      const applied = this.withOpenContent(file);
      if (!this._openDocuments.has(uri)) {
        this._documentTexts.delete(uri);
        this._documentVersions.set(uri, file.version ?? 0);
      }
      this.onChangedFile(applied);
      await this.compilerReady();
      await this._compilerChannelConnection
        .sendRequest(UpdateCompilerFileMessage.type, {
          file: imageFileForCompiler(
            applied,
            this._compilerConfig?.stripImageData,
          ),
        })
        .catch(unlessRestarted);
      return file;
    });
    if (!file) {
      return this._watchedFiles.get(uri);
    }
    if (
      this._lastCompiledUri &&
      this.holdsScript(this._lastCompiledUri)
    ) {
      await this.debouncedCompile(this._lastCompiledUri, true);
    }
    return file;
  }

  async deleteFile(uri: string) {
    this.replaceSource(uri);
    const generation = this.sourceGeneration(uri);
    const deletedFile = await this.trackFileUpdate(uri, async () => {
      await this.projectLoaded();
      if (this._openDocuments.has(uri) && this.sourceGeneration(uri) !== generation) {
        this._watchedFiles.delete(uri);
        return undefined;
      }
      const deletedFile = this._watchedFiles.get(uri);
      this._imageVocabularyCache.delete(uri);
      this._watchedFiles.delete(uri);
      this._programStates.delete(uri);
      for (const started of this._compilesStarted) {
        started.removed.add(uri);
      }
      this._documentVersions.delete(uri);
      this._documentTexts.delete(uri);
      this._configuredDocumentVersions.delete(uri);
      if (this._documentSelected?.file === uri) {
        this._documentSelected = undefined;
      }
      if (deletedFile) {
        this.onDeletedFile(deletedFile!);
      }
      await this.compilerReady();
      await this._compilerChannelConnection
        .sendRequest(RemoveCompilerFileMessage.type, {
          file: { uri },
        })
        .catch(unlessRestarted);
      return deletedFile;
    });
    if (
      this._lastCompiledUri &&
      this.holdsScript(this._lastCompiledUri)
    ) {
      await this.debouncedCompile(this._lastCompiledUri, true);
    }
    return deletedFile;
  }

  onOpenTextDocument(_params: {
    textDocument: {
      uri: string;
      languageId: string;
      version: number;
      text: string;
    };
  }) {}

  onCloseTextDocument(_params: {
    textDocument: {
      uri: string;
    };
  }) {}

  onChangeTextDocument(_params: {
    textDocument: {
      uri: string;
      version: number;
    };
    contentChanges: SparkdownDocumentContentChangeEvent[];
  }) {}

  onCompiledTextDocument(_params: {
    textDocument: { uri: string };
    program: SparkProgram;
    sources?: Record<string, number>;
  }) {}

  onDeletedFile(_file: File) {}

  onChangedFile(_file: File) {}

  onCreatedFile(_file: File) {}

  abstract sendRequest<P, M extends string, R>(
    method: M,
    params: P,
  ): Promise<R>;

  abstract sendNotification<P, M extends string>(
    method: M,
    params: P,
  ): Promise<void>;

  abstract getFileText(uri: string): Promise<string>;

  abstract getFileSrc(uri: string): Promise<string>;

  abstract getFileVersion(uri: string): Promise<number>;

  abstract getFileLanguageId(uri: string): Promise<string>;

  async getFileBytes(_uri: string): Promise<string | undefined> {
    return undefined;
  }

  async getFileImageSize(_uri: string): Promise<ImageSize | null | undefined> {
    return undefined;
  }
}
