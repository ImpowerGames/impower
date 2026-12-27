import type { SyntaxNode } from "@lezer/common";
import { flowBlockHolding } from "../../syntax/cstTraversal";
import { isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { UNCLOSED_BLOCK_CODE } from "../../types/diagnosticTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { MISSING_UNTIL, missingEndMessage, openChain, type OpenBlock } from "../../syntax/storyBlocks";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { holdsOpenKeywordLine } from "../syntax/keywordLineReading";

export const UNEXPECTED_END_CODE = "unexpected-end";

const isOutsideFlows = (statement: NodeView): boolean =>
  statement.inTree((syntax) => flowBlockHolding(syntax) === null);

const holdsMisreadLine = (statement: NodeView): boolean => statement.inTree((syntax, read) => holdsOpenKeywordLine(syntax as SyntaxNode, read));

export const OPEN_BLOCKS: ScriptRule = {
  name: "openBlocks",
  check(statements, script, { read }) {
    const outcomes: Outcome[] = [];
    const documentText = () => read(0, statements.at(-1)?.to ?? 0);
    const open: OpenBlock[] = [];
    const report = (node: { from: number; to: number }, code: string, message: string) => {
      const line = lineTextSpan(node.from, node.to, { read });
      if (line) outcomes.push({ kind: "diagnostic", from: line.from, to: line.to, code, severity: DiagnosticSeverity.Error, message: diagnosticMarkup(message) });
    };
    const reportOpen = () => {
      for (const { header, label, closer } of open.splice(0).reverse()) {
        if (luauReportsOpenBlockAt(header, script.uri, read, documentText)) continue;
        report(header, UNCLOSED_BLOCK_CODE, closer === "until" ? MISSING_UNTIL : missingEndMessage(label));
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
          if (!afterStrayCloser) report(node, UNEXPECTED_END_CODE, "Expected <eof>, got 'end'");
          afterStrayCloser = true;
        }
        reportOpen();
      } else {
        const chain = openChain(node);
        if (chain.length > 0 && (isOutsideFlows(node) || !holdsMisreadLine(node))) open.push(...chain);
      }
    }
    reportOpen();
    return outcomes;
  },
};
