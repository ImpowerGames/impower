import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { holdsLineUnderLabel } from "../../syntax/optionLabel";
import { readKeywordLineAt } from "../../typecheck/bridge/keywordLineReading";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./namedOptionText.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

type Read = (from: number, to: number) => string;

const LINE_BELOW = /^(\s*)(\S[^\r\n]*)/;
const LONGEST_READ = 400;

function lineBelow(from: number, read: Read): { from: number; to: number } | null {
  const found = LINE_BELOW.exec(read(from, from + LONGEST_READ));
  if (!found) return null;
  const start = from + found[1]!.length;
  return { from: start, to: start + found[2]!.length };
}

export const NAMED_OPTION_TEXT: LocalSyntaxRule = {
  name: "namedOptionText",
  nodes: ["ChoiceLabelLine"],
  check(node, _script, { noteRead }) {
    return node.inTree((labelLine, read) => {
      const name = getDescendent("LabelDeclarationName", labelLine);
      if (!name || holdsLineUnderLabel(labelLine)) return [];
      const below = lineBelow(labelLine.to, read);
      if (below) {
        noteRead(labelLine.from, below.to);
        if (readKeywordLineAt(below.from, labelLine, read, noteRead)) return [];
      }
      const start = labelLine.from - node.from;
      return [validationDiagnostic(report(diagnostics["named-option-without-text"], { name: read(name.from, name.to) }), node.from, name.to - start)];
    });
  },
};
