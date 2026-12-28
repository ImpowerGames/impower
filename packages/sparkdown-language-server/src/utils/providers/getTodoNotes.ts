import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { DiagnosticSeverity, type Diagnostic } from "vscode-languageserver";

const LINE_COMMENT_NAMES = new Set(["SparkdownLineComment", "SparkdownInlineComment"]);

const BLOCK_COMMENT_NAME = "SparkdownBlockComment";

const BLOCK_COMMENT_CONTENT_NAME = "SparkdownBlockCommentContent";

const TODO_REGEX = /^\s*todo(?![\p{L}\p{N}_])\s*:?\s*/iu;

export const TODO_NOTE_SOURCE = "todo";

export const TODO_NOTE_TITLE = "To do";

export const getTodoNotes = (
  document: SparkdownDocument,
  tree: Tree | undefined,
): Diagnostic[] => {
  const notes: Diagnostic[] = [];
  const note = (from: number, bodyFrom: number, bodyTo: number, to: number) => {
    const text = document.read(bodyFrom, bodyTo);
    const match = TODO_REGEX.exec(text);
    if (!match) return;
    const rest = text.slice(match[0].length).trimEnd();
    notes.push({
      range: {
        start: document.positionAt(from),
        end: document.positionAt(to),
      },
      severity: DiagnosticSeverity.Information,
      source: TODO_NOTE_SOURCE,
      message: rest ? `${TODO_NOTE_TITLE}: ${rest}` : TODO_NOTE_TITLE,
      data: { expect: document.read(from, to) },
    });
  };
  const blockCommentNotes = (comment: SyntaxNode) => {
    const content = comment.getChild(`${BLOCK_COMMENT_NAME}_content`);
    for (let line = content?.firstChild; line; line = line.nextSibling) {
      if (line.name !== BLOCK_COMMENT_CONTENT_NAME) continue;
      const text = document.read(line.from, line.to);
      note(
        line.from + (text.length - text.trimStart().length),
        line.from,
        line.to,
        line.from + text.trimEnd().length,
      );
    }
  };
  tree?.iterate({
    enter: (node) => {
      if (node.name === BLOCK_COMMENT_NAME) {
        blockCommentNotes(node.node);
        return false;
      }
      if (!LINE_COMMENT_NAMES.has(node.name)) return;
      const mark = getDescendent("LineCommentMark", node.node);
      const body = getDescendent("LineCommentText", node.node);
      if (mark && body) {
        note(mark.from, body.from, body.to, body.to);
      }
      return false;
    },
  });
  return notes;
};
