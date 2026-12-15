import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { findWithin } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import type { Outcome, ScriptRule } from "../contracts";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script) {
    const outcomes: Outcome[] = [];
    for (const statement of statements) {
      if (statement.name !== "Scene") continue;
      const node = findWithin(statement, "SceneDeclarationName");
      const name = node?.text().trim();
      if (!node || !name || !script.builtinNames.has(name)) continue;
      outcomes.push({
        kind: "diagnostic",
        from: node.from,
        to: node.from + name.length,
        code: BUILTIN_GLOBAL_NAME_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(`\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`),
      });
    }
    return outcomes;
  },
};
