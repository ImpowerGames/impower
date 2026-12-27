import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { definitionAnnotations } from "../../syntax/definitionAnnotations";
import { AstLocal, AstStatBlock, AstStatLocal, type AstStat } from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import { HIDDEN_LINES } from "./LuauDocumentChecker";
import { LineIndex } from "./luauReadTypes";
import { readLuauType } from "./readLuauAst";
import { holdsCheckedTypes } from "./readDefinitionTokens";

const ANNOTATION_MARK = "\u0004";
const UNWRITABLE: Readonly<Record<string, string>> = { "\0": "", "\u0001": "", "\u0002": "", "\r": "", "\n": "\u0003" };

class HiddenLineIndex extends LineIndex {
  override position(offset: number): Position {
    const { line, column } = super.position(offset);
    return new Position(HIDDEN_LINES + line, column);
  }
}

export function annotationText(annotation: SyntaxNodeLike, text: string): string {
  return text
    .slice(annotation.from, annotation.to)
    .replace(/^\s*:/, "")
    .trim()
    .replace(/[\0\u0001\u0002\r\n]/g, (character) => UNWRITABLE[character]!);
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

export function declareAnnotations(prelude: AstStatBlock, tree: Tree, text: string): { root: AstStatBlock; texts: readonly string[] } {
  const declared = new Map<string, AstStat>();
  let index: LineIndex | undefined;
  for (const define of typedDefines(tree, text)) {
    for (const annotation of definitionAnnotations(define, (from, to) => text.slice(from, to))) {
      const written = annotationText(annotation, text);
      if (declared.has(written)) continue;
      const type = readLuauType(annotation, text, (index ??= new HiddenLineIndex(text)));
      if (!type) continue;
      const at = new Location(type.location.begin, type.location.begin);
      declared.set(written, new AstStatLocal(at, [new AstLocal(`${ANNOTATION_MARK}${written}`, at, undefined, 0, 0, type)], [], undefined));
    }
  }
  if (declared.size === 0) return { root: prelude, texts: [] };
  return { root: new AstStatBlock(prelude.location, [...prelude.body, ...declared.values()]), texts: [...declared.keys()] };
}
