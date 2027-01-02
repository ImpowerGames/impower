import type { Range, TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import type { ChangeSpec, Text } from "@codemirror/state";
import type { Compiler } from "@impower/textmate-grammar-tree/src/compiler/classes/Compiler";
import type { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type ChangedRange, Tree, TreeFragment } from "@lezer/common";
import type { ParsedText } from "../types/documentTypes";
import { isLuauFile } from "../syntax/parser";

export type { ParsedText };
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { collectDefineTypeNames } from "../syntax/defineSyntax";
import { sharedSparkdownParser } from "../syntax";
import { documentString, documentText, editedDocumentText } from "./documentString";
import { profile } from "../diagnostics/profile";
import { bodyDeclarationsOf, carryBodyLocals } from "../typecheck/bridge/bodyLocals";
import type { BodyDeclarations } from "../syntax/localBinding";
import { noteTreeEdit } from "../syntax/treeEdits";
import { type SparkdownAnnotatorConfigs, type SparkdownAnnotators, SparkdownCombinedAnnotator, type SparkdownCombinedAnnotatorSnapshot } from "./SparkdownCombinedAnnotator";
import { SparkdownDocument } from "./SparkdownDocument";

const DEBUG = false;

const NEWLINE_REGEX = /\r\n|\r|\n/g;

const LANGUAGE_ID = "sparkdown";

const MINT_SPAN = 4096;

export type SparkdownDocumentContentChangeEvent =
  TextDocumentContentChangeEvent;

interface TextDocumentState {
  tree?: Tree;
  treeFragments?: readonly TreeFragment[];
  treeVersion?: number;
  text?: Text;
  luauCache: LuauDocumentCache;
  annotators: SparkdownCombinedAnnotator;
  validationNodes?: number;
  skipped: Set<keyof SparkdownAnnotators>;
  requested: Set<keyof SparkdownAnnotators>;
  onDemand?: ReadonlySet<keyof SparkdownAnnotators>;
  warming?: Warming;
}

interface Warming {
  key: "compilations";
  at: number;
}

export interface SparkdownDocumentSnapshot {
  uri: string;
  document: SparkdownDocument;
  tree?: Tree;
  treeFragments?: readonly TreeFragment[];
  treeVersion?: number;
  text?: Text;
  annotators: SparkdownCombinedAnnotatorSnapshot;
  skipped: Set<keyof SparkdownAnnotators>;
  requested: Set<keyof SparkdownAnnotators>;
  warming?: Warming;
  compiler?: Compiler;
  edited?: { from: number; suffix: number };
}

export class SparkdownDocumentRegistry {
  protected _parser: TextmateGrammarParser = sharedSparkdownParser();
  get parser() {
    return this._parser;
  }

  protected _luauFileParser?: TextmateGrammarParser;

  parserFor(uri: string): TextmateGrammarParser {
    if (!isLuauFile(uri)) {
      return this._parser;
    }
    this._luauFileParser ??= sharedSparkdownParser(uri);
    return this._luauFileParser;
  }

  protected _profilerId?: string;
  get profilerId() {
    return this._profilerId;
  }
  set profilerId(value: string | undefined) {
    this._profilerId = value;
  }

  protected _syncedDocuments = new Map<string, SparkdownDocument>();

  protected _documentStates = new Map<string, TextDocumentState>();

  protected _annotate: Set<keyof SparkdownAnnotators>;

  protected _active: Set<keyof SparkdownAnnotators>;

  protected _onRequest: ReadonlySet<keyof SparkdownAnnotators>;

  protected _config?: SparkdownAnnotatorConfigs;

  constructor(
    annotate?: (keyof SparkdownAnnotators)[],
    config?: SparkdownAnnotatorConfigs,
    options?: { onRequest?: readonly (keyof SparkdownAnnotators)[] },
  ) {
    this._onRequest = new Set(options?.onRequest);
    this._annotate = new Set([...(annotate ?? []), ...this._onRequest]);
    this._active = this._annotate;
    this._config = config;
  }

  protected activeAnnotators(state: TextDocumentState): Set<keyof SparkdownAnnotators> {
    return new Set(
      [...this._active].filter(
        (key) => (!this._onRequest.has(key) || state.requested.has(key)) && !state.onDemand?.has(key),
      ),
    );
  }

  skipAnnotators(skipped: readonly (keyof SparkdownAnnotators)[]) {
    this._active = new Set(
      [...this._annotate].filter((key) => !skipped.includes(key)),
    );
    for (const [uri, state] of this._documentStates) {
      this.annotateSkipped(uri, state, this.activeAnnotators(state));
    }
  }

  protected annotateSkipped(
    uri: string,
    state: TextDocumentState,
    keys: Iterable<keyof SparkdownAnnotators>,
  ) {
    const behind = new Set(
      [...keys].filter((key) => state.skipped.has(key)),
    );
    if (behind.size === 0 || !state.tree || !state.text) {
      return;
    }
    state.annotators.annotateWhole(state.tree, state.text, behind, uri);
    for (const key of behind) {
      state.skipped.delete(key);
      if (this._onRequest.has(key)) {
        state.requested.add(key);
      }
    }
  }

  isRequested(uri: string, key: keyof SparkdownAnnotators): boolean {
    const state = this._documentStates.get(uri);
    return (state?.requested.has(key) ?? false) && state?.warming?.key !== key;
  }

  isWarming(uri: string, key: keyof SparkdownAnnotators): boolean {
    return this._documentStates.get(uri)?.warming?.key === key;
  }

  warm(uri: string, key: "compilations", more: () => boolean): boolean {
    if (!this._syncedDocuments.has(uri) || !this._onRequest.has(key)) {
      return true;
    }
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    if (!state.tree || !state.text) {
      return true;
    }
    if (!state.warming) {
      if (state.requested.has(key) || !this._active.has(key)) {
        return true;
      }
      state.requested.add(key);
      state.skipped.delete(key);
      state.annotators.beginLowering(state.tree, state.text, uri);
      state.warming = { key, at: 0 };
    }
    const next = state.annotators.lowerAhead(state.tree, state.warming.at, more);
    if (next === undefined) {
      state.warming = undefined;
      return true;
    }
    state.warming.at = next;
    return false;
  }

  release(uri: string, key: keyof SparkdownAnnotators) {
    const state = this._documentStates.get(uri);
    if (!state || !this._onRequest.has(key) || !state.requested.delete(key)) {
      return;
    }
    if (state.warming?.key === key) {
      state.warming = undefined;
    }
    state.skipped.add(key);
    state.annotators.forget(key);
  }

  protected skippedAnnotators(state: TextDocumentState): Set<keyof SparkdownAnnotators> {
    const active = this.activeAnnotators(state);
    return new Set(
      [...this._annotate].filter((key) => !active.has(key)),
    );
  }

  luauCacheFor(uri: string): LuauDocumentCache | undefined {
    return this._documentStates.get(uri)?.luauCache;
  }

  bodyDeclarations(uri: string): BodyDeclarations {
    const { tree, text, luauCache } = this.getDocumentState(uri);
    return tree && text
      ? bodyDeclarationsOf(tree, () => documentString(text), luauCache)
      : { declarationOf: () => null };
  }

  protected getDocumentState(uri: string): TextDocumentState {
    const state = this._documentStates.get(uri);
    if (state) {
      return state;
    }
    const luauCache = new LuauDocumentCache();
    const newState: TextDocumentState = {
      luauCache,
      annotators: new SparkdownCombinedAnnotator(this._config, luauCache),
      skipped: new Set(),
      requested: new Set(),
    };
    newState.skipped = this.skippedAnnotators(newState);
    this._documentStates.set(uri, newState);
    return newState;
  }

  protected applyIncrementalChanges(
    state: TextDocumentState,
    active: Set<keyof SparkdownAnnotators>,
    beforeDocument: SparkdownDocument,
    afterDocument: SparkdownDocument,
    changes: readonly TextDocumentContentChangeEvent[],
  ): Tree {
    profile("start", this._profilerId, "incrementalParse", beforeDocument.uri);
    let validationNodes = 0;
    const changeDocument = beforeDocument.clone();
    for (const c of changes) {
      const change: { range: Range; text: string } =
        "range" in c
          ? { range: c.range, text: c.text }
          : {
              range: { start: { line: 0, character: 0 }, end: changeDocument.positionAt(Number.MAX_VALUE) },
              text: c.text,
            };
      const fromA = changeDocument.offsetAt(change.range.start);
      const toA = changeDocument.offsetAt(change.range.end);
      const fromB = fromA;
      const toB = fromA + change.text.length;
      const treeChange: ChangedRange = { fromA, toA, fromB, toB };
      const annotationChange: ChangeSpec = { from: fromA, to: toA, insert: change.text };
      state.treeFragments = TreeFragment.applyChanges(state.treeFragments!, [treeChange]);
      const documentLengthBeforeChange = changeDocument.length;
      if (state.warming) {
        state.warming.at =
          state.warming.at >= toA
            ? state.warming.at + change.text.length - (toA - fromA)
            : Math.min(state.warming.at, fromA);
      }
      this.noteSnapshotEdit(afterDocument.uri, fromA, documentLengthBeforeChange - toA);
      changeDocument.update([change], changeDocument.version + 1);
      const documentLengthAfterChange = changeDocument.length;
      const text =
        state.text && state.text.length === documentLengthBeforeChange
          ? editedDocumentText(state.text, fromA, toA, change.text, changeDocument.getText())
          : documentText(changeDocument.getText());
      if (state.text) {
        state.luauCache.noteEdit(documentString(state.text), documentString(text), fromA, toA, toB);
      }
      state.text = text;
      const treeBeforeChange = state.tree;
      state.tree = this.parserFor(afterDocument.uri).parse(changeDocument, state.treeFragments);
      noteTreeEdit(treeBeforeChange, state.tree, treeChange);
      carryBodyLocals(treeBeforeChange, state.tree, treeChange, () => documentString(text), state.luauCache);
      state.treeFragments = TreeFragment.addTree(state.tree, state.treeFragments);
      const warming = state.warming;
      const restartsWarming =
        warming !== undefined && (!("range" in c) || state.tree.prop(cachedCompilerProp)?.reparsedFrom == null);
      state.annotators.update(
        state.tree,
        text,
        [annotationChange],
        Math.max(toA + change.text.length, state.tree.length, documentLengthBeforeChange, documentLengthAfterChange),
        restartsWarming ? new Set([...active].filter((key) => key !== warming.key)) : active,
        afterDocument.uri,
      );
      if (restartsWarming) {
        state.annotators.beginLowering(state.tree, text, afterDocument.uri);
        warming.at = 0;
      }
      validationNodes += state.annotators.validationNodes;
    }
    state.treeVersion = afterDocument.version;
    state.skipped = this.skippedAnnotators(state);
    state.validationNodes = validationNodes;
    profile("end", this._profilerId, "incrementalParse", beforeDocument.uri, { validationNodes });
    if (DEBUG) this.print(afterDocument.uri);
    return state.tree!;
  }

  protected parseFullDocument(
    state: TextDocumentState,
    active: Set<keyof SparkdownAnnotators>,
    beforeDocument: SparkdownDocument,
    afterDocument: SparkdownDocument,
    parsed?: Tree,
  ): Tree {
    profile("start", this._profilerId, "fullParse", beforeDocument.uri);
    this.noteSnapshotEdit(afterDocument.uri, 0, 0);
    const text = documentText(afterDocument.getText());
    state.text = text;
    state.tree = parsed ?? this.parserFor(afterDocument.uri).parse(afterDocument);
    state.treeFragments = TreeFragment.addTree(state.tree);
    const warming = state.warming;
    if (warming) active.delete(warming.key);
    state.annotators.create(state.tree, text, active, afterDocument.uri);
    if (warming) {
      state.annotators.beginLowering(state.tree, text, afterDocument.uri);
      warming.at = 0;
    }
    state.treeVersion = afterDocument.version;
    state.skipped = this.skippedAnnotators(state);
    state.validationNodes = state.annotators.validationNodes;
    profile("end", this._profilerId, "fullParse", beforeDocument.uri, { validationNodes: state.validationNodes });
    if (DEBUG) this.print(beforeDocument.uri);
    return state.tree;
  }

  protected updateSyntaxTree(
    beforeDocument: SparkdownDocument,
    afterDocument: SparkdownDocument,
    changes?: readonly TextDocumentContentChangeEvent[],
    parsed?: Tree,
  ): Tree {
    const state = this.getDocumentState(afterDocument.uri);
    if (state.tree && state.treeVersion === afterDocument.version) {
      return state.tree;
    }
    const active = this.activeAnnotators(state);
    return changes && state.treeFragments
      ? this.applyIncrementalChanges(state, active, beforeDocument, afterDocument, changes)
      : this.parseFullDocument(state, active, beforeDocument, afterDocument, parsed);
  }

  protected ensureParsed(uri: string) {
    const syncedDocument = this._syncedDocuments.get(uri);
    if (!syncedDocument) {
      return;
    }
    const state = this.getDocumentState(uri);
    if (!state.tree || state.treeVersion !== syncedDocument.version) {
      this.updateSyntaxTree(syncedDocument, syncedDocument);
    }
  }

  tree(uri: string) {
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    return state.tree;
  }

  protected finishAnnotating(
    uri: string,
    state: TextDocumentState,
    key: keyof SparkdownAnnotators,
  ) {
    const warming = state.warming;
    if (warming?.key === key) {
      this.warm(uri, warming.key, () => true);
    }
    this.annotateSkipped(uri, state, [key]);
  }

  annotations(uri: string) {
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    const annotations = state.annotators.get();
    const lazy = new Set(state.skipped);
    if (state.warming) {
      lazy.add(state.warming.key);
    }
    for (const key of lazy) {
      Object.defineProperty(annotations, key, {
        configurable: true,
        enumerable: true,
        get: () => {
          this.finishAnnotating(uri, state, key);
          return state.annotators.current[key].current;
        },
      });
    }
    return annotations;
  }

  annotator(uri: string, key: keyof SparkdownAnnotators): SparkdownCombinedAnnotator {
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    this.finishAnnotating(uri, state, key);
    return state.annotators;
  }

  validationsWithin(uri: string, from: number, to: number) {
    this.ensureParsed(uri);
    const { annotators, skipped, tree, text } = this.getDocumentState(uri);
    return tree && text && skipped.has("validations")
      ? annotators.validationsWithin(tree, text, from, to, uri)
      : annotators.current.validations.current;
  }

  validationNodes(uri: string): number | undefined {
    return this._documentStates.get(uri)?.validationNodes;
  }

  memoStats(uri: string) {
    return this._documentStates.get(uri)?.annotators.current.compilations.memoStats;
  }

  revalidate(uri: string) {
    if (!this._documentStates.get(uri)?.tree) return;
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    if (!this.activeAnnotators(state).has("validations")) {
      if (this._annotate.has("validations")) {
        state.skipped.add("validations");
      }
      return;
    }
    if (state.tree) {
      state.annotators.revalidate(state.tree);
    }
  }

  relowerCompilations(
    uri: string,
    ranges: readonly { from: number; to: number }[],
  ) {
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    if (state.tree && ranges.length > 0) {
      state.annotators.relowerCompilations(state.tree, ranges);
    }
  }

  defineTypeNames(uri: string): ReadonlySet<string> {
    this.ensureParsed(uri);
    const state = this.getDocumentState(uri);
    const indexed = state.annotators.defineTypeNames;
    if (indexed) {
      return indexed;
    }
    const document = this._syncedDocuments.get(uri);
    if (!state.tree || !document) {
      return new Set<string>();
    }
    const text = document.getText();
    return collectDefineTypeNames(state.tree, (from, to) =>
      text.slice(from, to),
    );
  }

  get(uri: string) {
    return this._syncedDocuments.get(uri);
  }

  has(uri: string) {
    return this._syncedDocuments.has(uri);
  }

  keys() {
    return this._syncedDocuments.keys();
  }

  all() {
    return this._syncedDocuments.values();
  }

  print(uri: string) {
    const tree = this.tree(uri);
    const document = this.get(uri);
    if (tree && document) {
      console.log(printTree(tree, document));
    }
  }

  add(
    params: {
      textDocument: {
        uri: string;
        text: string;
        version: number | null;
        languageId: string | null;
      };
    },
    options?: {
      defer?: boolean;
      parsed?: ParsedText;
      onDemand?: readonly (keyof SparkdownAnnotators)[];
    },
  ) {
    return this.set(params, options);
  }

  set(
    params: {
      textDocument: {
        uri: string;
        text: string;
        version: number | null;
        languageId: string | null;
      };
    },
    options?: {
      defer?: boolean;
      parsed?: ParsedText;
      onDemand?: readonly (keyof SparkdownAnnotators)[];
    },
  ) {
    const td = params.textDocument;
    const beforeDocument =
      this._syncedDocuments.get(td.uri) ||
      new SparkdownDocument(td.uri, td.languageId ?? LANGUAGE_ID, -1, "");
    const syncedDocument = new SparkdownDocument(
      td.uri,
      td.languageId ?? LANGUAGE_ID,
      td.version ?? beforeDocument.version + 1,
      td.text.replace(NEWLINE_REGEX, "\n"),
    );
    this._syncedDocuments.set(td.uri, syncedDocument);
    const state = this.getDocumentState(td.uri);
    state.onDemand = options?.onDemand ? new Set(options.onDemand) : undefined;
    if (options?.defer) {
      state.tree = undefined;
      state.treeFragments = undefined;
      state.treeVersion = undefined;
      state.text = undefined;
      return true;
    }
    if (
      state.tree &&
      state.treeVersion === beforeDocument.version &&
      beforeDocument.getText() === syncedDocument.getText()
    ) {
      state.treeVersion = syncedDocument.version;
      this.annotateSkipped(td.uri, state, this.activeAnnotators(state));
      return true;
    }
    const parsed = options?.parsed;
    this.updateSyntaxTree(
      beforeDocument,
      syncedDocument,
      undefined,
      parsed &&
        parsed.parser === this.parserFor(td.uri) &&
        parsed.text === syncedDocument.getText()
        ? parsed.tree
        : undefined,
    );
    return true;
  }

  holdsText(uri: string, changes: readonly TextDocumentContentChangeEvent[]) {
    const document = this._syncedDocuments.get(uri);
    if (!document || changes.length === 0 || changes.some((c) => "range" in c)) {
      return false;
    }
    const text = document.getText();
    return changes.every((c) => !("range" in c) && c.text.replace(NEWLINE_REGEX, "\n") === text);
  }

  parsedText(uri: string): ParsedText | undefined {
    const tree = this.tree(uri);
    const document = this._syncedDocuments.get(uri);
    return tree && document
      ? { tree, text: document.getText(), parser: this.parserFor(uri) }
      : undefined;
  }

  update(params: {
    textDocument: {
      uri: string;
      version: number;
    };
    contentChanges: TextDocumentContentChangeEvent[];
  }) {
    const td = params.textDocument;
    const changes = params.contentChanges;
    if (changes.length === 0) {
      return false;
    }
    if (td.version == null) {
      throw new Error(
        `Received document change event for ${td.uri} without valid version identifier`,
      );
    }
    const existingDocument = this._syncedDocuments.get(td.uri);
    if (existingDocument && existingDocument.version === td.version) {
      return false;
    }
    if (existingDocument && this.holdsText(td.uri, changes)) {
      const state = this._documentStates.get(td.uri);
      const current = state?.tree && state.treeVersion === existingDocument.version;
      existingDocument.update([], td.version);
      if (current) {
        state.treeVersion = td.version;
      }
      return true;
    }
    let syncedDocument =
      this._syncedDocuments.get(td.uri) ||
      new SparkdownDocument(td.uri, LANGUAGE_ID, td.version - 1, "");
    if (syncedDocument) {
      const beforeDocument = syncedDocument.clone();
      const normalizedChanges: TextDocumentContentChangeEvent[] = [];
      for (const c of changes) {
        const normalizedText = c.text.replace(NEWLINE_REGEX, "\n");
        if ("range" in c) {
          normalizedChanges.push({
            range: c.range,
            text: normalizedText,
          });
        } else {
          normalizedChanges.push({
            text: normalizedText,
          });
        }
      }
      syncedDocument.update(normalizedChanges, td.version);
      if (syncedDocument) {
        this._syncedDocuments.set(td.uri, syncedDocument);
        this.updateSyntaxTree(
          beforeDocument,
          syncedDocument,
          normalizedChanges,
        );
      }
    }
    return true;
  }

  snapshot(
    uri: string,
    editedFrom?: number,
  ): SparkdownDocumentSnapshot | undefined {
    const document = this._syncedDocuments.get(uri);
    if (!document || this._snapshots.has(uri)) {
      return undefined;
    }
    if (editedFrom !== undefined) {
      this.mintSplitPoints(uri, document, editedFrom);
    }
    this._syncedDocuments.set(uri, document.clone());
    const state = this.getDocumentState(uri);
    const compiler = state.tree?.prop(cachedCompilerProp);
    const snapshot: SparkdownDocumentSnapshot = {
      uri,
      document,
      tree: state.tree,
      treeFragments: state.treeFragments,
      treeVersion: state.treeVersion,
      text: state.text,
      annotators: state.annotators.snapshot(this._annotate),
      skipped: new Set(state.skipped),
      requested: new Set(state.requested),
      warming: state.warming && { ...state.warming },
      compiler: compiler?.beginJournal() ? compiler : undefined,
    };
    this._snapshots.set(uri, snapshot);
    return snapshot;
  }

  restore(snapshot: SparkdownDocumentSnapshot) {
    this._snapshots.delete(snapshot.uri);
    this._syncedDocuments.set(snapshot.uri, snapshot.document);
    const state = this.getDocumentState(snapshot.uri);
    const edited = snapshot.edited;
    if (edited && state.text && snapshot.text) {
      state.luauCache.noteEdit(
        documentString(state.text),
        documentString(snapshot.text),
        edited.from,
        state.text.length - edited.suffix,
        snapshot.text.length - edited.suffix,
      );
    }
    snapshot.compiler?.rollback();
    state.tree = snapshot.tree;
    state.treeFragments = snapshot.treeFragments;
    state.treeVersion = snapshot.treeVersion;
    state.text = snapshot.text;
    state.annotators.restore(snapshot.annotators);
    state.skipped = snapshot.skipped;
    state.requested = snapshot.requested;
    state.warming = snapshot.warming && { ...snapshot.warming };
  }

  protected mintSplitPoints(
    uri: string,
    document: SparkdownDocument,
    pos: number,
  ) {
    const state = this.getDocumentState(uri);
    const tree = state.tree;
    const compiler = tree?.prop(cachedCompilerProp);
    if (
      !tree ||
      !compiler ||
      !state.treeFragments ||
      state.treeVersion !== document.version ||
      (tree as { __compilerEpoch?: number }).__compilerEpoch !==
        compiler.reuseEpoch
    ) {
      return;
    }
    const range = compiler.reparseRange(pos);
    const recorded = this._unsplit.get(compiler);
    const unsplit =
      recorded?.epoch === compiler.reuseEpoch ? recorded.ranges : [];
    if (
      range.to - range.from <= MINT_SPAN ||
      unsplit.some((r) => r.from <= pos && pos <= r.to)
    ) {
      return;
    }
    const length = document.getText().length;
    const from = Math.min(pos, length - 1);
    if (from < 0) {
      return;
    }
    profile("start", this._profilerId, "mintSplitPoints", uri);
    const minted = this.parserFor(uri).parse(
      document,
      TreeFragment.applyChanges(state.treeFragments, [
        { fromA: from, toA: from + 1, fromB: from, toB: from + 1 },
      ]),
    );
    if (minted.prop(cachedCompilerProp) === compiler) {
      (tree as { __compilerEpoch?: number }).__compilerEpoch =
        compiler.reuseEpoch;
      const after = compiler.reparseRange(pos);
      this._unsplit.set(compiler, {
        epoch: compiler.reuseEpoch,
        ranges:
          after.to - after.from > MINT_SPAN ? [...unsplit, after] : unsplit,
      });
    } else {
      this._unsplit.set(compiler, {
        epoch: compiler.reuseEpoch,
        ranges: [...unsplit, range],
      });
    }
    profile("end", this._profilerId, "mintSplitPoints", uri);
  }

  protected _unsplit = new WeakMap<
    Compiler,
    { epoch: number; ranges: { from: number; to: number }[] }
  >();

  protected _snapshots = new Map<string, SparkdownDocumentSnapshot>();

  protected noteSnapshotEdit(uri: string, from: number, suffix: number) {
    const snapshot = this._snapshots.get(uri);
    if (!snapshot) {
      return;
    }
    snapshot.edited = snapshot.edited
      ? {
          from: Math.min(snapshot.edited.from, from),
          suffix: Math.min(snapshot.edited.suffix, suffix),
        }
      : { from, suffix };
  }

  remove(params: {
    textDocument: {
      uri: string;
    };
  }) {
    const td = params.textDocument;
    const syncedDocument = this._syncedDocuments.get(td.uri);
    this._syncedDocuments.delete(td.uri);
    this._documentStates.delete(td.uri);
    return Boolean(syncedDocument);
  }
}
