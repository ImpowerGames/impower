import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { findChildByName, isDefineMethodCall, nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode } from "@lezer/common";
import { WHITESPACE_NODES } from "../nodeReads";
import { type Rewrite } from "./rewrite";

const COMPACTABLE_BLOCKS = nodeNameSet(["LuauFunctionDefinition", "LuauDefine", "LuauMethodDefinition"]);

const SIGNATURE_NAMES = nodeNameSet([
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauFunctionDeclarationName",
]);

const textEnd = (document: SparkdownDocument, { from, to }: SyntaxNode): number =>
  from + document.read(from, to).trimEnd().length;

function holdsCode(body: SyntaxNode): boolean {
  for (const content of body.getChildren("LuauFunctionBody_content")) {
    for (let child = content.firstChild; child; child = child.nextSibling) {
      if (!WHITESPACE_NODES.has(child.name)) return true;
    }
  }
  return false;
}

function emptyBodyStart(
  document: SparkdownDocument,
  content: SyntaxNode,
  headerEnd: number | undefined,
): number | undefined {
  let signatureEnd = headerEnd;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (SIGNATURE_NAMES.has(child.name)) {
      signatureEnd = textEnd(document, child);
    } else if (child.name === "LuauFunctionBody") {
      if (signatureEnd != null && holdsCode(child)) return undefined;
    } else if (child.name === "LuauFunctionHeaderLineBreak") {
      if (document.read(child.from, child.to).trim()) return undefined;
    } else if (signatureEnd != null && !WHITESPACE_NODES.has(child.name)) {
      return undefined;
    }
  }
  return signatureEnd ?? content.from;
}

export function compactEmptyBlocks({ document, tree, walk, edits }: Rewrite): void {
  tree.iterate({
    ...walk,
    enter: ({ name, node }) => {
      if (!COMPACTABLE_BLOCKS.has(name)) return;
      if (isDefineMethodCall(node, (pos) => document.positionAt(pos).line)) return;
      const begin = findChildByName(node, `${name}_begin`);
      const content = findChildByName(node, `${name}_content`);
      const end = findChildByName(node, `${name}_end`);
      if (!content || !end || end.from === end.to) return;
      const from = emptyBodyStart(
        document,
        content,
        name === "LuauDefine" && begin ? textEnd(document, begin) : undefined,
      );
      if (from === undefined) return;
      const endText = document.read(end.from, end.to);
      const to = end.from + endText.length - endText.trimStart().length;
      if (from >= to) return;
      const between = document.read(from, to);
      if (between === " " || between.trim() !== "") return;
      edits.push({ from, to }, " ", "empty_block_compact");
    },
  });
}
