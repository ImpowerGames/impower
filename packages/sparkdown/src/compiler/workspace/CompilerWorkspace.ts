import type { Tree } from "@lezer/common";
import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import { cloneBuiltinStructs } from "../builtins/builtinStructs";
import type { PreludeProvider } from "../builtins/preludeTypes";
import { lineSourceOf } from "../diagnostics/compilerDiagnostics";
import { type LoweredStatements } from "../diagnostics/loweringDiagnostics";
import { PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import type { CompiledBlock, CompilationConfig } from "../documents/annotators/CompilationAnnotator";
import type { ValidationAnnotatorConfig } from "../documents/annotators/ValidationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { SparkdownFileRegistry } from "../documents/SparkdownFileRegistry";
import type {
  AddCompilerFileParams,
  RemoveCompilerFileParams,
  UpdateCompilerDocumentParams,
  UpdateCompilerFileParams,
} from "../messages/lifecycleMessages";
import { getContextEntry } from "../syntax/contextEntries";
import { collectLayoutElementNames, structElementNames } from "../syntax/layoutElementNames";
import {
  displayScriptPath,
  hasLuauExtension,
  hasUnreadLuauExtension,
  projectRootUri,
} from "../syntax/parser";
import { builtinTypeNames, NO_NAMES, type NameSet } from "../syntax/ruleNames";
import type { SparkdownCompilerConfig } from "../types/configTypes";
import type { ScriptDeclarations } from "../types/declarationTypes";
import { LANGUAGE_NAME } from "../types/documentTypes";
import { SYNTH_TYPE, type SynthHost } from "../types/inspectionTypes";
import type { ScriptStructure } from "../types/programAddress";
import type { File, SparkProgram } from "../types/programTypes";
import {
  DEFAULT_MAIN_SCRIPT_FILENAME,
  isInProject,
  projectLuauFiles,
  projectScripts,
} from "./projectMembership";
import { AmendedLoweringInputs } from "./amendedElementNames";
import { RedefinedBlocks } from "./redefinedBlocks";
import { resolveFileUsingImpliedExtension } from "./resolveFileUsingImpliedExtension";
import { ScriptDeclarationIndex } from "./ScriptDeclarationIndex";

const FILE_TYPES = GRAMMAR_DEFINITION.fileTypes;

const isReadScript = (file: Pick<File, "type" | "uri">): boolean =>
  file.type === "script" && !hasUnreadLuauExtension(file.uri);
const VALIDATION_ANNOTATORS = ["references", "validations"] as const;

export interface WorkspaceConfigureCallbacks {
  statementMemo?: CompilationConfig["statementMemo"];
  onInvalidate?: () => void;
  onRelowerAll?: () => void;
  onResetDocument?: (uri: string) => void;
}

export interface WorkspaceScriptFacts {
  readonly uri: string;
  readonly builtinNames: NameSet;
  readonly builtinTypes: NameSet;
  readonly loweredTypes?: NameSet;
  readonly luauCache?: ReturnType<SparkdownDocumentRegistry["luauCacheFor"]>;
}

export class CompilerWorkspace {
  protected readonly _prelude: PreludeProvider;
  protected readonly _passWork: PassWorkCounter;
  protected _profilerId?: string;
  protected _config: SparkdownCompilerConfig = { useBuiltinsPrelude: true };
  protected _documents?: SparkdownDocumentRegistry;
  protected _files = new SparkdownFileRegistry();
  protected _filesEpoch = 0;
  protected _projectFiles?: { uri: string; filesEpoch: number; files: File[] };
  protected _builtinStructs: { [type: string]: { [name: string]: any } } = {};
  protected _preludeGlobalNames: NameSet;
  protected _validationConfig: ValidationAnnotatorConfig = {
    builtinNames: NO_NAMES,
    builtinTypes: NO_NAMES,
  };
  protected _compilationConfig: CompilationConfig;
  protected _layoutElementNamesByUri = new Map<string, ReadonlySet<string>>();
  protected _textFallbackByUri = new Map<string, string>();
  protected _preludeLayoutElementNames?: ReadonlySet<string>;
  protected _preludeTextFallback?: string;
  protected _declarations = new ScriptDeclarationIndex();
  protected _synthHost: SynthHost;

  constructor(prelude: PreludeProvider, passWork = new PassWorkCounter()) {
    this._prelude = prelude;
    this._passWork = passWork;
    this._preludeGlobalNames = {
      has: (name) => this._prelude.globalNames().has(name),
    };
    this._compilationConfig = {
      recordLoweringReads: true,
      builtinTypeNames: {
        has: (name) =>
          this._config.useBuiltinsPrelude === true &&
          this._prelude.typeNames().has(name),
      },
      layoutElementNamesFor: (uri) => this._layoutElementNamesByUri.get(uri),
      textFallbackFor: (uri) => this._textFallbackByUri.get(uri),
      builtinDefault: (type) =>
        this._config.useBuiltinsPrelude === true
          ? getContextEntry(this._prelude.compiled().context, type, "$default")
          : undefined,
    };
    this._synthHost = this.buildSynthHost();
  }

  get profilerId(): string | undefined {
    return this._profilerId;
  }

  set profilerId(value: string | undefined) {
    this._profilerId = value;
    if (this._documents) {
      this._documents.profilerId = value;
    }
  }

  get config(): SparkdownCompilerConfig {
    return this._config;
  }

  get files(): SparkdownFileRegistry {
    return this._files;
  }

  get filesEpoch(): number {
    return this._filesEpoch;
  }

  get validationConfig(): ValidationAnnotatorConfig {
    return this._validationConfig;
  }

  get documents(): SparkdownDocumentRegistry {
    if (!this._documents) {
      throw new Error("Compiler has not been configured!");
    }
    return this._documents;
  }

  get synthHost(): SynthHost {
    return this._synthHost;
  }

  get preludeUri(): string {
    return this._prelude.uri;
  }

  configure(
    config: SparkdownCompilerConfig,
    callbacks: WorkspaceConfigureCallbacks = {},
  ): string {
    this._filesEpoch++;
    callbacks.onInvalidate?.();
    this.applyDefinitionConfig(config.definitions);
    this.applyCompilerOptions(config, callbacks.onRelowerAll);
    this.configureScriptFacts();
    this.ensureDocumentsRegistry(callbacks.statementMemo);
    this._documents!.skipAnnotators(
      this._config.skipValidation ? VALIDATION_ANNOTATORS : [],
    );
    this.registerConfiguredFiles(config.files, callbacks.onResetDocument);
    return LANGUAGE_NAME;
  }

  protected applyDefinitionConfig(
    definitions: SparkdownCompilerConfig["definitions"],
  ): void {
    if (!definitions) {
      return;
    }
    if (
      definitions.builtins !== undefined &&
      definitions.builtins !== this._config.definitions?.builtins
    ) {
      this._config.definitions ??= {};
      this._config.definitions.builtins = definitions.builtins;
      this._builtinStructs = {};
      profile("start", this._profilerId, "cloneBuiltinStructs");
      cloneBuiltinStructs(
        this._builtinStructs,
        this._config.definitions.builtins,
      );
      profile("end", this._profilerId, "cloneBuiltinStructs");
    }
    for (const key of ["optionals", "schemas", "descriptions"] as const) {
      if (
        definitions[key] !== undefined &&
        definitions[key] !== this._config.definitions?.[key]
      ) {
        this._config.definitions ??= {};
        this._config.definitions[key] = definitions[key];
      }
    }
  }

  protected applyCompilerOptions(
    config: SparkdownCompilerConfig,
    onRelowerAll?: () => void,
  ): void {
    if (
      config.useBuiltinsPrelude !== undefined &&
      config.useBuiltinsPrelude !== this._config.useBuiltinsPrelude
    ) {
      this._config.useBuiltinsPrelude = config.useBuiltinsPrelude;
      onRelowerAll?.();
    }
    const keys = [
      "skipValidation",
      "seedBuiltinsIntoStory",
      "stripImageData",
      "workspace",
      "mainScriptFilename",
      "uriPathsAsWritten",
      "startFrom",
    ] as const;
    for (const key of keys) {
      if (config[key] !== undefined && config[key] !== this._config[key]) {
        (this._config as Record<string, unknown>)[key] = config[key];
      }
    }
    if (config.startingValues !== undefined) {
      this._config.startingValues = config.startingValues;
    }
  }

  protected ensureDocumentsRegistry(
    statementMemo?: CompilationConfig["statementMemo"],
  ): void {
    if (this._documents) {
      return;
    }
    this._compilationConfig.definitions = this._config.definitions;
    if (statementMemo) {
      this._compilationConfig.statementMemo = statementMemo;
    }
    this._documents = new SparkdownDocumentRegistry(
      [
        "implicits",
        "references",
        "compilations",
        "validations",
        "declarations",
      ],
      {
        compilations: this._compilationConfig,
        validations: this._validationConfig,
      },
    );
    this._documents.profilerId = this._profilerId;
  }

  protected registerConfiguredFiles(
    files: SparkdownCompilerConfig["files"],
    onResetDocument?: (uri: string) => void,
  ): void {
    if (files === undefined || files === this._config.files) {
      return;
    }
    this._config.files = files;
    for (const file of files) {
      if (
        isReadScript(file) &&
        file.version !== undefined &&
        file.languageId !== undefined
      ) {
        this.documents.add(
          {
            textDocument: {
              uri: file.uri,
              languageId: file.languageId,
              version: file.version,
              text: file.text || "",
            },
          },
          { defer: true },
        );
      }
      onResetDocument?.(file.uri);
      this.addFile({ file });
    }
  }

  protected configureScriptFacts(): void {
    const builtins = this._config.definitions?.builtins;
    const builtinTypes = builtinTypeNames(builtins);
    const builtinNames =
      this._config.useBuiltinsPrelude !== false &&
      !this._config.seedBuiltinsIntoStory
        ? this._preludeGlobalNames
        : NO_NAMES;
    const changed =
      this._validationConfig.builtinTypes !== builtinTypes ||
      this._validationConfig.builtinNames !== builtinNames;
    this._validationConfig.builtinTypes = builtinTypes;
    this._validationConfig.builtinNames = builtinNames;
    if (changed && this._documents) {
      for (const uri of this._documents.keys()) {
        this._documents.revalidate(uri);
      }
    }
  }

  ensurePreludeDocument(): void {
    if (!this.documents.has(this._prelude.uri)) {
      this.documents.add(
        {
          textDocument: {
            uri: this._prelude.uri,
            languageId: LANGUAGE_NAME,
            version: 0,
            text: this._prelude.text,
          },
        },
        {
          parsed: this._prelude.compiled().parsed,
          onDemand: VALIDATION_ANNOTATORS,
        },
      );
    }
  }

  relowerAllCompilations(): void {
    if (!this._documents) {
      return;
    }
    for (const uri of this._documents.keys()) {
      const length = this._documents.get(uri)?.getText().length ?? 0;
      this._documents.relowerCompilations(uri, [{ from: 0, to: length }]);
    }
  }

  protected preludeLayoutElementNames(): ReadonlySet<string> {
    if (!this._preludeLayoutElementNames) {
      const names = new Set<string>();
      const compiled = this._prelude.compiled();
      collectLayoutElementNames(
        compiled.sparkle,
        compiled.context?.["layout"] as Record<string, unknown> | undefined,
        names,
      );
      this._preludeLayoutElementNames = names;
    }
    return this._preludeLayoutElementNames;
  }

  protected collectBlockLayoutElementNames(
    block: CompiledBlock,
    target: Set<string>,
  ): void {
    collectLayoutElementNames(
      block.sparkle,
      block.context?.["layout"] as Record<string, unknown> | undefined,
      target,
    );
  }

  protected preludeTextFallback(): string {
    if (this._preludeTextFallback === undefined) {
      const configured =
        this._prelude.compiled().context?.["config"]?.["interpreter"]?.["fallbacks"]?.["text"];
      this._preludeTextFallback = typeof configured === "string" ? configured : "parenthetical";
    }
    return this._preludeTextFallback;
  }

  protected blockTextFallback(context: CompiledBlock["context"]): string | undefined {
    const fallbacks = context?.["config"]?.["interpreter"]?.["fallbacks"];
    if (fallbacks && typeof fallbacks === "object" && Object.hasOwn(fallbacks, "text")) {
      return typeof fallbacks["text"] === "string" ? fallbacks["text"] : "";
    }
    return undefined;
  }

  protected staleLayoutElementRanges(
    scriptUri: string,
    next: ReadonlySet<string>,
    nextFallback: string,
  ): { from: number; to: number }[] {
    const stale: { from: number; to: number }[] = [];
    const iter = this._documents!.annotations(scriptUri).compilations.iter();
    while (iter.value) {
      const reads = iter.value.type.layoutElementReads;
      let changed = false;
      if (reads) {
        for (const [name, found] of reads) {
          if (next.has(name) !== found) {
            changed = true;
            break;
          }
        }
      }
      if (
        !changed &&
        iter.value.type.textFallbackRead !== undefined &&
        iter.value.type.textFallbackRead !== nextFallback
      ) {
        changed = true;
      }
      if (changed) {
        stale.push({ from: iter.from, to: iter.to });
      }
      iter.next();
    }
    return stale;
  }

  protected *compiledBlocksOf(scripts: readonly string[]) {
    for (const uri of new Set(scripts)) {
      if (!this.documents.has(uri)) continue;
      const iter = this.documents.annotations(uri).compilations.iter();
      while (iter.value) {
        yield { uri, from: iter.from, block: iter.value.type };
        iter.next();
      }
    }
  }

  syncLayoutElementNames(scripts: readonly string[]): RedefinedBlocks {
    const isPreludeUsed = this._config.useBuiltinsPrelude === true;
    const redefined = new RedefinedBlocks(this.compiledBlocksOf(scripts), isPreludeUsed ? this._prelude.compiled().context : undefined);
    const next = new Set<string>();
    let nextFallback =
      this._config.useBuiltinsPrelude === true
        ? this.preludeTextFallback()
        : typeof this._builtinStructs["config"]?.["interpreter"]?.["fallbacks"]?.["text"] === "string"
          ? this._builtinStructs["config"]["interpreter"]["fallbacks"]["text"]
          : "parenthetical";
    if (this._config.useBuiltinsPrelude === true) {
      for (const name of this.preludeLayoutElementNames()) next.add(name);
    }
    for (const entry of Object.values(this._builtinStructs["layout"] ?? {})) {
      for (const name of structElementNames(entry).named) next.add(name);
    }
    const amended = new AmendedLoweringInputs(
      this._config.useBuiltinsPrelude === true ? this._prelude.compiled().sparkle : undefined,
    );
    for (const { uri, from, block } of this.compiledBlocksOf(scripts)) {
      if (redefined.has(uri, from)) continue;
      this.collectBlockLayoutElementNames(block, next);
      nextFallback = this.blockTextFallback(block.context) ?? nextFallback;
      amended.declare(block.sparkle);
      amended.amend(block.amendment);
    }
    amended.addElementNames(next);
    nextFallback = amended.textFallback(nextFallback, (context) => this.blockTextFallback(context));
    for (const uri of this._layoutElementNamesByUri.keys()) {
      if (!this.documents.has(uri)) {
        this._layoutElementNamesByUri.delete(uri);
      }
    }
    for (const uri of this._textFallbackByUri.keys()) {
      if (!this.documents.has(uri)) {
        this._textFallbackByUri.delete(uri);
      }
    }
    for (const scriptUri of scripts) {
      this._layoutElementNamesByUri.set(scriptUri, next);
      this._textFallbackByUri.set(scriptUri, nextFallback);
    }
    for (const scriptUri of scripts) {
      if (!this.documents.has(scriptUri)) continue;
      const stale = this.staleLayoutElementRanges(scriptUri, next, nextFallback);
      if (stale.length > 0) {
        this.documents.relowerCompilations(scriptUri, stale);
      }
    }
    return redefined;
  }

  builtinGlobalNames(): string[] {
    return this._validationConfig.builtinNames === this._preludeGlobalNames
      ? [...this._prelude.globalNames()]
      : [];
  }

  builtinTypeNames(): string[] {
    return this._config.useBuiltinsPrelude === true
      ? [...this._prelude.typeNames()]
      : [];
  }

  scriptFacts(uri: string): WorkspaceScriptFacts | undefined {
    if (uri === this._prelude.uri) return undefined;
    return {
      uri,
      builtinNames: this._validationConfig.builtinNames ?? NO_NAMES,
      builtinTypes: this._validationConfig.builtinTypes ?? NO_NAMES,
      loweredTypes: this._config.useBuiltinsPrelude === true ? this._compilationConfig.builtinTypeNames : NO_NAMES,
      luauCache: this._documents?.luauCacheFor(uri),
    };
  }

  displayScriptPath(scriptUri: string, mainUri: string): string {
    return displayScriptPath(
      scriptUri,
      mainUri,
      this._config.uriPathsAsWritten,
    );
  }

  addFile(params: AddCompilerFileParams) {
    this._filesEpoch++;
    const result = this._files.add(params);
    const file = params.file;
    if (
      isReadScript(file) &&
      file.version !== undefined &&
      file.languageId !== undefined
    ) {
      this.documents.add(
        {
          textDocument: {
            uri: file.uri,
            text: file.text || "",
            version: file.version,
            languageId: file.languageId,
          },
        },
        { defer: true },
      );
    }
    return result;
  }

  updateFile(params: UpdateCompilerFileParams): {
    changedText: boolean;
    result: ReturnType<SparkdownFileRegistry["update"]>;
  } {
    this._filesEpoch++;
    const changedText =
      this.documents.get(params.file.uri)?.getText() !==
      (params.file.text || "");
    const file = params.file;
    if (
      isReadScript(file) &&
      file.version !== undefined &&
      file.languageId !== undefined
    ) {
      this.documents.set(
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
    return { changedText, result: this._files.update(params) };
  }

  updateDocument(params: UpdateCompilerDocumentParams): {
    applied: boolean;
    unchanged: boolean;
  } {
    const unchanged = this.documents.holdsText(
      params.textDocument.uri,
      params.contentChanges,
    );
    const applied = this.documents.update(params);
    return { applied, unchanged };
  }

  removeFile(params: RemoveCompilerFileParams) {
    this._filesEpoch++;
    this._files.remove(params);
    this._layoutElementNamesByUri.delete(params.file.uri);
    this._textFallbackByUri.delete(params.file.uri);
    return this.documents.remove({ textDocument: { uri: params.file.uri } });
  }

  resolveFile(rootUri: string, relativePath: string): string {
    for (const ext of FILE_TYPES) {
      const uri = resolveFileUsingImpliedExtension(rootUri, relativePath, ext);
      if (this.documents.has(uri)) {
        return uri;
      }
    }
    throw new Error(`Cannot find file '${relativePath}'.`);
  }

  snapshotForPreview(
    uri: string,
    contentChanges: readonly TextDocumentContentChangeEvent[],
  ): ReturnType<SparkdownDocumentRegistry["snapshot"]> {
    const document = this.documents.get(uri);
    if (!document) return undefined;
    return this.documents.snapshot(
      uri,
      Math.min(
        ...contentChanges.map((change) =>
          "range" in change ? document.offsetAt(change.range.start) : 0,
        ),
      ),
    );
  }

  restorePreviewSnapshot(
    snapshot: NonNullable<ReturnType<SparkdownDocumentRegistry["snapshot"]>>,
  ): void {
    this.documents.restore(snapshot);
  }

  projectScriptsOf(uri: string): string[] {
    const scripts: string[] = [];
    for (const file of this._files.all()) {
      const name = file.uri.slice(file.uri.lastIndexOf("/") + 1);
      if (
        file.type === "script" &&
        FILE_TYPES.some((ext) => name.endsWith(`.${ext}`)) &&
        this.documents.has(file.uri)
      ) {
        scripts.push(file.uri);
      }
    }
    return projectScripts(
      uri,
      scripts,
      this._config.mainScriptFilename ?? DEFAULT_MAIN_SCRIPT_FILENAME,
      this._config.uriPathsAsWritten,
    ).slice(1);
  }

  projectFilesOf(uri: string): File[] {
    const cached = this._projectFiles;
    if (cached?.uri === uri && cached.filesEpoch === this._filesEpoch) {
      return cached.files;
    }
    const root = projectRootUri(uri);
    const mainScriptFilename =
      this._config.mainScriptFilename ?? DEFAULT_MAIN_SCRIPT_FILENAME;
    const hasScript = (scriptUri: string) =>
      this._files.get(scriptUri)?.type === "script" &&
      this.documents.has(scriptUri);
    const files =
      root === undefined
        ? []
        : [...this._files.all()].filter(
            (file) =>
              !hasUnreadLuauExtension(file.uri) &&
              isInProject(root, file.uri, mainScriptFilename, hasScript),
          );
    this._projectFiles = { uri, filesEpoch: this._filesEpoch, files };
    return files;
  }

  projectLuauFilesOf(
    uri: string,
    files: readonly string[] = [...this._files.all()]
      .map((file) => file.uri)
      .filter((file) => this.documents.has(file)),
  ): string[] {
    return projectLuauFiles(
      uri,
      files,
      (script) => this.documents.has(script),
      this._config.mainScriptFilename ?? DEFAULT_MAIN_SCRIPT_FILENAME,
      this._config.uriPathsAsWritten,
    );
  }

  frontMatterOf(uri: string): Record<string, string[]> | undefined {
    return this._declarations.frontMatterOf(this.documents, uri);
  }

  flowEndsOf(uri: string): [headerLine: number, endLine: number][] {
    return this._declarations.flowEndsOf(this.documents, uri);
  }

  sceneSpansOf(uri: string): [headerLine: number, lastLine: number][] {
    return this._declarations.sceneSpansOf(this.documents, uri);
  }

  uiSpansOf(
    uri: string,
    passWork: PassWorkCounter = this._passWork,
  ): readonly [firstLine: number, lastLine: number][] {
    return this._declarations.uiSpansOf(this.documents, uri, passWork);
  }

  structureOf(uri: string): ScriptStructure {
    return this._declarations.structureOf(this.documents, uri);
  }

  topLevelStatementsOf(
    uri: string,
    tree: Tree,
    document: SparkdownDocument,
    passWork: PassWorkCounter = this._passWork,
  ): ReadonlyMap<number, boolean> {
    return this._declarations.topLevelStatementsOf(uri, tree, document, passWork);
  }

  sceneResumesOf(
    uri: string,
    passWork: PassWorkCounter = this._passWork,
  ): ReadonlySet<number> {
    return this._declarations.sceneResumesOf(this.documents, uri, passWork);
  }

  scriptDeclarationsOf(
    scriptUri: string,
    passWork: PassWorkCounter = this._passWork,
  ): ScriptDeclarations | undefined {
    return this._declarations.scriptDeclarationsOf(
      this.documents,
      scriptUri,
      passWork,
    );
  }

  loweredStatements(
    uri: string,
    passWork: PassWorkCounter = this._passWork,
  ): LoweredStatements | undefined {
    const document = this.documents.get(uri);
    const tree = document ? this.documents.tree(uri) : undefined;
    if (
      !document ||
      !tree ||
      uri === this._prelude.uri ||
      hasLuauExtension(uri)
    ) {
      return undefined;
    }
    return {
      compilations: this.documents.annotations(uri).compilations,
      topLevel: () => this.topLevelStatementsOf(uri, tree, document, passWork),
    };
  }

  declaredParentTypes(
    program: SparkProgram,
    passWork: PassWorkCounter = this._passWork,
  ): Set<string> {
    return this._declarations.declaredParentTypes(
      this.documents,
      program,
      passWork,
    );
  }

  projectPlace(
    scripts: readonly string[],
  ): { uri: string; from: number; to: number } | undefined {
    const uri = scripts.find(
      (scriptUri) =>
        this.documents.get(scriptUri) && this.documents.tree(scriptUri),
    );
    if (uri === undefined) return undefined;
    const document = this.documents.get(uri)!;
    for (let index = 0; index < document.lineCount; index += 1) {
      const line = document.getLineText(index);
      const text = line.trim();
      if (text === "") continue;
      const from =
        document.offsetAt({ line: index, character: 0 }) +
        line.length -
        line.trimStart().length;
      return { uri, from, to: from + text.length };
    }
    return { uri, from: 0, to: 0 };
  }

  lineSource(uri: string, line: number) {
    return lineSourceOf(this.documents.get(uri), uri, line);
  }

  memoStats(uri: string) {
    return this.documents.memoStats(uri);
  }

  protected buildSynthHost(): SynthHost {
    const workspace = this;
    return {
      get documents() {
        return workspace.documents;
      },
      schema: () => this._config.definitions?.schemas?.[SYNTH_TYPE]?.["$schema"],
      defaults: () =>
        getContextEntry(this._prelude.compiled().context, SYNTH_TYPE, "$default"),
      scriptPath: (uri, mainUri) => this.displayScriptPath(uri, mainUri),
    };
  }

  createInspectorHost() {
    const workspace = this;
    const synth = this._synthHost;
    return {
      get documents() {
        return workspace.documents;
      },
      schema: synth.schema,
      defaults: synth.defaults,
      scriptPath: synth.scriptPath,
      get preludeUri() {
        return workspace.preludeUri;
      },
      dialogueDefaults: () =>
        getContextEntry(
          this._prelude.compiled().context,
          "typewriter",
          "dialogue",
        ),
      filesEpoch: () => this._filesEpoch,
    };
  }

  createStoryHost() {
    const workspace = this;
    return {
      get config() {
        return workspace.config;
      },
      get filesEpoch() {
        return workspace.filesEpoch;
      },
      get documents() {
        return workspace.documents;
      },
      allFiles: () => workspace.files.all(),
      ensurePreludeDocument: () => workspace.ensurePreludeDocument(),
      resolveFile: (rootUri: string, relativePath: string) =>
        workspace.resolveFile(rootUri, relativePath),
      projectScriptsOf: (uri: string) => workspace.projectScriptsOf(uri),
      syncLayoutElementNames: (scripts: readonly string[]) =>
        workspace.syncLayoutElementNames(scripts),
      projectLuauFilesOf: (uri: string, files?: readonly string[]) =>
        workspace.projectLuauFilesOf(uri, files),
      flowEndsOf: (uri: string) => workspace.flowEndsOf(uri),
      topLevelStatementsOf: (
        uri: string,
        tree: Tree,
        document: SparkdownDocument,
        passWork: PassWorkCounter,
      ) => workspace.topLevelStatementsOf(uri, tree, document, passWork),
      sceneResumesOf: (uri: string, passWork: PassWorkCounter) =>
        workspace.sceneResumesOf(uri, passWork),
      lineSource: (uri: string, line: number) => workspace.lineSource(uri, line),
    };
  }

  createMaterializeHost() {
    const workspace = this;
    return {
      get config() {
        return workspace.config;
      },
      get documents() {
        return workspace.documents;
      },
      projectFilesOf: (uri: string) => workspace.projectFilesOf(uri),
      projectLuauFilesOf: (uri: string) => workspace.projectLuauFilesOf(uri),
      scriptDeclarationsOf: (scriptUri: string, passWork: PassWorkCounter) =>
        workspace.scriptDeclarationsOf(scriptUri, passWork),
      uiSpansOf: (uri: string, passWork: PassWorkCounter) =>
        workspace.uiSpansOf(uri, passWork),
      declaredParentTypes: (program: SparkProgram, passWork: PassWorkCounter) =>
        workspace.declaredParentTypes(program, passWork),
      contextSources: (
        definitions: Record<string, any> | undefined,
        program: SparkProgram,
      ) => workspace.contextSources(definitions, program),
      builtinContext: () =>
        workspace.config.useBuiltinsPrelude
          ? workspace._prelude.compiled().context
          : undefined,
      builtinDefinitionLayers: () =>
        workspace.config.useBuiltinsPrelude
          ? workspace._prelude.compiled().definitionLayers
          : undefined,
    };
  }

  contextSources(
    definitions: Record<string, any> | undefined,
    program: SparkProgram,
  ) {
    const uri = program.uri;
    return {
      uri,
      seed: this._config.useBuiltinsPrelude
        ? this._prelude.compiled().context
        : this._builtinStructs,
      cloneSeed: !!this._config.useBuiltinsPrelude,
      written: this._config.useBuiltinsPrelude ? () => this._prelude.compiled().written : undefined,
      files: this.projectFilesOf(uri),
      definitions,
      bindings: program.defineBindings,
      stripImageData: !!this._config.stripImageData,
      scripts: Object.keys(program.scripts).filter((scriptUri) =>
        this.documents.get(scriptUri),
      ),
      displayPath: (fileUri: string) => this.displayScriptPath(fileUri, uri),
      implicits: (scriptUri: string) =>
        this.documents.annotations(scriptUri).implicits.iter(),
      read: (scriptUri: string, from: number, to: number) =>
        this.documents.get(scriptUri)!.read(from, to),
    };
  }
}
