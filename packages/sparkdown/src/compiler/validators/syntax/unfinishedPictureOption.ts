import { report } from "../../diagnostics/defineDiagnostics.ts";
import { pictureReferenceAround, pictureReferenceParts } from "../../syntax/luauTreeHelpers";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const UNFINISHED_PICTURE_OPTION: LocalSyntaxRule = {
  name: "unfinishedPictureOption",
  nodes: ["LuauUnfinishedPictureOption", "LuauSurplusPictureOption", "LuauSparklePictureSurplus"],
  check(node) {
    const text = node.text();
    const mark = text.slice(0, 1);
    if (mark !== "." && mark !== ":") {
      return [validationDiagnostic(report(diagnostics["unread-picture-text"], { text }), node.from, node.to)];
    }
    const option = node.inTree((tree, read) => {
      const last = pictureReferenceParts(pictureReferenceAround(tree))?.options.at(-1);
      return last ? read(last.from, last.to) : "";
    });
    if (mark === "." && !option) {
      return [validationDiagnostic(report(diagnostics["dot-before-picture-options"]), node.from, node.to)];
    }
    const reported =
      mark === "." && option.includes(".")
        ? report(diagnostics["second-dot-in-picture-option"], { option })
        : report(diagnostics["unfinished-picture-option"], { mark });
    return [validationDiagnostic(reported, node.from, node.from + mark.length)];
  },
};
