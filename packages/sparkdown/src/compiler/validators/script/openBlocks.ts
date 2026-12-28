import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { endKeywordOf, flowBlockHolding } from "../../syntax/cstTraversal";
import { isSyntaxTrivia as isTrivia, lineTextSpan, loopBodyBlock } from "../../syntax/luauTreeHelpers";
import { report, reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { asBlock, LOOPS, openChain, skippable, unclosedBlockReport, type OpenBlock } from "../../syntax/storyBlocks";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./openBlocks.diagnostics.ts";

const ENDS_IN_STORY_TEXT = {
  block: diagnostics["end-in-story-text"],
  loop: diagnostics["end-in-story-text-after-loop"],
  function: diagnostics["end-in-story-text-after-function"],
} as const;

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
          if (!afterStrayCloser) push(node, reportUpstream("unexpected-end", "error", "Expected <eof>, got 'end'"));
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
          push(endKeyword, report(ENDS_IN_STORY_TEXT[block.kind.form], { line_rest: rest, keyword: block.kind.keyword }));
        }
      }
    }
    reportOpen();
    return outcomes;
  },
};
