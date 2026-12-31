import { report } from "../../diagnostics/defineDiagnostics.ts";
import { pictureReferenceAround, pictureReferenceParts } from "../../syntax/luauTreeHelpers";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const UNFINISHED_PICTURE_OPTION: LocalSyntaxRule = {
  name: "unfinishedPictureOption",
  nodes: ["LuauUnfinishedPictureOption", "LuauSurplusPictureOption"],
  check(node) {
    const mark = node.text().slice(0, 1);
    const option = node.inTree((tree, text) => {
      const last = pictureReferenceParts(pictureReferenceAround(tree))?.options.at(-1);
      return last ? text(last.from, last.to) : "";
    });
    const reported =
      mark === "." && option.includes(".")
        ? report(diagnostics["second-dot-in-picture-option"], { option })
        : report(diagnostics["unfinished-picture-option"], { mark });
    return [validationDiagnostic(reported, node.from, node.from + mark.length)];
  },
};
