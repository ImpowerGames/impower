import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import { defineHeader, defineWrittenKindNode } from "../../syntax/defineSyntax";
import { NO_LINE_LABEL } from "../../syntax/styleConstants";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./characterNamedNone.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const CHARACTER_NAMED_NONE: LocalSyntaxRule = {
  name: "characterNamedNone",
  nodes: ["LuauDefine"],
  check(node) {
    const header = defineHeader(node);
    const name = header && getDescendent("LuauDefineName", header);
    if (name?.text() !== NO_LINE_LABEL) return [];
    if (defineWrittenKindNode(node)?.text() !== "character" || amendKeywordNode(node)) return [];
    return [validationDiagnostic(report(diagnostics["character-named-none"]), name.from, name.to)];
  },
};
