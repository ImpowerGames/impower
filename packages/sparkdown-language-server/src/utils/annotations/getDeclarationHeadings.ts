import { SparkdownAnnotations } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { endKeywordOf, flowBlockHolding } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { Position, Range } from "vscode-languageserver-textdocument";
import { flowBlocksAround } from "../syntax/flowBlocksAround";

export interface DeclarationHeading {
  type: "scene" | "branch" | "function" | "label";
  name: string;
  nameRange: Range;
  end: Position;
  children: DeclarationHeading[];
}

export const getDeclarationHeadings = (
  document: SparkdownDocument,
  annotations: SparkdownAnnotations,
  tree: Tree | undefined,
): DeclarationHeading[] => {
  if (!tree) return [];
  const top: DeclarationHeading[] = [];
  const flows = new Map<number, DeclarationHeading>();
  const functions: { heading: DeclarationHeading; to: number }[] = [];
  const lineEnd = (line: number): Position => ({
    line,
    character: document
      .getText({
        start: { line, character: 0 },
        end: { line: line + 1, character: 0 },
      })
      .replace(/\r?\n$/, "").length,
  });
  const flowEnd = (block: SyntaxNode): Position => {
    const end = endKeywordOf(block);
    if (end) return document.positionAt(end.to);
    return lineEnd(block.to < document.length ? document.positionAt(block.to).line - 1 : document.lineCount - 1);
  };
  const flowAround = (node: SyntaxNode | null): DeclarationHeading | undefined =>
    (node ? flowBlocksAround(node) : []).map((block) => flows.get(block.from)).find((heading) => heading !== undefined);
  const place = (heading: DeclarationHeading, parent: DeclarationHeading | undefined) => {
    (parent ? parent.children : top).push(heading);
  };
  const functionDefinition = (from: number) => {
    let node: SyntaxNode | null = tree.resolveInner(from, 1);
    while (node && node.name !== "LuauFunctionDefinition") {
      node = node.parent;
    }
    return node;
  };
  const cur = annotations.declarations?.iter();
  while (cur?.value) {
    const type = cur.value.type;
    while (functions.length && functions.at(-1)!.to <= cur.from) {
      functions.pop();
    }
    const nameRange = document.range(cur.from, cur.to);
    const heading = (type: DeclarationHeading["type"]): DeclarationHeading => ({
      type,
      name: document.getText(nameRange),
      nameRange,
      end: nameRange.end,
      children: [],
    });
    if (type === "function") {
      const h = heading("function");
      const definition = functionDefinition(cur.from);
      if (definition) {
        h.end = document.positionAt(definition.to);
      }
      place(h, functions.at(-1)?.heading ?? flowAround(definition));
      functions.push({ heading: h, to: definition?.to ?? cur.to });
    }
    const block = flowBlockHolding(tree.resolveInner(cur.from, 1));
    if (block && (type === "scene" || type === "branch")) {
      const h = heading(type);
      h.end = flowEnd(block);
      place(h, flowAround(block.parent));
      flows.set(block.from, h);
    }
    if (type === "label") {
      place(heading("label"), flowAround(block));
    }
    cur.next();
  }
  return top;
};
