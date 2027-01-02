import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { ALTERNATOR_CANDIDATES, alternatorArms, armsContentOf } from "./alternators";
import { findChildByName, findFrom } from "./cstTraversal";
import { isTrivia } from "./luauTreeHelpers";
import { isMarkedStatement } from "./storyBlocks";

const CODE = /(?:Reassignment|VariableDefinition|Definition|Attributes|IfBlock|Loop|DoBlock|RepeatLoop|UntilCondition|ReturnStatement|BreakStatement|ContinueStatement|BlockStatement|DivertTargetLiteral|EmptyDivert|AlternatorBlock|Separator|TypeDeclaration)$/;
const CALL = /FunctionCall$/;

function endsInCall(path: SyntaxNodeLike): boolean {
  const content = findChildByName(path, `${path.name}_content`);
  let last = content?.lastChild ?? null;
  while (last && isTrivia(last)) last = last.prevSibling;
  return !!last && findFrom(last, ({ name, to }) => CALL.test(name) && to === last.to) !== null;
}

const isCode = (node: SyntaxNodeLike): boolean => isTrivia(node) || CODE.test(node.name) || (node.name.endsWith("AccessPath") && endsInCall(node));

export function alternatorWithTextArm(statement: SyntaxNodeLike): SyntaxNodeLike | null {
  if (isMarkedStatement(statement)) return null;
  const content = findChildByName(statement, `${statement.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!ALTERNATOR_CANDIDATES.has(child.name) || !alternatorArms(child)) continue;
    const arms = armsContentOf(child as SyntaxNode);
    for (let part = arms?.firstChild ?? null; part; part = part.nextSibling) if (!isCode(part)) return child;
  }
  return null;
}
