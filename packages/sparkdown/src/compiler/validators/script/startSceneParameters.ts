import { START_FLOW_NAME } from "../../types/ProgramAddress";
import { START_SCENE_PARAMETERS_CODE } from "../../types/DiagnosticCode";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { findWithin } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import { START_SCENE_PARAMETERS_MESSAGE } from "../../utils/startScene";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

const takesParameters = (scene: NodeView): boolean => {
  const parameters = findWithin(scene, "LuauFunctionParameters");
  return !!parameters && !!(findWithin(parameters, "LuauFunctionParameter") || findWithin(parameters, "LuauVariadicParameter"));
};

export const START_SCENE_PARAMETERS: ScriptRule = {
  name: "startSceneParameters",
  check(statements) {
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name !== "Scene") continue;
      const name = findWithin(node, "SceneDeclarationName");
      if (name?.text().trim() !== START_FLOW_NAME || !takesParameters(node)) continue;
      const read = scriptReader(statements);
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
