import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { endKeywordOf, flowBlockHolding } from "../../syntax/cstTraversal";
import { isSyntaxTrivia as isTrivia, lineTextSpan, loopBodyBlock } from "../../syntax/luauTreeHelpers";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { asBlock, blockLabel, LOOPS, openChain, skippable, unclosedBlockReport, type OpenBlock } from "../../syntax/storyBlocks";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";

export const UNEXPECTED_END_CODE = "unexpected-end";
export const END_IN_STORY_TEXT_CODE = "end-in-story-text";

type ReadText = (from: number, to: number) => string;

const isOutsideFlows = (statement: NodeView): boolean =>
  statement.inTree((syntax) => flowBlockHolding(syntax) === null);

function textAfterEnd(statement: NodeView, endKeyword: { from: number; to: number }, read: ReadText): string | null {
  let next = statement.nextSibling;
  while (next && skippable(next) && next.name !== "Newline") next = next.nextSibling;
  if (!next || next.name === "Newline" || /[\r\n]/.test(read(endKeyword.from, next.from))) return null;
  if (!getDescendent("TextChunk", next)) return null;
  const rest = lineTextSpan(endKeyword.to, next.to, { read })?.text ?? "";
  return !rest || rest.startsWith("//") || rest.startsWith("--") ? null : rest;
}

export const OPEN_BLOCKS: ScriptRule = {
  name: "openBlocks",
  check(statements, script, { read }) {
    const outcomes: Outcome[] = [];
    const documentText = () => read(0, statements.at(-1)?.to ?? 0);
    const open: OpenBlock[] = [];
    const push = (
      node: { from: number; to: number },
      code: string,
      message: string,
      severity: DiagnosticSeverity = DiagnosticSeverity.Error,
    ) => {
      const line = lineTextSpan(node.from, node.to, { read });
      if (line) outcomes.push({ kind: "diagnostic", from: line.from, to: line.to, code, severity, message: diagnosticMarkup(message) });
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
        const holder = LOOPS[node.name] ? loopBodyBlock(node) : node;
        const block = holder ? asBlock(holder) : null;
        const endKeyword = block && holder ? endKeywordOf(holder) : null;
        const rest = endKeyword ? textAfterEnd(node, endKeyword, read) : null;
        if (block && endKeyword && rest !== null) {
          push(
            endKeyword,
            END_IN_STORY_TEXT_CODE,
            `The text after this \`end\`, \`${rest}\`, is read as a line of story text, not as code. If this \`end\` is a word in that line, the ${blockLabel(block.kind)} above it has no closing \`end\` keyword of its own.`,
            DiagnosticSeverity.Warning,
          );
        }
      }
    }
    reportOpen();
    return outcomes;
  },
};
