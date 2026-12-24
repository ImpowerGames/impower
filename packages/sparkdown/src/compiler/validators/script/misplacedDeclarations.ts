import { DECLARATION_PLACEMENT_CODE, TOP_LEVEL_STATEMENT_CODE } from "../../types/diagnosticTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { misplacedDeclarations, type AssignmentFixData } from "../../syntax/declarationPlacement";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import type { ScriptRule } from "../contracts";

const SUPERSEDES_TOP_LEVEL_STATEMENT: readonly string[] = [TOP_LEVEL_STATEMENT_CODE];

export const MISPLACED_DECLARATIONS: ScriptRule = {
  name: "misplacedDeclarations",
  check(statements, _script, { read }) {
    return misplacedDeclarations(statements, read).map((misplaced) => ({
      kind: "diagnostic",
      from: misplaced.from,
      to: misplaced.to,
      code: DECLARATION_PLACEMENT_CODE,
      severity: DiagnosticSeverity.Error,
      message: diagnosticMarkup(misplaced.message),
      ...(misplaced.statement !== undefined ? { supersedes: SUPERSEDES_TOP_LEVEL_STATEMENT } : {}),
      ...(misplaced.assignment !== undefined ? { data: { assignment: misplaced.assignment } satisfies AssignmentFixData } : {}),
    }));
  },
};
