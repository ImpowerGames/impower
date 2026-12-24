import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { cueVariant } from "../../syntax/dialogue";
import type { LocalSyntaxRule } from "../contracts";

export const CUE_VARIANT_CODE = "cue-variant";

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
    return [
      {
        kind: "diagnostic",
        from,
        to,
        code: CUE_VARIANT_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: "A variant uses letters, digits and `_`." },
      },
    ];
  },
};
