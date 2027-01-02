import { flowBlockHolding } from "../../syntax/cstTraversal";
import { isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { openChain, unclosedBlockReport, type OpenBlock } from "../../syntax/storyBlocks";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import { UNEXPECTED_END_CODE } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";

const isOutsideFlows = (statement: NodeView): boolean =>
  statement.inTree((syntax) => flowBlockHolding(syntax) === null);

export const OPEN_BLOCKS: ScriptRule = {
  name: "openBlocks",
  check(statements, script, { read }) {
    const outcomes: Outcome[] = [];
    const documentText = () => read(0, statements.at(-1)?.to ?? 0);
    const open: OpenBlock[] = [];
    const push = (node: { from: number; to: number }, reported: Reported) => {
      const line = lineTextSpan(node.from, node.to, { read });
      if (line) outcomes.push(validationDiagnostic(reported, line.from, line.to));
    };
    const reportOpen = () => {
      for (const block of open.splice(0).reverse()) {
        const { header } = block;
        if (luauReportsOpenBlockAt(header, script.uri, read, documentText)) continue;
        push(header, unclosedBlockReport(block));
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
          if (!afterStrayCloser) push(node, reportUpstream(UNEXPECTED_END_CODE, "error", "Expected <eof>, got 'end'"));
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
