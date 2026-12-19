import { storyDeclarationErrors } from "../../typecheck/bridge/storeReading";
import { DUPLICATE_NAME_CODE, LOWERING_CODE, SYNTAX_ERROR_CODE, UNCLOSED_BLOCK_CODE, VALIDATION_CODE } from "../../types/diagnosticTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { VARIABLE_DEFINITION_NAMES } from "../../syntax/declarations";
import type { LocalSyntaxRule } from "../contracts";

const REPORTS_THE_SAME: readonly string[] = [
  DUPLICATE_NAME_CODE,
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  UNCLOSED_BLOCK_CODE,
  VALIDATION_CODE,
];

export const STORE_SYNTAX: LocalSyntaxRule = {
  name: "storeSyntax",
  nodes: [...VARIABLE_DEFINITION_NAMES],
  check(_node, _script, place) {
    const node = place.node();
    let statement = node;
    while (statement.parent) statement = statement.parent;
    const at = ({ from, to }: { from: number; to: number }) => ({ from: from - statement.from, to: to - statement.from });
    const { read, errors } = storyDeclarationErrors(node, place.documentText(), place.luauCache);
    return errors.map((error) => ({
      kind: "diagnostic",
      ...at(error),
      code: SYNTAX_ERROR_CODE,
      severity: DiagnosticSeverity.Error,
      message: error.message,
      suppressedBy: error.ofString ? [] : REPORTS_THE_SAME,
      suppressedAt: { within: at(read), spans: error.about.map(at), sameWords: error.sameFault.map(at) },
    }));
  },
};
