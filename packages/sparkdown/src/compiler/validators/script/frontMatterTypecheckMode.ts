import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { modeFromName } from "../../typecheck/bridge/LuauDocumentChecker";
import { frontMatterSetting } from "../../typecheck/bridge/typecheckSettings";
import { TYPECHECK_MODE_NAMES } from "../../types/typecheckModes";
import type { ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./frontMatterTypecheckMode.diagnostics.ts";

export const unknownModeReport = (value: string): Reported =>
  report(diagnostics["unknown-typecheck-mode"], { mode: JSON.stringify(value), modes: TYPECHECK_MODE_NAMES.map((mode) => `"${mode}"`).join(", ") });

export const FRONT_MATTER_TYPECHECK_MODE: ScriptRule = {
  name: "frontMatterTypecheckMode",
  check(statements, _script, { read }) {
    for (const node of statements) {
      if (node.name !== "FrontMatter") continue;
      const setting = frontMatterSetting(node, read);
      if (!setting) continue;
      if (modeFromName(setting.value) !== undefined) return [];
      return [validationDiagnostic(unknownModeReport(setting.value), setting.from, setting.to)];
    }
    return [];
  },
};
