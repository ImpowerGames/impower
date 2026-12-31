import { report } from "../../diagnostics/defineDiagnostics.ts";
import { pictureReferenceAround, pictureReferenceParts, unfinishedPictureColon } from "../../syntax/luauTreeHelpers";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const PICTURE_OPTION_MARKS: ReadonlySet<string> = new Set(["LuauUnfinishedPictureOption", "LuauSurplusPictureOption"]);

export const UNFINISHED_PICTURE_OPTION: LocalSyntaxRule = {
  name: "unfinishedPictureOption",
  nodes: [
    "LuauUnfinishedPictureOption",
    "LuauSurplusPictureOption",
    "LuauNextLineMethodAccessor",
    "LuauTypeAnnotationMissingType",
    "LuauSparkdownExplicitTypeAnnotationMissingType",
  ],
  check(node) {
    if (!PICTURE_OPTION_MARKS.has(node.name)) {
      const colon = node.inTree((tree, text) => {
        const found = unfinishedPictureColon(tree, text);
        return found && found.from - tree.from;
      });
      if (colon === null) return [];
      const from = node.from + colon;
      return [validationDiagnostic(report(diagnostics["unfinished-picture-option"], { mark: ":" }), from, from + 1)];
    }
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
