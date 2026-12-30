import { report } from "../../diagnostics/defineDiagnostics.ts";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const UNFINISHED_PICTURE_OPTION: LocalSyntaxRule = {
  name: "unfinishedPictureOption",
  nodes: ["LuauUnfinishedPictureOption"],
  check(node) {
    return [validationDiagnostic(report(diagnostics["unfinished-picture-option"], { mark: node.text() }), node.from, node.to)];
  },
};
