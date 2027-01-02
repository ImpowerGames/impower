import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { ALTERNATOR_CANDIDATES, alternatorArms, armsContentOf } from "./alternators";
import { findChildByName, findFrom } from "./cstTraversal";
import { isTrivia } from "./luauTreeHelpers";
import { isMarkedStatement } from "./storyBlocks";

const CODE = /(?:Reassignment|VariableDefinition|Definition|Attributes|IfBlock|Loop|DoBlock|RepeatLoop|UntilCondition|ReturnStatement|BreakStatement|ContinueStatement|BlockStatement|DivertTargetLiteral|EmptyDivert|AlternatorBlock|Separator|TypeDeclaration)$/;
const CALL = /FunctionCall$/;
const STATEMENT_HOLDER = /(?:IfBlock|ElseifBlock|ElseBlock|DoBlock|Loop)$/;

function endsInCall(path: SyntaxNodeLike): boolean {
  const content = findChildByName(path, `${path.name}_content`);
  let last = content?.lastChild ?? null;
  while (last && isTrivia(last)) last = last.prevSibling;
  return !!last && findFrom(last, ({ name, to }) => CALL.test(name) && to === last.to) !== null;
}

const isCode = (node: SyntaxNodeLike): boolean => isTrivia(node) || CODE.test(node.name) || (node.name.endsWith("AccessPath") && endsInCall(node));

function textArmOf(alternator: SyntaxNodeLike): SyntaxNodeLike | null {
  if (!alternatorArms(alternator)) return null;
  const arms = armsContentOf(alternator as SyntaxNode);
  for (let part = arms?.firstChild ?? null; part; part = part.nextSibling) {
    const nested = textArmAt(part);
    if (nested) return nested;
    if (!isCode(part)) return alternator;
  }
  return null;
}

function textArmIn(holder: SyntaxNodeLike): SyntaxNodeLike | null {
  const content = findChildByName(holder, `${holder.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    const found = textArmAt(child);
    if (found) return found;
  }
  return null;
}

function textArmAt(statement: SyntaxNodeLike): SyntaxNodeLike | null {
  if (ALTERNATOR_CANDIDATES.has(statement.name)) return textArmOf(statement);
  return STATEMENT_HOLDER.test(statement.name) ? textArmIn(statement) : null;
}

export const alternatorWithTextArm = (statement: SyntaxNodeLike): SyntaxNodeLike | null => (isMarkedStatement(statement) ? null : textArmIn(statement));
