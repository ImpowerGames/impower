import { modeFromName } from "../../typecheck/LuauDocumentChecker";
import { frontMatterSetting, unknownModeMessage } from "../../typecheck/typecheckSettings";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import type { ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const UNKNOWN_TYPECHECK_MODE_CODE = "UnknownTypecheckMode";

export const FRONT_MATTER_TYPECHECK_MODE: ScriptRule = {
  name: "frontMatterTypecheckMode",
  check(statements) {
    for (const node of statements) {
      if (node.name !== "FrontMatter") continue;
      const setting = frontMatterSetting(node, scriptReader(statements));
      if (!setting) continue;
      if (modeFromName(setting.value) !== undefined) return [];
      return [
        {
          kind: "diagnostic",
          from: setting.from,
          to: setting.to,
          code: UNKNOWN_TYPECHECK_MODE_CODE,
          severity: DiagnosticSeverity.Warning,
          message: unknownModeMessage(setting.value),
        },
      ];
    }
    return [];
  },
};
