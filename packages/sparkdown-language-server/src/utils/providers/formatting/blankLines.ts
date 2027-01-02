import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { startsComment } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type FormattingOptions, type Position } from "vscode-languageserver";
import { endsFlowBody } from "./flowBodies";
import { type FormattingEdits, type Span } from "./formattingEdits";
import { insideNode } from "./nodeReads";
import { displayBlockAround, isBlankLine, playedBlanksEnd } from "./playedText";

const STRING_NODE_REGEX = /String$/;

function lastLineEnd(document: SparkdownDocument, block: SyntaxNode): number {
  const text = document.read(block.from, block.to);
  let end = text.length;
  while (" \t\r\n".includes(text[end - 1]!)) end -= 1;
  return block.from + end;
}

export class BlankLines {
  protected isPreviousLineBlank = false;

  protected readonly lastLineEnds = new Map<number, number>();

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly tree: Tree | undefined,
    protected readonly edits: FormattingEdits,
    protected readonly options: FormattingOptions,
    protected readonly typedAt: Position | undefined,
  ) {}

  separateScene(from: number): void {
    const { line } = this.document.positionAt(from);
    if (line <= 0 || this.isBlank(line - 1)) return;
    if (startsComment(this.document.getLineText(line - 1).trim())) return;
    const lineStart: Position = { line, character: 0 };
    this.edits.pushRange({ start: lineStart, end: lineStart }, "\n", "blankline_insert");
  }

  separateTopLevel(from: number): void {
    if (endsFlowBody(this.tree, from)) this.separateScene(from);
  }

  endLine(from: number): void {
    const { line } = this.document.positionAt(from);
    const isBlank = this.isBlank(line);
    if (
      isBlank &&
      this.isPreviousLineBlank &&
      this.typedAt?.line !== line &&
      !this.isPlayedLine(this.document.offsetAt({ line, character: 0 }))
    ) {
      this.edits.pushRange(
        { start: { line, character: 0 }, end: { line: line + 1, character: 0 } },
        "",
        "blankline",
      );
    }
    this.isPreviousLineBlank = isBlank;
  }

  trimLineEnd(from: number, to: number): void {
    const blanksFrom = this.tree ? playedBlanksEnd(this.document, this.tree, from, to) : from;
    if (!this.options.trimTrailingWhitespace || blanksFrom === to) return;
    this.edits.push({ from: blanksFrom, to }, "", "trailing");
  }

  endFile(): void {
    const { document, edits, options, typedAt } = this;
    const lastLine = document.positionAt(document.length).line;
    if (typedAt?.line === lastLine) return;
    if (options.insertFinalNewline && !this.isBlank(lastLine)) {
      edits.push({ from: document.length, to: document.length }, "\n", "final_newline");
    }
    if (!options.trimFinalNewlines) return;
    let line = lastLine;
    while (line >= 0 && !this.holdsText(line)) line -= 1;
    const blanks: Span = {
      from: line < lastLine ? this.lineStart(line + 1) : document.length,
      to: document.length,
    };
    const typesInBlanks = typedAt && typedAt.line > line;
    if (blanks.from < blanks.to && !typesInBlanks && edits.accepts(blanks)) {
      edits.dropFrom(blanks.from);
      edits.push(blanks, "", "newline");
    }
  }

  protected isBlank(line: number): boolean {
    return isBlankLine(this.document, this.tree, line);
  }

  protected lineStart(line: number): number {
    return this.document.offsetAt({ line, character: 0 });
  }

  protected holdsText(line: number): boolean {
    return !this.isBlank(line) || (!!this.tree && insideNode(this.tree, this.lineStart(line), STRING_NODE_REGEX));
  }

  protected isPlayedLine(pos: number): boolean {
    const block = this.tree && displayBlockAround(this.tree, pos);
    if (!block) return false;
    let end = this.lastLineEnds.get(block.from);
    if (end === undefined) {
      end = lastLineEnd(this.document, block);
      this.lastLineEnds.set(block.from, end);
    }
    return pos < end;
  }
}
