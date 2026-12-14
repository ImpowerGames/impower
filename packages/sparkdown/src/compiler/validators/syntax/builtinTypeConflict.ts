import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { ancestorMatching } from "../../utils/ancestorMatching";
import { isValueListName, VARIABLE_DEFINITION_NAMES } from "../../utils/variableDefinitionNames";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const BUILTIN_CONFLICT_CODE = "builtin-conflict";

const VARIABLE_DECL_SITE: ReadonlySet<string> = nodeNameSet(["LuauVariableAssignment_begin", "LuauDefineBlockAssignment_begin"]);

const PROPERTY_DEFINITION: ReadonlySet<string> = nodeNameSet(["LuauPropertyDefinition"]);

const PARAMETER_OWNER: ReadonlySet<string> = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionTypeDeclaration"]);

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

const ancestor = (node: NodeView, names: ReadonlySet<string>, max?: number): NodeView | null =>
  ancestorMatching(node, names as Set<string>, max);

function declaredVariable(node: NodeView): string | undefined {
  if (!ancestor(node, VARIABLE_DECL_SITE, 6) || ancestor(node, PROPERTY_DEFINITION)) return undefined;
  const definition = ancestor(node, VARIABLE_DEFINITION_NAMES);
  if (!definition || isValueListName(node)) return undefined;
  const scope = getDescendent("LuauScopeModifier", definition);
  return scope?.text().trim() === "const" ? "const" : "var";
}

function parameterName(node: NodeView): string {
  const definition = ancestor(node, PARAMETER_OWNER);
  let functionName: NodeView | undefined;
  if (definition?.name === "LuauFunctionTypeDeclaration") {
    functionName = getDescendent("LuauTypeFunctionName", definition);
  } else if (definition?.name === "LuauFunctionDefinition") {
    const declared = getDescendent("LuauFunctionDeclarationName", definition);
    functionName = declared ? getDescendent("LuauFunctionName", declared) : undefined;
  }
  const owner = functionName?.text().trim() ?? "";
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
