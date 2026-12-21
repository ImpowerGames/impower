import { START_FLOW_NAME } from "../../types/programAddress";
import { START_SCENE_PARAMETERS_CODE } from "../../types/diagnosticTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { findWithin } from "../../syntax/declarations";
import { diagnosticMarkup, START_SCENE_PARAMETERS_MESSAGE } from "../../diagnostics/compilerDiagnostics";
import type { NodeView, Outcome, ScriptRule } from "../contracts";

const takesParameters = (scene: NodeView): boolean => {
  const parameters = findWithin(scene, "LuauFunctionParameters");
  return !!parameters && !!(findWithin(parameters, "LuauFunctionParameter") || findWithin(parameters, "LuauVariadicParameter"));
};

export const START_SCENE_PARAMETERS: ScriptRule = {
  name: "startSceneParameters",
  check(statements, _script, { read }) {
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name !== "Scene") continue;
      const name = findWithin(node, "SceneDeclarationName");
      if (name?.text().trim() !== START_FLOW_NAME || !takesParameters(node)) continue;
      const rest = read(node.from, statements.at(-1)!.to);
      const lineEnd = rest.indexOf("\n");
      const line = lineEnd < 0 ? rest : rest.slice(0, lineEnd);
      const from = node.from + line.length - line.trimStart().length;
      outcomes.push({
        kind: "diagnostic",
        from,
        to: from + line.trim().length,
        code: START_SCENE_PARAMETERS_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(START_SCENE_PARAMETERS_MESSAGE),
      });
    }
    return outcomes;
  },
};
