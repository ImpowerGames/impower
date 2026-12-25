import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import {
  evaluatedIn,
  PassWorkCounter,
  topLevelNodeCount,
  TreeIndex,
} from "../diagnostics/passWork";
import { ancestorMatching, topLevelNodes } from "../syntax/cstTraversal";
import {
  sceneStatementsAfterBranches,
  scopeOf,
  topLevelStatements,
} from "../syntax/declarations";
import { AMEND_KEYWORDS, amendKeywordNode, configKindOf } from "../syntax/amendSyntax";
import { headerKindNode } from "../syntax/defineSyntax";
import { KeywordIndex } from "../syntax/findKeywordNodes";
import { LocalBindings } from "../syntax/localBinding";
import { LOCAL_SCOPE_NODES } from "../syntax/localScopes";
import { hasLuauExtension } from "../syntax/parser";
import { nodeNameSet } from "../syntax/ruleNames";
import { frontMatterFields } from "../syntax/serialization";
import { bodyDeclarationsOf } from "../typecheck/bridge/bodyLocals";
import type { SparkdownNodeName } from "../types/documentTypes";
import type {
  ScriptBody,
  ScriptLoop,
  ScriptStructure,
} from "../types/programAddress";
import type { DeclarationRange, ScriptDeclarations } from "../types/declarationTypes";
import type { SparkProgram } from "../types/programTypes";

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
const FUNCTION_DEFINITION_NODES = nodeNameSet(["LuauFunctionDefinition"]);
const UI_DECLARATION_KEYWORDS: [SparkdownNodeName, string][] = [
  ["LuauLayout", "layout"],
  ["LuauScreen", "screen"],
  ["LuauComponent", "component"],
];
const UI_DECLARATION_NODES = nodeNameSet(
  UI_DECLARATION_KEYWORDS.map(([name]) => name),
);
const DEFINE_NODES = nodeNameSet(["LuauDefine"]);
const FUNCTION_OR_DEFINE_NODES = new Set([...LOCAL_SCOPE_NODES.constScopes, ...DEFINE_NODES]);
const UI_SPAN_KEYWORDS = [
  ...UI_DECLARATION_KEYWORDS.map(([, keyword]) => keyword),
  "define",
  ...AMEND_KEYWORDS,
];
const UI_DEFINE_TYPES = new Set(["config", "color"]);

function scanAnnotationLine(
  text: string,
  state: { annotation: string; depth: number },
): boolean {
  let quote: string | undefined;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) {
        quote = undefined;
      } else if (c === "\\") {
        state.annotation += c;
        i += 1;
        state.annotation += text[i] ?? "";
        continue;
      }
    } else if (text.startsWith("--", i)) {
      break;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if ("({[<".includes(c)) {
      state.depth += 1;
    } else if (")}]".includes(c) || (c === ">" && text[i - 1] !== "-")) {
      state.depth -= 1;
    } else if (state.depth === 0 && (c === "=" || c === ",")) {
      return true;
    }
    state.annotation += c;
  }
  return false;
}

function readStoreTypeAnnotation(
  rest: string,
  lineAfter: (index: number) => string | undefined,
): string | undefined {
  const colon = /^\s*:/.exec(rest);
  if (!colon) {
    return undefined;
  }
  const state = { annotation: "", depth: 0 };
  let text = rest.slice(colon[0].length);
  for (let next = 0; ; next += 1) {
    if (scanAnnotationLine(text, state)) {
      return state.annotation.trim() || undefined;
    }
    const line = state.depth > 0 && next < 200 ? lineAfter(next) : undefined;
    if (line === undefined) {
      return state.annotation.trim() || undefined;
    }
    state.annotation += "\n";
    text = line;
  }
}

function extractFrontMatter(
  doc: SparkdownDocument | undefined,
  tree: Tree | undefined,
): Record<string, string[]> | undefined {
  if (!doc || !tree) {
    return undefined;
  }
  const frontMatter = frontMatterFields(tree, (from, to) => doc.read(from, to));
  return Object.keys(frontMatter).length > 0 ? frontMatter : undefined;
}

function extractScriptStructure(
  doc: SparkdownDocument | undefined,
  tree: Tree | undefined,
): ScriptStructure {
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

function isUiSpanNode(doc: SparkdownDocument, node: SyntaxNode): boolean {
  if (UI_DECLARATION_NODES.has(node.name)) {
    return true;
  }
  if (!DEFINE_NODES.has(node.name)) {
    return false;
  }
  const read = (from: number, to: number) => doc.read(from, to);
  const header = getDescendent("LuauDefineNameAndInheritance", node);
  const amends = amendKeywordNode(node) !== null;
  const typeNode = headerKindNode(header) ?? (amends && header ? getDescendent("LuauDefineName", header) : undefined);
  const defineType = typeNode ? read(typeNode.from, typeNode.to).trim() : "";
  return UI_DEFINE_TYPES.has(defineType) || configKindOf(node, read) !== null;
}

function declaresGlobalFunction(
  tree: Tree,
  name: string,
  nameFrom: number,
  uri: string,
  read: (from: number, to: number) => string,
  bindings: LocalBindings,
): boolean {
  const definition: SyntaxNode | null = ancestorMatching(
    tree.resolveInner(nameFrom, 1),
    FUNCTION_DEFINITION_NODES,
    Infinity,
  );
  if (!definition) {
    return true;
  }
  const scope = scopeOf(definition, read);
  const around: SyntaxNode | null = ancestorMatching(definition, FUNCTION_OR_DEFINE_NODES, Infinity);
  if (scope === "local" || around?.name === "LuauDefine") {
    return false;
  }
  if (!around && !hasLuauExtension(uri)) {
    return true;
  }
  return scope !== "const" && bindings.bindingAround(definition, name, nameFrom) === null;
}

function extractDeclarations(
  doc: SparkdownDocument,
  tree: Tree,
  documents: SparkdownDocumentRegistry,
  uri: string,
  flowEnds: [headerLine: number, endLine: number][],
  sceneSpans: [headerLine: number, lastLine: number][],
): ScriptDeclarations {
  const script: ScriptDeclarations = {
    flowEnds,
    sceneSpans,
    functionLocations: [],
    globalFunctions: [],
    sceneLocations: [],
    branchLocations: [],
    labelLocations: [],
    storeTypes: [],
  };
  let path: { kind: "scene" | "branch" | "label"; name: string }[] = [];
  const cur = documents.annotations(uri).declarations.iter();
  const read = (from: number, to: number) => doc.read(from, to);
  const bindings = new LocalBindings(
    tree,
    read,
    bodyDeclarationsOf(tree, () => read(0, doc.length), documents.luauCacheFor(uri)),
  );
  const pathName = () => path.map((part) => part.name).join(".");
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
    if (type === "function") {
      script.functionLocations.push([name, range]);
      if (declaresGlobalFunction(tree, name, cur.from, uri, read, bindings)) {
        script.globalFunctions.push(name);
      }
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
        ? readStoreTypeAnnotation(line.slice(end.character), (index) =>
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

export class ScriptDeclarationIndex {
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

  frontMatterOf(
    documents: SparkdownDocumentRegistry,
    uri: string,
  ): Record<string, string[]> | undefined {
    const doc = documents.get(uri);
    const tree = doc ? documents.tree(uri) : undefined;
    return extractFrontMatter(doc, tree);
  }

  flowEndsOf(
    documents: SparkdownDocumentRegistry,
    uri: string,
  ): [headerLine: number, endLine: number][] {
    const doc = documents.get(uri);
    const tree = doc ? documents.tree(uri) : undefined;
    if (!doc || !tree) {
      return [];
    }
    const known = this._flowEnds.get(tree);
    if (known) {
      return known;
    }
    const ends: [number, number][] = [];
    const cur = documents.annotations(uri).declarations.iter();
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
    documents: SparkdownDocumentRegistry,
    uri: string,
    ends: readonly (readonly [number, number])[],
  ): [headerLine: number, lastLine: number][] {
    const doc = documents.get(uri);
    const cur = doc ? documents.annotations(uri).declarations.iter() : undefined;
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
    documents: SparkdownDocumentRegistry,
    uri: string,
    passWork: PassWorkCounter,
  ): readonly [firstLine: number, lastLine: number][] {
    const doc = documents.get(uri);
    const tree = doc ? documents.tree(uri) : undefined;
    if (!doc || !tree) {
      return [];
    }
    const known = this._uiSpans.get(tree);
    if (known) {
      passWork.pass(this._uiNodes.name, "top-level nodes").reused +=
        topLevelNodeCount(tree);
      return known;
    }
    const spans = this._uiNodes
      .get(
        passWork,
        uri,
        tree,
        doc.read(0, doc.length),
        (node) => isUiSpanNode(doc, node),
        () => undefined,
      )
      .map(({ from, to }): [number, number] => [
        doc.lineAt(from),
        doc.lineAt(Math.max(from, to - 1)),
      ]);
    this._uiSpans.set(tree, spans);
    return spans;
  }

  structureOf(
    documents: SparkdownDocumentRegistry,
    uri: string,
  ): ScriptStructure {
    const doc = documents.get(uri);
    const tree = doc ? documents.tree(uri) : undefined;
    return extractScriptStructure(doc, tree);
  }

  topLevelStatementsOf(
    uri: string,
    tree: Tree,
    document: SparkdownDocument,
    passWork: PassWorkCounter,
  ): ReadonlyMap<number, boolean> {
    passWork.pass(this._topLevelStatements.name, "top-level nodes");
    return this._topLevelStatements.get(passWork, uri, tree, () =>
      topLevelStatements(topLevelNodes(tree), (from, to) =>
        document.read(from, to),
      ),
    );
  }

  sceneResumesOf(
    documents: SparkdownDocumentRegistry,
    uri: string,
    passWork: PassWorkCounter,
  ): ReadonlySet<number> {
    const flowTree = hasLuauExtension(uri) ? undefined : documents.tree(uri);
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

  scriptDeclarationsOf(
    documents: SparkdownDocumentRegistry,
    scriptUri: string,
    passWork: PassWorkCounter,
  ): ScriptDeclarations | undefined {
    const doc = documents.get(scriptUri);
    const tree = doc && documents.tree(scriptUri);
    if (!doc || !tree) {
      return undefined;
    }
    return this._scriptDeclarations.get(passWork, scriptUri, tree, () => {
      const flowEnds = this.flowEndsOf(documents, scriptUri);
      const sceneSpans = this.sceneSpansOf(documents, scriptUri, flowEnds);
      return extractDeclarations(doc, tree, documents, scriptUri, flowEnds, sceneSpans);
    });
  }

  declaredParentTypes(
    documents: SparkdownDocumentRegistry,
    program: SparkProgram,
    passWork: PassWorkCounter,
  ): Set<string> {
    const declaredParentTypes = new Set<string>();
    const work = passWork.pass("declaredParentTypes", "marks");
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = documents.get(scriptUri);
      const tree = documents.tree(scriptUri);
      if (!doc || !tree) continue;
      const set = documents.annotations(scriptUri).declarations;
      let found = this._declaredParentTypes.get(set);
      if (found) {
        work.reused += set.size;
      } else {
        found = this.collectScriptParentTypes(scriptUri, doc, tree, set, work);
        this._declaredParentTypes.set(set, found);
      }
      for (const type of found) declaredParentTypes.add(type);
    }
    return declaredParentTypes;
  }

  protected collectScriptParentTypes(
    scriptUri: string,
    doc: SparkdownDocument,
    tree: Tree,
    set: ReturnType<SparkdownDocumentRegistry["annotations"]>["declarations"],
    work: ReturnType<PassWorkCounter["pass"]>,
  ): readonly string[] {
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
    return types;
  }
}
