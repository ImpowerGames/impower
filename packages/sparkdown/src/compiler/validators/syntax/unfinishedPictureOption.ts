import type { SyntaxNode } from "@lezer/common";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { namesPicture } from "../../documents/stylePictureProp";
import { pictureReferenceAround, pictureReferenceParts, unfinishedPictureColon } from "../../syntax/luauTreeHelpers";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const PICTURE_OPTION_MARKS: ReadonlySet<string> = new Set(["LuauUnfinishedPictureOption", "LuauSurplusPictureOption", "LuauSparklePictureSurplus"]);

export const UNFINISHED_PICTURE_OPTION: LocalSyntaxRule = {
  name: "unfinishedPictureOption",
  nodes: [
    "LuauUnfinishedPictureOption",
    "LuauSurplusPictureOption",
    "LuauSparklePictureSurplus",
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
    if (!node.inTree((tree, read) => namesPicture(tree as SyntaxNode, read))) return [];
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
