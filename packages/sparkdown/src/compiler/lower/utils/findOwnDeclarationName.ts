import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export function findOwnDeclarationName<N extends SyntaxNodeLike>(fnDefNode: N): NodeOf<N> | null {
  let content: SyntaxNodeLike | null = fnDefNode.firstChild;
  while (content) {
    if (content.name === "LuauFunctionDefinition_content") break;
    content = content.nextSibling;
  }
  const scanRoot: SyntaxNodeLike = content ?? fnDefNode;
  let child = scanRoot.firstChild;
  while (child) {
    if (child.name === "LuauFunctionDeclarationName") return child as NodeOf<N>;
    child = child.nextSibling;
  }
  return null;
}
