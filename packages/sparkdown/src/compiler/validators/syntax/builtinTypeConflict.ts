import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { declaredVariableDefinition, parameterOwnerName } from "../../utils/declarationParts";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const BUILTIN_CONFLICT_CODE = "builtin-conflict";

const conflict = (node: NodeView, declaration: string, name: string): Outcome[] => [
  {
    kind: "diagnostic",
    from: node.from,
    to: node.to,
    code: BUILTIN_CONFLICT_CODE,
    severity: DiagnosticSeverity.Error,
    message: {
      kind: "markdown",
      value: `Cannot declare ${declaration} named \`${name}\`:\nConflicts with builtin type \`${name}\``,
    },
  },
];

function declaredVariable(node: NodeView): string | undefined {
  const definition = declaredVariableDefinition(node);
  if (!definition) return undefined;
  return getDescendent("LuauScopeModifier", definition)?.text().trim() === "const" ? "const" : "var";
}

function parameterName(node: NodeView): string {
  const owner = parameterOwnerName(node)?.text().trim() ?? "";
  const name = node.text().trim();
  return owner ? `${owner}.${name}` : name;
}

export const BUILTIN_TYPE_CONFLICT: LocalSyntaxRule = {
  name: "builtinTypeConflict",
  nodes: ["LuauVariableName", "LuauFunctionParameter"],
  check(node, script) {
    if (node.name === "LuauFunctionParameter") {
      const name = parameterName(node);
      return script.builtinTypes.has(name) ? conflict(node, "param", name) : [];
    }
    const name = node.text();
    if (!script.builtinTypes.has(name)) return [];
    const declaration = declaredVariable(node);
    return declaration ? conflict(node, declaration, name) : [];
  },
};
