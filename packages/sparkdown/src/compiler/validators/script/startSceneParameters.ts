import { START_FLOW_NAME } from "../../types/programAddress";
import { findWithin } from "../../syntax/declarations";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./startSceneParameters.diagnostics.ts";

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
      outcomes.push(validationDiagnostic(report(diagnostics["start-scene-parameters"]), from, from + line.trim().length));
    }
    return outcomes;
  },
};
