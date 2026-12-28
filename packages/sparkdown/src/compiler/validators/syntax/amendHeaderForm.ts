import { type AmendRejection, amendRejection, type RefusedKind } from "../../syntax/amendHeaders";
import { DECLARATION_PLACEMENT_CODES } from "../../syntax/declarationPlacement";
import { DiagnosticSeverity, type PlainText, type Reported } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const AMENDMENT_NODES: readonly string[] = ["LuauDefine", "LuauLayout", "LuauComponent"];

export const amendWarning = (at: { from: number; to: number }, worded: Reported | { code: string; message: PlainText }, data?: unknown): Outcome => ({
  kind: "diagnostic",
  from: at.from,
  to: at.to,
  ...("severity" in worded ? { report: worded } : { ...worded, severity: DiagnosticSeverity.Warning }),
  suppressedBy: DECLARATION_PLACEMENT_CODES,
  ...(data ? { data } : {}),
});

export const amendHeaderProblem = (node: NodeView): AmendRejection | RefusedKind | undefined =>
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
    return problem && "report" in problem ? [amendWarning(problem, problem.report)] : [];
  },
};
