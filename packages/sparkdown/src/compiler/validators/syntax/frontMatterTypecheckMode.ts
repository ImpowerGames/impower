import { modeFromName } from "../../typecheck/LuauDocumentChecker";
import { frontMatterSetting, unknownModeMessage } from "../../typecheck/typecheckSettings";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import type { LocalSyntaxRule } from "../contracts";
import { viewReader } from "../viewReader";

export const UNKNOWN_TYPECHECK_MODE_CODE = "UnknownTypecheckMode";

export const FRONT_MATTER_TYPECHECK_MODE: LocalSyntaxRule = {
  name: "frontMatterTypecheckMode",
  nodes: ["FrontMatter"],
  check(node) {
    const setting = frontMatterSetting(node, viewReader(node));
    if (!setting || modeFromName(setting.value) !== undefined) return [];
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
  },
};
