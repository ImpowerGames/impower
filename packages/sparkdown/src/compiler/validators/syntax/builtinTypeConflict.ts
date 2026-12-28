import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { declaredVariableDefinition, parameterOwnerName } from "../../syntax/declarations";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";
import diagnostics from "./builtinTypeConflict.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

type Conflict = keyof typeof diagnostics;

const conflict = (node: NodeView, code: Conflict, name: string): Outcome[] => [
  validationDiagnostic(report(diagnostics[code], { name }), node.from, node.to),
];

function declaredVariable(node: NodeView): Conflict | undefined {
  const definition = declaredVariableDefinition(node);
  if (!definition) return undefined;
  return getDescendent("LuauScopeModifier", definition)?.text().trim() === "const" ? "constant-named-as-builtin-type" : "variable-named-as-builtin-type";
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
      return script.builtinTypes.has(name) ? conflict(node, "parameter-named-as-builtin-type", name) : [];
    }
    const name = node.text();
    if (!script.builtinTypes.has(name)) return [];
    const code = declaredVariable(node);
    return code ? conflict(node, code, name) : [];
  },
};
