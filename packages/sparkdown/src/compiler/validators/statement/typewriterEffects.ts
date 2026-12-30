import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "../../syntax/cstTraversal";
import { defineMemberContent, defineWrittenKindNode, propertyAssignment } from "../../syntax/defineSyntax";
import { stringLiteralValue } from "../../syntax/literals";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";

export const TYPEWRITER_EFFECT_CODE = "typewriter-effect";

const EFFECT_PROPERTIES = new Set(["tilde_effect", "colon_effect"]);

type RefusedEffect = { code: string; severity: DiagnosticSeverity; message: string };

export function refusedEffectName(property: string, name: string, read: Pick<ProjectReadView, "has">): RefusedEffect | undefined {
  if (!EFFECT_PROPERTIES.has(property) || read.has("texteffect", name)) return undefined;
  return {
    code: TYPEWRITER_EFFECT_CODE,
    severity: DiagnosticSeverity.Error,
    message: name ? `No \`texteffect\` is named \`${name}\`.` : `\`${property}\` must name a \`texteffect\`.`,
  };
}

function unquoteStringLiteral(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return stringLiteralValue(trimmed, false);
    }
  }
  return undefined;
}

function findValueNode(propNode: NodeView): NodeView | undefined {
  const opNode = propertyAssignment(propNode);
  if (!opNode) return undefined;
  const content = findChildByName(opNode, "LuauAssignmentOperation_content") ?? opNode;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    const text = child.text().trim();
    if (
      !text ||
      text === "=" ||
      child.name === "LuauAssignmentOperator" ||
      child.name === "Whitespace" ||
      child.name === "Newline" ||
      child.name.endsWith("Comment")
    ) {
      continue;
    }
    return child;
  }
  return undefined;
}

export const TYPEWRITER_EFFECTS: StatementValidator<NodeView> = {
  name: "typewriter-effects",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    if (defineWrittenKindNode(node)?.text().trim() !== "typewriter") return [];
    const content = defineMemberContent(node);
    if (!content) return [];
    const outcomes: Outcome[] = [];
    for (let child = content.firstChild; child; child = child.nextSibling) {
      if (child.name !== "LuauPropertyDefinition") continue;
      const assignment = getDescendent("LuauVariableAssignment", child);
      const nameNode = assignment ? getDescendent("LuauVariableName", assignment) : null;
      const propName = nameNode?.text().trim();
      if (!propName || !EFFECT_PROPERTIES.has(propName)) continue;
      const valueNode = findValueNode(child);
      if (!valueNode) continue;
      const effectName = unquoteStringLiteral(valueNode.text());
      if (effectName === undefined) continue;
      const refused = refusedEffectName(propName, effectName, read);
      if (refused) outcomes.push({ kind: "diagnostic", from: valueNode.from, to: valueNode.to, ...refused });
    }
    return outcomes;
  },
};
