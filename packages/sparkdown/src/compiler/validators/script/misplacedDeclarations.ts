import { DECLARATION_PLACEMENT_CODE, TOP_LEVEL_STATEMENT_CODE } from "../../types/DiagnosticCode";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { misplacedDeclarations, type AssignmentFixData } from "../../utils/declarationPlacement";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import type { ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

const SUPERSEDES_TOP_LEVEL_STATEMENT: readonly string[] = [TOP_LEVEL_STATEMENT_CODE];

export const MISPLACED_DECLARATIONS: ScriptRule = {
  name: "misplacedDeclarations",
  check(statements) {
    return misplacedDeclarations(statements, scriptReader(statements)).map((misplaced) => ({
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
