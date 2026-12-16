import { isExplicitRuleName } from "../utils/explicitRuleNames";

import { type SyntaxNode } from "@lezer/common";

function* childrenOf(node: SyntaxNode | null | undefined) {
  for (let c = node?.firstChild; c; c = c.nextSibling) {
    yield c;
  }
}

function contentOf(node: SyntaxNode | null | undefined) {
  if (!node) return null;
  for (const c of childrenOf(node)) {
    if (c.name === `${node.name}_content`) return c;
  }
  return null;
}

export function isTrivia(node: { readonly name: string; readonly from: number; readonly to: number }) {
  return (
    node.from === node.to ||
    node.name === "Newline" ||
    node.name.endsWith("Whitespace") ||
    node.name.includes("Comment") ||
    node.name.endsWith("_begin") ||
    node.name.endsWith("_end")
  );
}

export function soleVariableName(path: SyntaxNode): SyntaxNode | null {
  const parts = [...childrenOf(contentOf(path))].filter((c) => !isTrivia(c));
  if (parts.length !== 1 || !isExplicitRuleName(parts[0]!.name, "LuauAccessPart")) return null;
  const inPart = [...childrenOf(parts[0])].filter((c) => !isTrivia(c));
  if (inPart.length !== 1 || inPart[0]!.name !== "LuauVariable") return null;
  const token = inPart[0]!.firstChild?.firstChild;
  return token?.name === "LuauVariableName" ? token : null;
}

