import { findOwnDeclarationName } from "../../lower/utils/findOwnDeclarationName";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { childEndingWith, EXPLICIT, findWithin, scopeOf, statementsOf } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

const FUNCTIONS: ReadonlySet<string> = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionAttributes"]);

const marked = (statement: NodeView): readonly NodeView[] => {
  if (!EXPLICIT.has(statement.name)) return [statement];
  const content = childEndingWith(statement, "_content");
  return content ? statementsOf(content) : [];
};

function flowNameNode(node: NodeView, read: (from: number, to: number) => string): NodeView | null {
  if (node.name === "Scene") return findWithin(node, "SceneDeclarationName") ?? null;
  if (!FUNCTIONS.has(node.name) || scopeOf(node, read) === "local") return null;
  const definition = node.name === "LuauFunctionAttributes" ? (findWithin(node, "LuauFunctionDefinition") ?? node) : node;
  return findOwnDeclarationName(definition);
}

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script) {
    const outcomes: Outcome[] = [];
    const read = scriptReader(statements);
    for (const statement of statements.flatMap(marked)) {
      const nameNode = flowNameNode(statement, read);
      const text = nameNode?.text() ?? "";
      const name = text.trim();
      if (!nameNode || !name || !script.builtinNames.has(name)) continue;
      const from = nameNode.from + text.indexOf(name);
      outcomes.push({
        kind: "diagnostic",
        from,
        to: from + name.length,
        code: BUILTIN_GLOBAL_NAME_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(`\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`),
      });
    }
    return outcomes;
  },
};
