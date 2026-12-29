import { report } from "../../diagnostics/defineDiagnostics.ts";
import { cueVariant } from "../../syntax/dialogue";
import { NO_LINE_LABEL } from "../../syntax/styleConstants";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./cueVariants.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const CUE_VARIANTS: LocalSyntaxRule = {
  name: "cueVariants",
  nodes: ["DialogueCharacterPosition"],
  check(node) {
    const bracket = node.text();
    const open = bracket.indexOf("[");
    const close = bracket.lastIndexOf("]");
    const inside = bracket.slice(open + 1, close);
    const variant = cueVariant(inside);
    if (variant && variant !== NO_LINE_LABEL) return [];
    const word = inside.trim();
    const from = word ? node.from + open + 1 + inside.indexOf(word) : node.from + open;
    const to = word ? from + word.length : node.from + close + 1;
    return [validationDiagnostic(report(diagnostics[variant ? "variant-named-none" : "cue-variant"]), from, to)];
  },
};
