import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { KEYWORD_BRACE_BODY_NAMES, startsComment } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { Tree } from "@lezer/common";
import { type FormattingOptions, type Range } from "vscode-languageserver";
import { type BlankLines } from "./blankLines";
import { isContinuationLine, type ListSource } from "./continuedLists";
import { endsFlowBody } from "./flowBodies";
import { type FormattingEdits, type Span } from "./formattingEdits";
import {
  braceDepth,
  computeBlockIndent,
  countChoiceBodies,
  flowDepth,
  INDENT_REGEX,
  outsideEndedBlock,
} from "./indentLevels";
import { insideNode } from "./nodeReads";
import { endsBlockAfterComment, isBlankLine, lineTextStart, PLAYED_BLANK_REGEX } from "./playedText";

type Stack = GrammarSyntaxNode<SparkdownNodeName>[];

const VERBATIM_LINES_NODE_REGEX = /String$|^SparkdownBlockComment$/;

interface IndentedLine {
  line: number;
  from: number;
  text: string;
  stack: Stack;
  flowLevel: number;
}

interface CommentRun {
  start: number;
  end: number;
  continues: boolean;
}

function continuationAfterComments(
  document: SparkdownDocument,
  tree: Tree,
  line: number,
): { end: number; continues: boolean } {
  for (let l = line + 1; l < document.lineCount; l++) {
    const text = document.getLineText(l);
    const first = text.search(/\S/);
    if (first < 0) continue;
    const rest = text.slice(first);
    if (startsComment(rest) || rest.startsWith("//")) continue;
    const lineStart = document.offsetAt({ line: l, character: 0 });
    const pos = lineStart + first;
    const continues = getStack<SparkdownNodeName>(tree, pos, 1).some(
      (n) =>
        n?.name === "LuauSparkleElementContinuation" && n.from >= lineStart,
    );
    return { end: l, continues };
  }
  return { end: document.lineCount, continues: false };
}

export class LineIndentation {
  protected flowBodyEndedAt = 0;

  protected tagLines: Span | undefined;

  protected indentsInTagLines: Span[] = [];

  protected elementsFrom: number | undefined;

  protected lastElementLevel: number | undefined;

  protected commentRun: CommentRun | undefined;

  protected readonly choiceBodyEnds = new Map<number, number>();

  protected readonly listSource: ListSource;

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly tree: Tree | undefined,
    protected readonly edits: FormattingEdits,
    protected readonly options: FormattingOptions,
    protected readonly blankLines: BlankLines,
  ) {
    this.listSource = { text: document.getText(), lists: new Map(), blocks: new Map() };
  }

  foresee(type: string, from: number, to: number): void {
    if (type === "sol_comment") this.foreseeTagLine(from, to);
    else if (type === "top_level_begin" && endsFlowBody(this.tree, from)) this.flowBodyEndedAt = from;
  }

  indent(from: number, to: number): void {
    if (this.tagLines && from < this.tagLines.to) {
      this.indentsInTagLines.push({ from, to });
      return;
    }
    this.indentTagLines();
    this.indentLine(from, to);
    this.tagLines = undefined;
  }

  indentTagLines(): void {
    for (const { from, to } of this.indentsInTagLines) this.indentLine(from, to);
    this.indentsInTagLines = [];
  }

  protected foreseeTagLine(from: number, to: number): void {
    const { document, tree } = this;
    this.tagLines ??= { from, to };
    let line = document.positionAt(to).line + 1;
    if (!isBlankLine(document, tree, line)) return;
    while (line < document.lineCount && isBlankLine(document, tree, line)) line += 1;
    this.tagLines.to = document.offsetAt(document.getLineRange(line - 1).end);
  }

  protected indentLine(from: number, to: number): void {
    const { document, tree } = this;
    if (from === to && from >= document.length) return;
    const start = document.positionAt(from);
    const { line } = start;
    const textStart = lineTextStart(document, tree, line);
    const written = this.writtenIndentation(from, to, line, textStart);
    const range: Range = { start, end: { line, character: written.length } };
    if (!tree) {
      this.indentTo(0, range, written);
      return;
    }
    const lineStart = document.offsetAt({ line, character: 0 });
    if (insideNode(tree, lineStart, VERBATIM_LINES_NODE_REGEX)) return;
    if (textStart < 0) {
      if (!endsBlockAfterComment(document, tree, line)) this.indentTo(0, range, written);
      return;
    }
    const stack = outsideEndedBlock(
      document,
      getStack<SparkdownNodeName>(tree, lineStart + textStart, 1),
      written,
    );
    const indented: IndentedLine = {
      line,
      from: lineStart,
      text: document.read(lineStart, document.offsetAt({ line: line + 1, character: 0 })),
      stack,
      flowLevel: flowDepth(stack[0], lineStart, this.flowBodyEndedAt),
    };
    const elements = stack.find((n) => n && (n.name === "LuauLayout_content" || n.name === "LuauComponent_content"));
    if (elements) {
      this.indentTo(this.elementLineLevel(tree, elements.from, indented), range, written);
      return;
    }
    if (!/[\S\uFEFF]/.test(indented.text)) {
      this.blankLines.trimLineEnd(lineStart + textStart, lineStart + document.getLineText(line).length);
    }
    this.indentTo(this.frontMatterLevel(stack, written) ?? this.statementLevel(indented), range, written);
  }

  protected writtenIndentation(from: number, to: number, line: number, textStart: number): string {
    const { document, tree } = this;
    const lineText = document.getLineText(line);
    const blanksEnd = textStart < 0 ? lineText.search(/[\r\n]|$/) : textStart;
    const blanks = lineText.slice(0, blanksEnd);
    return tree && PLAYED_BLANK_REGEX.test(blanks) && !insideNode(tree, from + blanksEnd, /^FrontMatter$/)
      ? blanks
      : INDENT_REGEX.exec(document.read(from, to))![0];
  }

  protected indentTo(level: number, range: Range, written: string): void {
    const expected = this.options.insertSpaces
      ? " ".repeat(level * this.options.tabSize)
      : "\t".repeat(level);
    if (written !== expected) this.edits.pushRange(range, expected, "indent");
  }

  protected statementLevel({ from, stack, flowLevel }: IndentedLine): number {
    return (
      computeBlockIndent(this.document, stack) +
      (isContinuationLine(stack, from, this.listSource) ? 1 : 0) +
      flowLevel +
      countChoiceBodies(stack, this.choiceBodyEnds, from)
    );
  }

  protected frontMatterLevel(stack: Stack, written: string): number | undefined {
    if (!stack.some((n) => n?.name === "FrontMatter")) return undefined;
    if (!stack.some((n) => n?.name === "Unknown")) {
      return stack.some((n) => n?.name === "FrontMatterField_content") ? 1 : 0;
    }
    return written.includes("\t")
      ? written.split("\t").length - 1
      : Math.round(written.length / this.options.tabSize);
  }

  protected elementLineLevel(tree: Tree, elementsFrom: number, indented: IndentedLine): number {
    const { document } = this;
    const { line, from, text, stack, flowLevel } = indented;
    if (this.elementsFrom !== elementsFrom) {
      this.elementsFrom = elementsFrom;
      this.lastElementLevel = undefined;
    }
    const lineText = text.trimStart();
    const isComment = startsComment(lineText) || lineText.startsWith("//");
    const continues = isComment && this.continuesAfterComments(tree, line);
    const keywordBody = stack.findIndex((n) => !!n && KEYWORD_BRACE_BODY_NAMES.has(n.name));
    if (keywordBody >= 0) {
      return (
        computeBlockIndent(document, stack.slice(keywordBody)) +
        flowLevel +
        braceDepth(document, stack, keywordBody + 1, from, this.listSource) +
        (continues ? 1 : 0)
      );
    }
    if (continues && this.lastElementLevel != null) return this.lastElementLevel + 1;
    const level = computeBlockIndent(document, stack) + 1 + flowLevel;
    if (!isComment) this.lastElementLevel = level;
    return level;
  }

  protected continuesAfterComments(tree: Tree, line: number): boolean {
    if (!this.commentRun || line < this.commentRun.start || line >= this.commentRun.end) {
      this.commentRun = { start: line, ...continuationAfterComments(this.document, tree, line) };
    }
    return this.commentRun.continues;
  }
}
