import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { loopBodyBlock } from "../../lower/utils/loopDoBlock";
import { isTrivia, lineTextSpan } from "../../lower/utils/validateDefineStructure";
import { UNCLOSED_BLOCK_CODE } from "../../types/DiagnosticCode";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import {
  asBlock,
  endKeywordOf,
  LOOPS,
  luauReportsOpenBlockAt,
  MISSING_UNTIL,
  missingEndMessage,
  openChain,
  skippable,
  type OpenBlock,
} from "../../utils/openBlocks";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const UNEXPECTED_END_CODE = "unexpected-end";
export const END_IN_STORY_TEXT_CODE = "end-in-story-text";

type ReadText = (from: number, to: number) => string;

type OpenFlow = { kind: "scene" | "branch"; lastClosed?: OpenBlock };
type OpenEntry = { kind: "block"; block: OpenBlock } | OpenFlow;

function textAfterEnd(statement: NodeView, endKeyword: { from: number; to: number }, read: ReadText): string | null {
  let next = statement.nextSibling;
  while (next && skippable(next) && next.name !== "Newline") next = next.nextSibling;
  if (!next || next.name === "Newline" || /[\r\n]/.test(read(endKeyword.from, next.from))) return null;
  const text = getDescendent("TextChunk", next);
  if (!text || text.from >= next.to) return null;
  const rest = lineTextSpan(endKeyword.to, next.to, { read })?.text ?? "";
  return !rest || rest.startsWith("//") || rest.startsWith("--") ? null : rest;
}

export const OPEN_BLOCKS: ScriptRule = {
  name: "openBlocks",
  check(statements, script) {
    const outcomes: Outcome[] = [];
    const read = scriptReader(statements);
    const documentText = () => read(0, statements.at(-1)?.to ?? 0);
    const open: OpenEntry[] = [];
    const report = (
      node: { from: number; to: number },
      code: string,
      message: string,
      severity: DiagnosticSeverity = DiagnosticSeverity.Error,
    ) => {
      const line = lineTextSpan(node.from, node.to, { read });
      if (line) outcomes.push({ kind: "diagnostic", from: line.from, to: line.to, code, severity, message: diagnosticMarkup(message) });
    };
    const reportEntry = (entry: OpenEntry) => {
      if (entry.kind === "block") {
        const { header, label, closer } = entry.block;
        if (luauReportsOpenBlockAt(header, script.uri, read, documentText)) return;
        report(header, UNCLOSED_BLOCK_CODE, closer === "until" ? MISSING_UNTIL : missingEndMessage(label));
      } else if (entry.lastClosed) {
        const { header, label } = entry.lastClosed;
        report(
          header,
          UNCLOSED_BLOCK_CODE,
          `This ${label} or the ${entry.kind} around it is missing its closing \`end\` keyword. The \`end\` after this ${label} closes it, which leaves the ${entry.kind} without one.`,
        );
      }
    };
    const closeAbove = (keep: (entry: OpenEntry) => boolean) => {
      while (open.length > 0 && !keep(open.at(-1)!)) reportEntry(open.pop()!);
    };
    let afterStrayCloser = false;
    for (const node of statements) {
      if (node.name === "LuauStrayUntilStatement" && open.length === 0) afterStrayCloser = true;
      else if (node.name !== "LuauEndKeyword" && !isTrivia(node)) afterStrayCloser = false;
      if (node.name === "Scene") {
        closeAbove(() => false);
        open.push({ kind: "scene" });
      } else if (node.name === "Branch") {
        closeAbove((entry) => entry.kind === "scene");
        open.push({ kind: "branch" });
      } else if (node.name === "LuauEndKeyword") {
        if (open.length === 0) {
          if (!afterStrayCloser) report(node, UNEXPECTED_END_CODE, "Expected <eof>, got 'end'");
          afterStrayCloser = true;
        }
        closeAbove((entry) => entry.kind !== "block" || entry.block.closer !== "until");
        const closed = open.pop();
        const took = closed?.kind === "block" ? closed.block : closed?.lastClosed;
        const around = took && open.findLast((entry): entry is OpenFlow => entry.kind !== "block");
        if (around) around.lastClosed = took;
      } else {
        for (const block of openChain(node)) open.push({ kind: "block", block });
        const holder = LOOPS[node.name] ? loopBodyBlock(node) : node;
        const block = holder ? asBlock(holder) : null;
        const endKeyword = block && holder ? endKeywordOf(holder) : null;
        const rest = endKeyword ? textAfterEnd(node, endKeyword, read) : null;
        if (block && endKeyword && rest !== null) {
          report(
            endKeyword,
            END_IN_STORY_TEXT_CODE,
            `The text after this \`end\`, \`${rest}\`, is read as a line of story text, not as code. If this \`end\` is a word in that line, the ${block.label} above it has no closing \`end\` keyword of its own.`,
            DiagnosticSeverity.Warning,
          );
        }
      }
    }
    closeAbove(() => false);
    return outcomes;
  },
};
