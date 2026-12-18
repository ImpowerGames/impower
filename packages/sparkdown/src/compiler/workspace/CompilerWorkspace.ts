import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import type { CompilationConfig } from "../classes/annotators/CompilationAnnotator";
import type { ValidationAnnotatorConfig } from "../classes/annotators/ValidationAnnotator";
import type { AddCompilerFileParams } from "../classes/messages/AddCompilerFileMessage";
import type { RemoveCompilerFileParams } from "../classes/messages/RemoveCompilerFileMessage";
import type { UpdateCompilerDocumentParams } from "../classes/messages/UpdateCompilerDocumentMessage";
import type { UpdateCompilerFileParams } from "../classes/messages/UpdateCompilerFileMessage";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import { SparkdownFileRegistry } from "../classes/SparkdownFileRegistry";
import type { File } from "../types/File";
import type { SparkdownCompilerConfig } from "../types/SparkdownCompilerConfig";
import type { SparkdownNodeName } from "../types/SparkdownNodeName";
import type { SparkProgram } from "../types/SparkProgram";
import { assetCollisionDiagnostic } from "../utils/assetCollisionDiagnostic";
import { cloneBuiltinStructs } from "../utils/cloneBuiltinStructs";
import { displayScriptPath, lineSourceOf } from "../utils/compilerDiagnostics";
import {
  sceneStatementsAfterBranches,
  topLevelStatements,
} from "../utils/declarationOnly";
import { configDefineKind, headerKindNode } from "../utils/defineParts";
import { KeywordIndex } from "../utils/findKeywordNodes";
import { frontMatterFields } from "../utils/frontMatterFields";
import { getContextEntry } from "../utils/getContextEntry";
import { LANGUAGE_NAME } from "../utils/languageName";
import { type LoweredStatements } from "../utils/loweringDiagnostics";
import { nodeNameSet } from "../utils/nodeNameSet";
import {
  evaluatedIn,
  PassWorkCounter,
  topLevelNodeCount,
  TreeIndex,
} from "../utils/passWork";
import type { PreludeProvider } from "../utils/preludeTypes";
import { profile } from "../utils/profile";
import {
  DEFAULT_MAIN_SCRIPT_FILENAME,
  hasLuauExtension,
  isInProject,
  luauFileName,
  projectLuauFiles,
  projectRootUri,
  projectScripts,
} from "../utils/projectMembership";
import { resolveFileUsingImpliedExtension } from "../utils/resolveFileUsingImpliedExtension";
import type {
  ScriptBody,
  ScriptLoop,
  ScriptStructure,
} from "../utils/routeDecisions";
import { builtinTypeNames, NO_NAMES, type NameSet } from "../utils/scriptFacts";
import { SYNTH_TYPE } from "../utils/synthDeclarationAt";
import type { SynthHost } from "../utils/synthInspection";
import { topLevelNodes } from "../utils/topLevelNodes";

const FILE_TYPES = GRAMMAR_DEFINITION.fileTypes;
const VALIDATION_ANNOTATORS = ["references", "validations"] as const;

const REPEAT_LOOP_NODES = nodeNameSet([
  "LuauRepeatLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownExplicitRepeatLoop",
]);
const OTHER_LOOP_NODES = nodeNameSet([
  "LuauWhileLoop",
  "LuauSparkdownWhileLoop",
  "LuauForLoop",
  "LuauSparkdownForLoop",
  "LuauSparkdownExplicitLoop",
]);
const FUNCTION_BODY_NODES = nodeNameSet(["LuauFunctionBody"]);
const UI_DECLARATION_KEYWORDS: [SparkdownNodeName, string][] = [
  ["LuauLayout", "layout"],
  ["LuauScreen", "screen"],
  ["LuauComponent", "component"],
  ["LuauStyle", "style"],
  ["LuauAnimation", "animation"],
  ["LuauTheme", "theme"],
  ["LuauFraming", "framing"],
  ["LuauMorph", "morph"],
  ["LuauStream", "stream"],
];
const UI_DECLARATION_NODES = nodeNameSet(
  UI_DECLARATION_KEYWORDS.map(([name]) => name),
);
const DEFINE_NODES = nodeNameSet(["LuauDefine"]);
const UI_SPAN_KEYWORDS = [
  ...UI_DECLARATION_KEYWORDS.map(([, keyword]) => keyword),
  "define",
];
const UI_DEFINE_TYPES = new Set(["config", "color"]);

type DeclarationRange = [
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
];

const DECLARATION_LOCATION_KEYS = [
  "functionLocations",
  "sceneLocations",
  "branchLocations",
  "labelLocations",
] as const;

type ScriptDeclarations = Record<
  (typeof DECLARATION_LOCATION_KEYS)[number],
  [name: string, range: DeclarationRange][]
> & {
  flowEnds: [headerLine: number, endLine: number][];
  sceneSpans: [headerLine: number, lastLine: number][];
  storeTypes: [name: string, annotation: string][];
};

function annotationAt(
  rest: string,
  lineAfter: (index: number) => string | undefined,
): string | undefined {
  const colon = /^\s*:/.exec(rest);
  if (!colon) {
    return undefined;
  }
  let text = rest.slice(colon[0].length);
  let annotation = "";
  let depth = 0;
  let quote: string | undefined;
  for (let next = 0; ; next += 1) {
    let i = 0;
    for (; i < text.length; i += 1) {
      const c = text[i]!;
      if (quote) {
        if (c === quote) {
          quote = undefined;
        } else if (c === "\\") {
          annotation += c;
          i += 1;
          annotation += text[i] ?? "";
          continue;
        }
      } else if (text.startsWith("--", i)) {
        break;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if ("({[<".includes(c)) {
        depth += 1;
      } else if (")}]".includes(c) || (c === ">" && text[i - 1] !== "-")) {
        depth -= 1;
      } else if (depth === 0 && (c === "=" || c === ",")) {
        return annotation.trim() || undefined;
      }
      annotation += c;
    }
    quote = undefined;
    const line = depth > 0 && next < 200 ? lineAfter(next) : undefined;
    if (line === undefined) {
      return annotation.trim() || undefined;
    }
    annotation += "\n";
    text = line;
  }
}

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
  protected _programFiles?: { files: File[]; bySource: SparkProgram["files"] };
  protected _sharedLuauNames?: {
    files: readonly string[];
    asWritten: boolean;
    collisions: (readonly [uri: string, other: string, name: string])[];
  };
  protected _builtinStructs: { [type: string]: { [name: string]: any } } = {};
  protected _preludeGlobalNames: NameSet;
  protected _validationConfig: ValidationAnnotatorConfig = {
    builtinNames: NO_NAMES,
    builtinTypes: NO_NAMES,
  };
  protected _compilationConfig: CompilationConfig;
  protected _topLevelStatements = new TreeIndex<Map<number, boolean>>(
    "topLevelStatements",
  );
  protected _scriptDeclarations = new TreeIndex<ScriptDeclarations>(
    "populateDeclarationLocations",
  );
  protected _flowEnds = new WeakMap<
    Tree,
    [headerLine: number, endLine: number][]
  >();
  protected _sceneResumes = new TreeIndex<ReadonlySet<number>>(
    "sceneStatementsAfterBranches",
  );
  protected _uiSpans = new WeakMap<
    Tree,
    readonly [firstLine: number, lastLine: number][]
  >();
  protected _uiNodes = new KeywordIndex<undefined>("uiSpans", UI_SPAN_KEYWORDS);
  protected _declaredParentTypes = new WeakMap<object, readonly string[]>();
  protected _declaredParentType = new WeakMap<object, string>();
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

  get builtinStructs(): { [type: string]: { [name: string]: any } } {
    return this._builtinStructs;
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

  get hasDocuments(): boolean {
    return this._documents !== undefined;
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
    if (
      config.definitions?.builtins !== undefined &&
      config.definitions?.builtins !== this._config.definitions?.builtins
    ) {
      this._config.definitions ??= {};
      this._config.definitions.builtins = config.definitions.builtins;
      this._builtinStructs = {};
      profile("start", this._profilerId, "cloneBuiltinStructs");
      cloneBuiltinStructs(
        this._builtinStructs,
        this._config.definitions.builtins,
      );
      profile("end", this._profilerId, "cloneBuiltinStructs");
    }
    if (
      config.definitions?.optionals !== undefined &&
      config.definitions?.optionals !== this._config.definitions?.optionals
    ) {
      this._config.definitions ??= {};
      this._config.definitions.optionals = config.definitions.optionals;
    }
    if (
      config.definitions?.schemas !== undefined &&
      config.definitions?.schemas !== this._config.definitions?.schemas
    ) {
      this._config.definitions ??= {};
      this._config.definitions.schemas = config.definitions.schemas;
    }
    if (
      config.definitions?.descriptions !== undefined &&
      config.definitions?.descriptions !==
        this._config.definitions?.descriptions
    ) {
      this._config.definitions ??= {};
      this._config.definitions.descriptions = config.definitions.descriptions;
    }
    if (
      config.skipValidation !== undefined &&
      config.skipValidation !== this._config.skipValidation
    ) {
      this._config.skipValidation = config.skipValidation;
    }
    if (
      config.useBuiltinsPrelude !== undefined &&
      config.useBuiltinsPrelude !== this._config.useBuiltinsPrelude
    ) {
      this._config.useBuiltinsPrelude = config.useBuiltinsPrelude;
      callbacks.onRelowerAll?.();
    }
    if (
      config.seedBuiltinsIntoStory !== undefined &&
      config.seedBuiltinsIntoStory !== this._config.seedBuiltinsIntoStory
    ) {
      this._config.seedBuiltinsIntoStory = config.seedBuiltinsIntoStory;
    }
    if (
      config.stripImageData !== undefined &&
      config.stripImageData !== this._config.stripImageData
    ) {
      this._config.stripImageData = config.stripImageData;
    }
    if (
      config.workspace !== undefined &&
      config.workspace !== this._config.workspace
    ) {
      this._config.workspace = config.workspace;
    }
    if (
      config.mainScriptFilename !== undefined &&
      config.mainScriptFilename !== this._config.mainScriptFilename
    ) {
      this._config.mainScriptFilename = config.mainScriptFilename;
    }
    if (
      config.uriPathsAsWritten !== undefined &&
      config.uriPathsAsWritten !== this._config.uriPathsAsWritten
    ) {
      this._config.uriPathsAsWritten = config.uriPathsAsWritten;
    }
    if (
      config.startFrom !== undefined &&
      config.startFrom !== this._config.startFrom
    ) {
      this._config.startFrom = config.startFrom;
    }
    if (config.startingValues !== undefined) {
      this._config.startingValues = config.startingValues;
    }
    this.configureScriptFacts();
    if (!this._documents) {
      this._compilationConfig.definitions = this._config.definitions;
      if (callbacks.statementMemo) {
        this._compilationConfig.statementMemo = callbacks.statementMemo;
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
    this._documents.skipAnnotators(
      this._config.skipValidation ? VALIDATION_ANNOTATORS : [],
    );
    if (config.files !== undefined && config.files !== this._config.files) {
      this._config.files = config.files;
      for (const file of config.files) {
        if (
          file.type === "script" &&
          file.version !== undefined &&
          file.languageId !== undefined
        ) {
          this.documents.add(
            {
              textDocument: {
                uri: file.uri,
                languageId: file.languageId!,
                version: file.version,
                text: file.text || "",
              },
            },
            { defer: true },
          );
        }
        callbacks.onResetDocument?.(file.uri);
        this.addFile({ file });
      }
    }
    return LANGUAGE_NAME;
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
      file.type === "script" &&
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
      file.type === "script" &&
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
        : [...this._files.all()].filter((file) =>
            isInProject(root, file.uri, mainScriptFilename, hasScript),
          );
    this._projectFiles = { uri, filesEpoch: this._filesEpoch, files };
    return files;
  }

  projectLuauFilesOf(uri: string): string[] {
    const files = this._files.all().map((file) => file.uri);
    return projectLuauFiles(
      uri,
      files.filter((file) => this.documents.has(file)),
      (script) => this.documents.has(script),
      this._config.mainScriptFilename ?? DEFAULT_MAIN_SCRIPT_FILENAME,
      this._config.uriPathsAsWritten,
    );
  }

  frontMatterOf(uri: string): Record<string, string[]> | undefined {
    const doc = this.documents.get(uri);
    const tree = doc ? this.documents.tree(uri) : undefined;
    if (!doc || !tree) {
      return undefined;
    }
    const frontMatter = frontMatterFields(tree, (from, to) =>
      doc.read(from, to),
    );
    return Object.keys(frontMatter).length > 0 ? frontMatter : undefined;
  }

  flowEndsOf(uri: string): [headerLine: number, endLine: number][] {
    const doc = this.documents.get(uri);
    const tree = doc ? this.documents.tree(uri) : undefined;
    if (!doc || !tree) {
      return [];
    }
    const known = this._flowEnds.get(tree);
    if (known) {
      return known;
    }
    const ends: [number, number][] = [];
    const cur = this.documents.annotations(uri).declarations.iter();
    let open: { kind: "scene" | "branch"; line: number }[] = [];
    while (cur.value) {
      const type = cur.value.type;
      if (type === "scene") {
        open = [{ kind: "scene", line: doc.lineAt(cur.from) }];
      } else if (type === "branch") {
        open.length = open.findLastIndex((p) => p.kind === "scene") + 1;
        open.push({ kind: "branch", line: doc.lineAt(cur.from) });
      } else if (type === "end") {
        const closed = open.pop();
        if (closed) {
          ends.push([closed.line, doc.lineAt(cur.from)]);
        }
      }
      cur.next();
    }
    this._flowEnds.set(tree, ends);
    return ends;
  }

  sceneSpansOf(
    uri: string,
    ends: readonly (readonly [number, number])[],
  ): [headerLine: number, lastLine: number][] {
    const doc = this.documents.get(uri);
    const cur = doc
      ? this.documents.annotations(uri).declarations.iter()
      : undefined;
    if (!doc || !cur) {
      return [];
    }
    const headers: number[] = [];
    while (cur.value) {
      if (cur.value.type === "scene") {
        headers.push(doc.lineAt(cur.from));
      }
      cur.next();
    }
    const closes = new Map(ends);
    const lastLine = doc.lineAt(doc.getText().length);
    return headers.map((header, index) => {
      const next = headers[index + 1];
      return [
        header,
        closes.get(header) ?? (next !== undefined ? next - 1 : lastLine),
      ];
    });
  }

  uiSpansOf(
    uri: string,
    passWork: PassWorkCounter = this._passWork,
  ): readonly [firstLine: number, lastLine: number][] {
    const doc = this.documents.get(uri);
    const tree = doc ? this.documents.tree(uri) : undefined;
    if (!doc || !tree) {
      return [];
    }
    const known = this._uiSpans.get(tree);
    if (known) {
      passWork.pass(this._uiNodes.name, "top-level nodes").reused +=
        topLevelNodeCount(tree);
      return known;
    }
    const defineType = (define: SyntaxNode) => {
      const header = getDescendent("LuauDefineNameAndInheritance", define);
      const type = headerKindNode(header);
      return type ? doc.read(type.from, type.to).trim() : "";
    };
    const ui = (node: SyntaxNode) =>
      UI_DECLARATION_NODES.has(node.name) ||
      (DEFINE_NODES.has(node.name) &&
        (UI_DEFINE_TYPES.has(defineType(node)) ||
          !!configDefineKind(node, (from, to) => doc.read(from, to))));
    const spans = this._uiNodes
      .get(passWork, uri, tree, doc.read(0, doc.length), ui, () => undefined)
      .map(({ from, to }): [number, number] => [
        doc.lineAt(from),
        doc.lineAt(Math.max(from, to - 1)),
      ]);
    this._uiSpans.set(tree, spans);
    return spans;
  }

  structureOf(uri: string): ScriptStructure {
    const doc = this.documents.get(uri);
    const tree = doc ? this.documents.tree(uri) : undefined;
    const loops: ScriptLoop[] = [];
    const bodies: ScriptBody[] = [];
    if (!doc || !tree) {
      return { loops, bodies };
    }
    tree.iterate({
      enter: (node) => {
        const first = doc.lineAt(node.from);
        const last = doc.lineAt(Math.max(node.from, node.to - 1));
        const repeat = REPEAT_LOOP_NODES.has(node.name);
        if (repeat || OTHER_LOOP_NODES.has(node.name)) {
          loops.push({ header: first, end: last, repeat });
        } else if (FUNCTION_BODY_NODES.has(node.name)) {
          bodies.push({ start: first, end: last });
        }
      },
    });
    return { loops, bodies };
  }

  topLevelStatementsOf(
    uri: string,
    tree: Tree,
    document: SparkdownDocument,
    passWork: PassWorkCounter = this._passWork,
  ): ReadonlyMap<number, boolean> {
    passWork.pass(this._topLevelStatements.name, "top-level nodes");
    return this._topLevelStatements.get(passWork, uri, tree, () =>
      topLevelStatements(topLevelNodes(tree), (from, to) =>
        document.read(from, to),
      ),
    );
  }

  sceneResumesOf(
    uri: string,
    passWork: PassWorkCounter = this._passWork,
  ): ReadonlySet<number> {
    const flowTree = hasLuauExtension(uri) ? undefined : this.documents.tree(uri);
    passWork.pass(this._sceneResumes.name, "top-level nodes");
    return flowTree
      ? this._sceneResumes.get(
          passWork,
          uri,
          flowTree,
          () => new Set(sceneStatementsAfterBranches(topLevelNodes(flowTree))),
        )
      : new Set();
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
      topLevel: () =>
        this.topLevelStatementsOf(uri, tree, document, passWork),
    };
  }

  populateFiles(
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter = this._passWork,
  ): void {
    const uri = program.uri;
    profile("start", this._profilerId, "populateFiles", uri);
    const work = passWork.pass("populateFiles", "files");
    const files = this.projectFilesOf(uri);
    if (this._programFiles?.files === files) {
      work.reused += files.length;
      program.files = this._programFiles.bySource;
    } else {
      for (const file of files) {
        evaluatedIn(work, file.uri);
        if (file.src) {
          const f = { ...file };
          delete f.src;
          delete f.text;
          delete f.data;
          program.files[file.src] = f;
        }
      }
      if (commit) {
        this._programFiles = { files, bySource: program.files };
      }
    }
    profile("end", this._profilerId, "populateFiles", uri);
  }

  warnSharedLuauNames(
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter = this._passWork,
  ): void {
    const work = passWork.pass("warnSharedLuauNames", "files");
    const files = [...this.projectLuauFilesOf(program.uri)];
    const asWritten = !!this._config.uriPathsAsWritten;
    const kept = this._sharedLuauNames;
    let collisions: (readonly [uri: string, other: string, name: string])[];
    if (
      kept &&
      kept.asWritten === asWritten &&
      kept.files.length === files.length &&
      kept.files.every((uri, i) => uri === files[i])
    ) {
      work.reused += files.length;
      collisions = kept.collisions;
    } else {
      const byName = new Map<string, string[]>();
      for (const uri of files) {
        evaluatedIn(work, uri);
        const name = luauFileName(uri, asWritten);
        byName.set(name, [...(byName.get(name) ?? []), uri]);
      }
      collisions = [];
      for (const [name, uris] of byName) {
        if (uris.length > 1) {
          for (const uri of uris) {
            collisions.push([uri, uris.find((u) => u !== uri)!, name]);
          }
        }
      }
      if (commit) {
        this._sharedLuauNames = { files, asWritten, collisions };
      }
    }
    for (const [uri, other, name] of collisions) {
      ((program.diagnostics ??= {})[uri] ??= []).push(
        assetCollisionDiagnostic(other, "luau", name),
      );
    }
  }

  populateDeclarationLocations(
    program: SparkProgram,
    passWork: PassWorkCounter = this._passWork,
  ): void {
    const uri = program.uri;
    profile("start", this._profilerId, "populateDeclarationLocations", uri);
    passWork.pass(this._scriptDeclarations.name, "top-level nodes");
    for (const [scriptIndex, scriptUri] of Object.keys(
      program.scripts,
    ).entries()) {
      const tree =
        this.documents.get(scriptUri) && this.documents.tree(scriptUri);
      if (!tree) {
        continue;
      }
      const script = this._scriptDeclarations.get(
        passWork,
        scriptUri,
        tree,
        () => this.declarationsOf(scriptUri),
      );
      if (script.flowEnds.length > 0) {
        (program.flowEnds ??= {})[scriptUri] = script.flowEnds;
      }
      if (script.sceneSpans.length > 0) {
        (program.sceneSpans ??= {})[scriptUri] = script.sceneSpans;
      }
      const ui = this.uiSpansOf(scriptUri, passWork);
      if (ui.length > 0) {
        (program.uiSpans ??= {})[scriptUri] = ui;
      }
      for (const key of DECLARATION_LOCATION_KEYS) {
        for (const [name, range] of script[key]) {
          (program[key] ??= {})[name] = [scriptIndex, ...range];
        }
      }
      for (const [name, annotation] of script.storeTypes) {
        (program.storeTypes ??= Object.create(null))[name] = annotation;
      }
    }
    profile("end", this._profilerId, "populateDeclarationLocations", uri);
  }

  protected declarationsOf(uri: string): ScriptDeclarations {
    const doc = this.documents.get(uri)!;
    const flowEnds = this.flowEndsOf(uri);
    const script: ScriptDeclarations = {
      flowEnds,
      sceneSpans: this.sceneSpansOf(uri, flowEnds),
      functionLocations: [],
      sceneLocations: [],
      branchLocations: [],
      labelLocations: [],
      storeTypes: [],
    };
    let path: { kind: "scene" | "branch" | "label"; name: string }[] = [];
    const cur = this.documents.annotations(uri).declarations.iter();
    while (cur.value) {
      const type = cur.value.type;
      const name = doc.read(cur.from, cur.to);
      const { start, end } = doc.range(cur.from, cur.to);
      const range: DeclarationRange = [
        start.line,
        start.character,
        end.line,
        end.character,
      ];
      const pathName = () => path.map((part) => part.name).join(".");
      if (type === "function") {
        script.functionLocations.push([name, range]);
      } else if (type === "end") {
        const closed = path.findLastIndex(
          (part) => part.kind === "scene" || part.kind === "branch",
        );
        if (closed >= 0) {
          path.length = closed;
        }
      } else if (type === "scene") {
        path = [{ kind: "scene", name }];
        script.sceneLocations.push([name, range]);
      } else if (type === "branch") {
        path.length = path.findLastIndex((part) => part.kind === "scene") + 1;
        path.push({ kind: "branch", name });
        script.branchLocations.push([pathName(), range]);
      } else if (type === "var" && path.length === 0) {
        const line = doc.getLineText(end.line) ?? "";
        const annotation = /^\s*store\b/.test(line)
          ? annotationAt(line.slice(end.character), (index) =>
              doc.getLineText(end.line + 1 + index),
            )
          : undefined;
        if (annotation) {
          script.storeTypes.push([name, annotation]);
        }
      } else if (type === "label") {
        if (path.at(-1)?.kind === "label") {
          path.pop();
        }
        path.push({ kind: "label", name });
        script.labelLocations.push([pathName(), range]);
      }
      cur.next();
    }
    return script;
  }

  declaredParentTypes(
    program: SparkProgram,
    passWork: PassWorkCounter = this._passWork,
  ): Set<string> {
    const declaredParentTypes = new Set<string>();
    const work = passWork.pass("declaredParentTypes", "marks");
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = this.documents.get(scriptUri);
      const tree = this.documents.tree(scriptUri);
      if (!doc || !tree) continue;
      const set = this.documents.annotations(scriptUri).declarations;
      let found = this._declaredParentTypes.get(set);
      if (found) {
        work.reused += set.size;
      } else {
        const types: string[] = [];
        const declarations = set.iter();
        while (declarations.value) {
          const mark = declarations.value;
          let type = this._declaredParentType.get(mark);
          if (type !== undefined) {
            work.reused += 1;
          } else {
            evaluatedIn(work, scriptUri);
            type = "";
            if (mark.type === "define") {
              let header = tree.resolveInner(declarations.from, 1).parent;
              while (header && header.name !== "LuauDefineNameAndInheritance") {
                header = header.parent;
              }
              if (header) {
                type = doc.read(declarations.from, declarations.to);
              }
            }
            this._declaredParentType.set(mark, type);
          }
          if (type) types.push(type);
          declarations.next();
        }
        found = types;
        this._declaredParentTypes.set(set, found);
      }
      for (const type of found) declaredParentTypes.add(type);
    }
    return declaredParentTypes;
  }

  projectPlace(
    scripts: readonly string[],
  ): { uri: string; from: number; to: number } | undefined {
    const uri = scripts.find(
      (scriptUri) =>
        this.documents.get(scriptUri) && this.documents.tree(scriptUri),
    );
    if (uri === undefined) return undefined;
    const line = this.documents.get(uri)!.getLineText(0);
    const from = line.length - line.trimStart().length;
    return { uri, from, to: from + line.trim().length };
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
      projectLuauFilesOf: (uri: string) => workspace.projectLuauFilesOf(uri),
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
      files: this.projectFilesOf(uri),
      definitions,
      bindings: program.defineBindings,
      stripImageData: !!this._config.stripImageData,
      scripts: Object.keys(program.scripts).filter((scriptUri) =>
        this.documents.get(scriptUri),
      ),
      implicits: (scriptUri: string) =>
        this.documents.annotations(scriptUri).implicits.iter(),
      read: (scriptUri: string, from: number, to: number) =>
        this.documents.get(scriptUri)!.read(from, to),
    };
  }
}
