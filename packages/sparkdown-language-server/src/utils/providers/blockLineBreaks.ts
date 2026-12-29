import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  ALTERNATOR_CANDIDATES,
  armSeparators,
  endKeywordOf,
  findChildByName,
  nodeBefore,
  nodeNameSet,
  opensAlternator,
  sharedSparkdownParser,
  STORY_ALTERNATORS,
  untilKeywordOf,
} from "@impower/sparkdown/src/compiler/syntax";
import { KEYWORD_LINES, readKeywordLine } from "@impower/sparkdown/src/compiler/typecheck";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ChangeSet } from "@codemirror/state";
import { type SyntaxNode, type Tree } from "@lezer/common";

interface Span {
  from: number;
  to: number;
}

interface LineBreak extends Span {
  indent: string;
}

const COMMENT = /Comment$/;

const DISPLAY_BLOCK = /^Block[A-Z][a-z]+$/;

const ELSE_IFS: Readonly<Record<string, string>> = { LuauElseBlock: "LuauIfBlock" };

const IF_BLOCKS: Readonly<Record<string, readonly string[]>> = {
  LuauIfBlock: ["LuauElseifBlock", "LuauElseBlock"],
  LuauSparkleBlockIf: ["LuauSparkleBlockElseif", "LuauSparkleBlockElse"],
};

const STORY_IF_CLAUSES = ["LuauSparkdownElseifBlock", "LuauSparkdownElseBlock"];

const IF_CONDITIONS = ["LuauIfBlockCondition", "LuauElseifBlockCondition"];

const FUNCTIONS = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionTypeDeclaration", "LuauMethodDefinition"]);

const FUNCTION_HEADER_PARTS = nodeNameSet(["LuauFunctionParameters", "LuauFunctionReturnType"]);

const BRACE_BLOCKS = nodeNameSet([
  "LuauDefineBody",
  "LuauDefineBlock",
  "LuauSparkleBraceBody",
  "LuauSparkleElementBlock",
  "LuauSparkleHandlerClosure",
]);

const STORY_BLOCKS = nodeNameSet([
  "SceneBlock",
  "BranchBlock",
  "LuauSparkdownDoBlock",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownChooseBlock",
]);

const STORY_CODE = nodeNameSet([
  "LuauSparkdownExplicitStatement",
  "LuauSparkdownVariableDefinition",
  "LuauSparkdownReassignment",
  "LuauFunctionDefinition",
  "LuauEndKeyword",
]);

const STATEMENT_BODIES =
  /^(?:sparkdown|(?:SceneBlock|BranchBlock|LuauFunctionBody|LuauFile|Luau(?:If|Elseif|Else|Do)Block|LuauRepeatLoop|LuauSparkleHandlerClosure|LuauSparkdown(?!Explicit)\w*)_content)$/;

const STATEMENT_BEGUN = /(?:&|(?<![\w.])(?:local|store|const))\s*$/;

const ARMS_CONTENT = /AlternatorArms_content$/;

function enclosing(node: SyntaxNode | null, matches: (name: string) => boolean): SyntaxNode | null {
  let at = node;
  while (at && !matches(at.name)) at = at.parent;
  return at;
}

const isComment = (name: string): boolean => COMMENT.test(name);

function standsAsStatement(set: SyntaxNode): boolean {
  const parent = set.parent;
  if (!parent || STORY_ALTERNATORS.has(set.name) || STATEMENT_BODIES.test(parent.name)) return true;
  if (!ARMS_CONTENT.test(parent.name)) return false;
  const around = enclosing(parent, (name) => ALTERNATOR_CANDIDATES.has(name));
  return !!around && standsAsStatement(around);
}

function keywordLineAt(tree: Tree, line: Span, read: (from: number, to: number) => string): boolean {
  let found = false;
  tree.iterate({
    ...line,
    enter: (node) => {
      if (found) return false;
      if (KEYWORD_LINES.has(node.name)) {
        const keywordLine = readKeywordLine(node.node, read);
        found = !!keywordLine && keywordLine.from >= line.from && keywordLine.from <= line.to;
      }
      return !found;
    },
  });
  return found;
}

class BlockLines {
  readonly breaks: LineBreak[] = [];

  protected readonly keywordLines = new Map<number, boolean>();

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly tree: Tree,
  ) {}

  protected readonly read = (from: number, to: number): string => this.document.read(Math.max(0, from), to);

  protected lineOf(at: number): number {
    return this.document.lineAt(at);
  }

  protected lineSpan(line: number): Span {
    const from = this.document.offsetAt({ line, character: 0 });
    return { from, to: from + this.document.getLineText(line).replace(/[\r\n]+$/, "").length };
  }

  protected textFrom(from: number, to = this.document.length): number {
    const text = this.read(from, to);
    const start = text.search(/\S/);
    return start < 0 ? to : from + start;
  }

  protected textEndBefore(to: number): number {
    const from = this.lineSpan(this.lineOf(to)).from;
    return from + this.read(from, to).trimEnd().length;
  }

  protected headerEndBefore(to: number): number {
    let end = to;
    while (end > 0 && /\s/.test(this.read(end - 1, end))) end -= 1;
    return end;
  }

  protected commentAt(at: number, side: -1 | 1): SyntaxNode | null {
    const comment = enclosing(this.tree.resolveInner(at, side), isComment);
    const around = comment && enclosing(comment.parent, isComment);
    return around ?? comment;
  }

  protected isKeywordLine(at: number): boolean {
    const line = this.lineOf(at);
    let known = this.keywordLines.get(line);
    if (known === undefined) {
      known = keywordLineAt(this.tree, this.lineSpan(line), this.read);
      this.keywordLines.set(line, known);
    }
    return known;
  }

  protected add(line: LineBreak): void {
    if (!this.isKeywordLine(line.to)) this.breaks.push(line);
  }

  protected indentAt(at: number): string {
    const { from, to } = this.lineSpan(this.lineOf(at));
    return /^[^\S\r\n]*/.exec(this.read(from, to))![0];
  }

  protected firstTextBelow(lineTo: number, bodyTo: number): { at: number; indent: string } {
    let lineHead = this.textFrom(lineTo, bodyTo);
    for (let from = lineTo; ; ) {
      const at = this.textFrom(from, bodyTo);
      if (this.read(from, at).includes("\n")) lineHead = at;
      const comment = at < bodyTo ? this.commentAt(at, 1) : null;
      if (!comment || comment.to <= at) return { at, indent: this.indentAt(lineHead) };
      from = comment.to;
    }
  }

  protected movedLineIndent(first: number, lineTo: number, bodyTo: number): string {
    const { at, indent } = this.firstTextBelow(lineTo, bodyTo);
    let isInFirstBlock = false;
    this.tree.iterate({
      from: first,
      to: lineTo,
      enter: ({ name, from, to }) => {
        if (from >= first && from < lineTo && at < Math.min(to, bodyTo) && DISPLAY_BLOCK.test(name)) isInFirstBlock = true;
        return !isInFirstBlock;
      },
    });
    return isInFirstBlock ? indent.slice(0, -1) : indent;
  }

  protected holdsOnlyComments(from: number, to: number): boolean {
    for (let at = from; ; ) {
      at += /^[ \t]*/.exec(this.read(at, to))![0].length;
      if (at >= to) return true;
      const comment = this.commentAt(at, 1);
      if (!comment || comment.to <= at) return false;
      at = comment.to;
    }
  }

  protected followsOnlyComments(at: number): boolean {
    const { from } = this.lineSpan(this.lineOf(at));
    for (let end = this.textEndBefore(at); ; ) {
      if (end <= from) return true;
      const comment = this.commentAt(end, -1);
      if (!comment) return false;
      if (comment.from <= from) return true;
      end = this.textEndBefore(comment.from);
    }
  }

  protected codeEndBefore(at: number): number {
    for (let end = this.textEndBefore(at); ; ) {
      const comment = this.commentAt(end, -1);
      if (!comment) return end;
      end = this.textEndBefore(comment.from);
    }
  }

  protected startsUnreadArm(at: number): boolean {
    const start = this.textFrom(this.lineSpan(this.lineOf(at)).from);
    return this.read(start, start + 1) === "|" && !enclosing(this.tree.resolveInner(start, 1), (name) => name === "LuauAlternatorSeparator");
  }

  breakAfterHeader(headerTo: number, bodyTo: number): void {
    const header = this.headerEndBefore(headerTo);
    const { to: lineTo } = this.lineSpan(this.lineOf(header));
    if (bodyTo <= lineTo || this.holdsOnlyComments(header, lineTo)) return;
    if (this.read(lineTo, bodyTo).trim() !== "") {
      const first = this.textFrom(header);
      this.add({ from: header, to: first, indent: this.movedLineIndent(first, lineTo, bodyTo) });
    }
  }

  breakBeforeCloser(bodyFrom: number, closer: number, blockFrom: number): void {
    if (this.lineOf(blockFrom) === this.lineOf(closer) || this.followsOnlyComments(closer) || this.startsUnreadArm(closer)) return;
    const body = this.read(bodyFrom, closer);
    if (body.trim() === "" || STATEMENT_BEGUN.test(body)) return;
    const last = this.tree.resolveInner(this.codeEndBefore(closer), -1);
    if (enclosing(last, (name) => name === "LuauAlternatorSeparator")) return;
    this.add({ from: this.textEndBefore(closer), to: closer, indent: this.indentAt(blockFrom) });
  }

  breakBeforeStoryCloser(closer: number, blockFrom: number): void {
    if (this.followsOnlyComments(closer)) return;
    const last = this.tree.resolveInner(this.codeEndBefore(closer), -1);
    if (enclosing(last, (name) => STORY_CODE.has(name))) this.breakBeforeCloser(blockFrom, closer, blockFrom);
  }

  protected isElseIf(clause: SyntaxNode): boolean {
    const inner = ELSE_IFS[clause.name];
    let child = inner ? (findChildByName(clause, `${clause.name}_content`)?.firstChild ?? null) : null;
    let holdsIf = false;
    for (; child; child = child.nextSibling) {
      if (this.read(child.from, child.to).trim() === "") continue;
      if (child.name !== inner || holdsIf) return false;
      holdsIf = true;
    }
    return holdsIf;
  }

  protected layOutIf(node: SyntaxNode, clauseNames: readonly string[]): void {
    const end = endKeywordOf(node);
    const content = findChildByName(node, `${node.name}_content`);
    if (!end || !content) return;
    const clauses = clauseNames.flatMap((name) => content.getChildren(name)).sort((a, b) => a.from - b.from);
    const blockFrom = this.textFrom(node.from);
    [node, ...clauses].forEach((part, i) => {
      const partContent = findChildByName(part, `${part.name}_content`);
      const condition = partContent && IF_CONDITIONS.flatMap((name) => partContent.getChild(name) ?? [])[0];
      const begin = findChildByName(part, `${part.name}_begin`);
      const headerTo = part === node || /Elseif/.test(part.name) ? condition?.to : begin?.to;
      const closer = clauses[i] ? this.textFrom(clauses[i]!.from) : end.from;
      if (headerTo === undefined) return;
      if (!this.isElseIf(part)) this.breakAfterHeader(headerTo, closer);
      this.breakBeforeCloser(headerTo, closer, blockFrom);
    });
  }

  protected layOutStoryIf(node: SyntaxNode): void {
    const content = findChildByName(node, `${node.name}_content`);
    const end = endKeywordOf(node);
    const from = this.textFrom(node.from);
    for (const name of STORY_IF_CLAUSES) {
      for (const clause of content?.getChildren(name) ?? []) this.breakBeforeStoryCloser(this.textFrom(clause.from), from);
    }
    if (end) this.breakBeforeStoryCloser(end.from, from);
  }

  protected layOutFunction(node: SyntaxNode): void {
    const end = endKeywordOf(node);
    const body = findChildByName(node, `${node.name}_content`)?.getChild("LuauFunctionBody");
    if (!end || !body) return;
    let header = nodeBefore(body);
    while (header && !FUNCTION_HEADER_PARTS.has(header.name)) header = nodeBefore(header);
    if (!header) return;
    this.breakAfterHeader(header.to, end.from);
    this.breakBeforeCloser(header.to, end.from, header.to);
  }

  protected layOutCode(node: SyntaxNode): void {
    const closer = endKeywordOf(node) ?? untilKeywordOf(node);
    const begin = findChildByName(node, `${node.name}_begin`);
    if (!closer || !begin) return;
    this.breakAfterHeader(begin.to, closer.from);
    this.breakBeforeCloser(begin.to, closer.from, this.textFrom(begin.from));
  }

  protected layOutElementLoop(node: SyntaxNode): void {
    const end = endKeywordOf(node);
    const mark = findChildByName(node, `${node.name}_content`)?.getChild("LuauSparkleDoMark");
    if (!end || !mark) return;
    this.breakAfterHeader(mark.to, end.from);
    this.breakBeforeCloser(mark.to, end.from, this.textFrom(mark.from));
  }

  protected layOutSet(node: SyntaxNode): void {
    if (!opensAlternator(node) || !standsAsStatement(node)) return;
    const separators = armSeparators(node);
    const arms = separators.at(-1)?.parent?.parent;
    const end = endKeywordOf(node) ?? (arms && endKeywordOf(arms));
    if (!end || separators.length === 0) return;
    const word = this.textFrom(node.from);
    separators.forEach((separator, i) => {
      const bar = this.textFrom(separator.from);
      if (this.lineOf(bar) === this.lineOf(word) || !getDescendent("LuauAlternatorAssignmentOperator", separator)) return;
      this.breakAfterHeader(separator.to, separators[i + 1] ? this.textFrom(separators[i + 1]!.from) : end.from);
    });
    if (STORY_ALTERNATORS.has(node.name)) this.breakBeforeStoryCloser(end.from, word);
    else this.breakBeforeCloser(separators[0]!.to, end.from, word);
  }

  protected layOutBraces(node: SyntaxNode): void {
    const begin = findChildByName(node, `${node.name}_begin`);
    const end = findChildByName(node, `${node.name}_end`);
    const closer = end && end.from < end.to ? this.textFrom(end.from) : null;
    if (!begin || closer === null || this.read(closer, closer + 1) !== "}") return;
    if (!this.opensWithMethod(node)) this.breakAfterHeader(begin.to, closer);
    this.breakBeforeCloser(begin.to, closer, this.textFrom(begin.from));
  }

  protected opensWithMethod(braces: SyntaxNode): boolean {
    let entry = findChildByName(braces, `${braces.name}_content`)?.firstChild ?? null;
    while (entry && (isComment(entry.name) || this.read(entry.from, entry.to).trim() === "")) entry = entry.nextSibling;
    return entry?.name === "LuauMethodDefinition";
  }

  layOut(node: SyntaxNode): void {
    const { name } = node;
    if (name === "LuauSparkdownIfBlock") this.layOutStoryIf(node);
    else if (IF_BLOCKS[name]) this.layOutIf(node, IF_BLOCKS[name]);
    else if (FUNCTIONS.has(name)) this.layOutFunction(node);
    else if (name === "LuauDoBlock" || name === "LuauRepeatLoop") this.layOutCode(node);
    else if (name === "LuauSparkleBlockFor") this.layOutElementLoop(node);
    else if (BRACE_BLOCKS.has(name)) this.layOutBraces(node);
    else if (STORY_BLOCKS.has(name)) {
      const closer = endKeywordOf(node) ?? untilKeywordOf(node);
      if (closer) this.breakBeforeStoryCloser(closer.from, this.textFrom(node.from));
    } else this.layOutSet(node);
  }
}

const LAID_OUT: ReadonlySet<string> = new Set([
  ...Object.keys(IF_BLOCKS),
  ...FUNCTIONS,
  ...BRACE_BLOCKS,
  ...STORY_BLOCKS,
  ...ALTERNATOR_CANDIDATES,
  "LuauSparkdownIfBlock",
  "LuauDoBlock",
  "LuauRepeatLoop",
  "LuauSparkleBlockFor",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
]);

interface LaidOut {
  text: string;
  tree: Tree;
  changes: ChangeSet;
}

function breaksIn(document: SparkdownDocument, tree: Tree, within?: Span): LineBreak[] {
  const lines = new BlockLines(document, tree);
  tree.iterate({
    ...within,
    enter: ({ name, from, to, node }) => {
      if (LAID_OUT.has(name) && document.read(from, to).includes("\n")) lines.layOut(node);
    },
  });
  const byPlace = new Map(lines.breaks.map((line) => [line.to, line]));
  return [...byPlace.values()].sort((a, b) => a.from - b.from);
}

export const hasLinesToMove = (
  document: SparkdownDocument,
  tree: Tree,
  within: Span | undefined,
  isWanted: (line: Span) => boolean,
): boolean => breaksIn(document, tree, within).some(isWanted);

export function withBlockLines(
  document: SparkdownDocument,
  tree: Tree,
  isWanted: (line: Span) => boolean,
): LaidOut | null {
  let breaks = breaksIn(document, tree).filter(isWanted);
  while (breaks.length > 0) {
    const changes = ChangeSet.of(
      breaks.map(({ from, to, indent }) => ({ from, to, insert: `\n${indent}` })),
      document.length,
    );
    let text = "";
    let at = 0;
    for (const { from, to, indent } of breaks) {
      text += `${document.read(at, from)}\n${indent}`;
      at = to;
    }
    text += document.read(at, document.length);
    const next = sharedSparkdownParser(document.uri).parse(text);
    const read = (from: number, to: number) => text.slice(Math.max(0, from), to);
    const kept = breaks.filter(({ to }) => {
      const start = changes.mapPos(to, 1);
      const lineEnd = text.indexOf("\n", start);
      return !keywordLineAt(next, { from: start, to: lineEnd < 0 ? text.length : lineEnd }, read);
    });
    if (kept.length === breaks.length) return { text, tree: next, changes };
    breaks = kept;
  }
  return null;
}
