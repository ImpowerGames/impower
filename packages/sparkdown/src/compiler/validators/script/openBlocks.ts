import { flowBlockHolding } from "../../syntax/cstTraversal";
import { isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { openChain, unclosedBlockReport, type OpenBlock } from "../../syntax/storyBlocks";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";

export const UNEXPECTED_END_CODE = "unexpected-end";

const isOutsideFlows = (statement: NodeView): boolean =>
  statement.inTree((syntax) => flowBlockHolding(syntax) === null);

export const OPEN_BLOCKS: ScriptRule = {
  name: "openBlocks",
  check(statements, script, { read }) {
    const outcomes: Outcome[] = [];
    const documentText = () => read(0, statements.at(-1)?.to ?? 0);
    const open: OpenBlock[] = [];
    const push = (node: { from: number; to: number }, code: string, message: string) => {
      const line = lineTextSpan(node.from, node.to, { read });
      if (line) outcomes.push({ kind: "diagnostic", from: line.from, to: line.to, code, severity: DiagnosticSeverity.Error, message: diagnosticMarkup(message) });
    };
    const reportOpen = () => {
      for (const block of open.splice(0).reverse()) {
        const { header } = block;
        if (luauReportsOpenBlockAt(header, script.uri, read, documentText)) continue;
        const line = lineTextSpan(header.from, header.to, { read });
        if (line) outcomes.push(validationDiagnostic(unclosedBlockReport(block), line.from, line.to));
      }
    };
    let afterStrayCloser = false;
    for (const node of statements) {
      if (node.name === "LuauStrayUntilStatement" && open.length === 0 && isOutsideFlows(node)) afterStrayCloser = true;
      else if (node.name !== "LuauEndKeyword" && !isTrivia(node)) afterStrayCloser = false;
      if (node.name === "Scene" || node.name === "Branch") {
        reportOpen();
      } else if (node.name === "LuauEndKeyword") {
        if (open.length === 0 && isOutsideFlows(node)) {
          if (!afterStrayCloser) push(node, UNEXPECTED_END_CODE, "Expected <eof>, got 'end'");
          afterStrayCloser = true;
        }
        reportOpen();
      } else {
        open.push(...openChain(node));
      }
    }
    reportOpen();
    return outcomes;
  },
};
