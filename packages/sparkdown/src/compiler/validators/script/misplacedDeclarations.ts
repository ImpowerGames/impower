import { misplacedDeclarations, type AssignmentFixData } from "../../syntax/declarationPlacement";
import statementDiagnostics from "../../syntax/declarations.diagnostics.ts";
import type { ScriptRule } from "../contracts";

const SUPERSEDES_TOP_LEVEL_STATEMENT: readonly string[] = [statementDiagnostics["top-level-statement"].code];

export const MISPLACED_DECLARATIONS: ScriptRule = {
  name: "misplacedDeclarations",
  check(statements, _script, { read }) {
    return misplacedDeclarations(statements, read).map((misplaced) => ({
      kind: "diagnostic",
      from: misplaced.from,
      to: misplaced.to,
      report: misplaced.report,
      ...(misplaced.statement !== undefined ? { supersedes: SUPERSEDES_TOP_LEVEL_STATEMENT } : {}),
      ...(misplaced.assignment !== undefined ? { data: { assignment: misplaced.assignment } satisfies AssignmentFixData } : {}),
    }));
  },
};
