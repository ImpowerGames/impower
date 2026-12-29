import { type SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { definitionAnnotations, untypedDefinitionKind } from "../../syntax/definitionAnnotations";
import { AstLocal, AstStatBlock, AstStatLocal, AstTypeReference, AstTypeUnion, type AstStat, type AstType } from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import { HIDDEN_LINES, type LuauUnit } from "./LuauDocumentChecker";
import { INFERRED_KINDS_URI, inferredKindsIn, kindsNamedIn } from "./inferredKinds";
import { LineIndex } from "./luauReadTypes";
import { readLuauType } from "./readLuauAst";
import type { LuauDocumentCache } from "./luauDocumentCache";
import type { AnalysisDocumentInput } from "./SparkdownAnalysis";
import { type FunctionSignature, readSignature, shapeText } from "./functionSignatures";
import { functionsIn, holdsCheckedTypes } from "./readDefinitionTokens";

const ANNOTATION_MARK = "\u0004";

class HiddenLineIndex extends LineIndex {
  override position(offset: number): Position {
    const { line, column } = super.position(offset);
    return new Position(HIDDEN_LINES + line, column);
  }
}

const annotated = (written: string, type: AstType, at: Location): AstStatLocal =>
  new AstStatLocal(at, [new AstLocal(`${ANNOTATION_MARK}${written}`, at, undefined, 0, 0, type)], [], undefined);

export function inferredKindsDocument(shapes: ReadonlyMap<string, string>): AnalysisDocumentInput | undefined {
  const inferred = [...new Set([...shapes.values()].flatMap(inferredKindsIn))].sort();
  if (inferred.length === 0) return undefined;
  const locals = inferred.map((written, line) => {
    const at = new Location(new Position(line, 0), new Position(line, 0));
    const kinds = kindsNamedIn(written).map((kind) => new AstTypeReference(at, undefined, kind, undefined, at));
    return annotated(written, kinds.length === 1 ? kinds[0]! : new AstTypeUnion(at, kinds), at);
  });
  const root = new AstStatBlock(new Location(new Position(0, 0), new Position(locals.length - 1, 0)), locals);
  const declares: LuauUnit = { kind: "prelude", root, errors: [], hotcomments: [], lines: [...locals.keys()], key: JSON.stringify(inferred), tokenRanges: [], markRanges: [] };
  return { uri: INFERRED_KINDS_URI, version: 0, text: "", tree: Tree.empty, mode: "strict", declares };
}

export function annotationText(annotation: SyntaxNodeLike, text: string): string {
  return shapeText(text.slice(annotation.from, annotation.to).replace(/^\s*:/, "").trim());
}

const typedDefinesRead = new WeakMap<Tree, readonly SyntaxNode[]>();

export function typedDefines(tree: Tree, text: string): readonly SyntaxNode[] {
  let found = typedDefinesRead.get(tree);
  if (!found) {
    const defines: SyntaxNode[] = [];
    for (const node of topLevelNodes(tree)) {
      if (node.name === "LuauDefine" && holdsCheckedTypes(node, text)) defines.push(node);
    }
    typedDefinesRead.set(tree, (found = defines));
  }
  return found;
}

function signaturesIn(tree: Tree, text: string, cache: LuauDocumentCache | undefined, index: () => LineIndex): FunctionSignature[] {
  const kept = new Map<string, readonly FunctionSignature[]>();
  for (const define of topLevelNodes(tree)) {
    if (define.name !== "LuauDefine" || untypedDefinitionKind(define, (from, to) => text.slice(from, to))) continue;
    const written = text.slice(define.from, define.to);
    const signatures = cache?.signatures.get(written) ?? functionsIn(define, text, index()).flatMap(({ node, name }) => readSignature(node, name !== null, text, index()) ?? []);
    kept.set(written, signatures);
  }
  if (cache) cache.signatures = kept;
  return [...kept.values()].flat();
}

export function declareAnnotations(prelude: AstStatBlock, tree: Tree, text: string, cache?: LuauDocumentCache): { root: AstStatBlock; texts: readonly string[] } {
  const declared = new Map<string, AstStat>();
  let hidden: LineIndex | undefined;
  const index = () => (hidden ??= new HiddenLineIndex(text));
  const declare = (written: string, type: AstType) => {
    declared.set(written, annotated(written, type, new Location(type.location.begin, type.location.begin)));
  };
  for (const define of typedDefines(tree, text)) {
    for (const annotation of definitionAnnotations(define, (from, to) => text.slice(from, to))) {
      const written = annotationText(annotation, text);
      if (declared.has(written)) continue;
      const type = readLuauType(annotation, text, index());
      if (type) declare(written, type);
    }
  }
  for (const signature of signaturesIn(tree, text, cache, index)) if (!declared.has(signature.text)) declare(signature.text, signature.type);
  if (declared.size === 0) return { root: prelude, texts: [] };
  return { root: new AstStatBlock(prelude.location, [...prelude.body, ...declared.values()]), texts: [...declared.keys()] };
}
