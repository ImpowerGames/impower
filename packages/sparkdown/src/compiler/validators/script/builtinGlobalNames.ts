import { findOwnDeclarationName } from "../../lower/utils/findOwnDeclarationName";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { findWithin } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import { indexOfWord } from "../../utils/indexOfWord";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

const FUNCTIONS: ReadonlySet<string> = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionAttributes"]);

function flowName(node: NodeView): string | undefined {
  if (node.name === "Scene") return findWithin(node, "SceneDeclarationName")?.text().trim();
  if (!FUNCTIONS.has(node.name)) return undefined;
  const definition = node.name === "LuauFunctionAttributes" ? (findWithin(node, "LuauFunctionDefinition") ?? node) : node;
  return findOwnDeclarationName(definition)?.text().trim();
}

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script) {
    const outcomes: Outcome[] = [];
    const read = scriptReader(statements);
    for (const node of statements) {
      const name = flowName(node);
      if (!name || !script.builtinNames.has(name)) continue;
      const lineStart = read(0, node.from).lastIndexOf("\n") + 1;
      const rest = read(lineStart, statements.at(-1)!.to);
      const lineEnd = rest.indexOf("\n");
      const at = indexOfWord(lineEnd < 0 ? rest : rest.slice(0, lineEnd + 1), name);
      const from = at >= 0 ? lineStart + at : node.from;
      outcomes.push({
        kind: "diagnostic",
        from,
        to: at >= 0 ? from + name.length : node.to,
        code: BUILTIN_GLOBAL_NAME_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(`\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`),
      });
    }
    return outcomes;
  },
};
