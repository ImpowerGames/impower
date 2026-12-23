import { type AmendRejection, amendRejection, type ReplacedKind } from "../../syntax/amendHeaders";
import { DECLARATION_PLACEMENT_CODE, DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const AMEND_HEADER_CODE = "amend-header";

export const AMENDMENT_NODES: readonly string[] = ["LuauDefine", "LuauView", "LuauScreen", "LuauComponent"];

export const amendWarning = (at: { from: number; to: number }, code: string, message: string, data?: unknown): Outcome => ({
  kind: "diagnostic",
  from: at.from,
  to: at.to,
  code,
  severity: DiagnosticSeverity.Warning,
  message,
  suppressedBy: [DECLARATION_PLACEMENT_CODE],
  ...(data ? { data } : {}),
});

export const amendHeaderProblem = (node: NodeView): AmendRejection | ReplacedKind | undefined =>
  node.inTree((declaration, text) => {
    const found = amendRejection(declaration, text);
    const by = node.from - declaration.from;
    return found && { ...found, from: found.from + by, to: found.to + by };
  });

export const AMEND_HEADER_FORM: LocalSyntaxRule = {
  name: "amendHeaderForm",
  nodes: AMENDMENT_NODES,
  check(node) {
    const problem = amendHeaderProblem(node);
    return problem && "message" in problem ? [amendWarning(problem, AMEND_HEADER_CODE, problem.message)] : [];
  },
};
