import { report } from "../../diagnostics/defineDiagnostics.ts";
import { cueVariant } from "../../syntax/dialogue";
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
    if (cueVariant(inside)) return [];
    const word = inside.trim();
    const from = word ? node.from + open + 1 + inside.indexOf(word) : node.from + open;
    const to = word ? from + word.length : node.from + close + 1;
    return [validationDiagnostic(report(diagnostics["cue-variant"]), from, to)];
  },
};
