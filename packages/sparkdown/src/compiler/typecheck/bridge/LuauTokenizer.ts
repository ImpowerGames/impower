import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName, nodeBefore } from "../../syntax/cstTraversal";
import { markedDefinition } from "../../syntax/declarationPlacement";
import { containsUnreadToken, isExplicitRuleName, luauNameAtStart, STATEMENT_SEPARATOR, UNREAD_TOKENS } from "../../syntax/ruleNames";
import { commentAt, hotCommentContent } from "../../syntax/codeComments";
import {
  continuesPastLine,
  enclosingUnclosedIslandEnd,
  isMarkedStatement,
  isStoryHeaderOnlyLoop,
  isStoryStatementIsland,
  lastLineEnd,
  unclosedIslandEnd,
} from "../../syntax/storyBlocks";
import { unfinishedPictureColon } from "../../syntax/luauTreeHelpers";
import { misspeltPicture } from "../../syntax/misspeltPicture";
import { Location, type Position } from "../luau/Location";
import type { HotComment } from "../luau/Module";
import {
  breaksAcrossLine,
  breaksStatement,
  COMMENT,
  endsStatementBefore,
  isSparkdownExpression,
  LUAU_SCOPE_MODIFIERS,
  NEUTRAL,
  SPARKDOWN_ONLY,
  STORY_ALTERNATORS,
} from "./LuauUnitNodes";
import {
  byteString,
  isComment,
  isErrorNode,
  isIfExpressionKeyword,
  isNeutral,
  isNumber,
  isQuotedString,
  isUnfinishedLongComment,
  readsFromTree,
  returnSuffixSpan,
  sectionEnd,
  trimmedRange,
  utf8Encoder,
  type LineIndex,
} from "./luauLexUtils";
import {
  BLOCK_CLOSERS,
  BRACKET_CLOSERS,
  INTERPOLATED_STRING,
  KEYWORDS,
  LINE_COMMENT,
  LUAU_LOOPS,
  METHOD_COLON_RULES,
  NAME_RUN_KINDS,
  OWN_CLOSERS,
  RAW_STRING,
  SYMBOLS,
  TYPE_KEYWORDS,
  type Token,
  type TokenKind,
} from "./luauReadTypes";

function followsAlternator(separator: SyntaxNodeLike): boolean {
  let before = nodeBefore(separator);
  while (before && NEUTRAL.test(before.name)) before = nodeBefore(before);
  return before !== null && STORY_ALTERNATORS.has(before.name);
}

export class LuauTokenizer {
  readonly tokens: Token[] = [];
  readonly returnSourceLines: Location[] = [];
  readonly returnTriviaSpans: { from: number; to: number }[] = [];
  readonly hotcomments: HotComment[] = [];
  readonly storyIslandEnds: { from: number; end: number; source: number; loop?: true; continued?: true; unclosed?: true }[] = [];
  source = -1;
  luauThroughout = false;
  hyphenatedNamesWhole = false;
  wholePastCut?: { token: Token; cut: number };
  readDefinition?: (define: SyntaxNodeLike) => readonly Token[];
  readStoryArms?: (alternator: SyntaxNodeLike) => void;
  private closedBefore?: { at: number; owned: ReadonlySet<string> };
  private headerOnlyLoopEnd?: number;
  protected lexedTo = -1;
  protected islandCut: number | null | undefined;
  protected interpBraces: number[] = [];

  constructor(
    readonly text: string,
    readonly index: LineIndex,
  ) {}

  location(from: number, to: number): Location {
    return new Location(this.index.position(from), this.index.position(to));
  }

  private pushWhole(kind: TokenKind, from: number, to: number, node: SyntaxNodeLike): void {
    const cut = this.islandCut ?? null;
    if (cut === null || to <= cut) {
      this.push(kind, from, to, node);
      return;
    }
    let end = cut;
    if (this.text[end] === "\r") end++;
    if (this.text[end] === "\n") end++;
    this.lex(from, end);
    const last = this.tokens.at(-1);
    if (last && last.to > cut) this.wholePastCut = { token: last, cut };
  }

  private mergeWithPrevious(kind: TokenKind, from: number, to: number): boolean {
    const last = this.tokens[this.tokens.length - 1];
    if (!last || to <= from) return false;
    const strayAfterName = last.malformedName
      ? last.malformedName.to === from && NAME_RUN_KINDS.has(kind)
      : last.to === from && kind === "attribute" && (last.kind === "name" || last.kind === "keyword");
    if (strayAfterName) {
      const malformedName = { to, text: this.text.slice(last.from, to), location: this.location(last.from, to) };
      this.tokens[this.tokens.length - 1] = { ...last, malformedName };
      return true;
    }
    if (last.kind === "attribute" && last.text === "@" && last.to === from) {
      const text = this.text.slice(from, to);
      const glued: TokenKind | undefined = kind === "name" || kind === "keyword" ? "attribute" : kind === "symbol" && text === "[" ? "attributeOpen" : undefined;
      if (glued) {
        this.tokens[this.tokens.length - 1] = { ...last, kind: glued, text: last.text + text, to, location: this.location(last.from, to) };
        return true;
      }
    }
    return false;
  }

  push(kind: TokenKind, from: number, to: number, node?: SyntaxNodeLike): void {
    if (kind === "symbol" && this.text.slice(from, to) === "@") kind = "attribute";
    if (this.mergeWithPrevious(kind, from, to)) return;
    const token: Token = { kind, text: this.text.slice(from, to), from, to, location: this.location(from, to), source: this.source };
    if (node) token.node = node;
    const closed = this.closedBefore;
    const closer = (kind === "keyword" && BLOCK_CLOSERS.has(token.text)) || (kind === "symbol" && BRACKET_CLOSERS.has(token.text));
    if (closed?.at === this.tokens.length && closer && !closed.owned.has(token.text)) token.unread = true;
    if (this.headerOnlyLoopEnd === this.tokens.length) {
      token.loopHeader = true;
      this.headerOnlyLoopEnd = undefined;
    }
    const prev = this.tokens[this.tokens.length - 1];
    const afterLocal = prev?.kind === "keyword" && prev.text === "local";
    if (kind === "keyword" && !(afterLocal && token.text === "function") && this.atLocalName(token)) token.unread = true;
    this.tokens.push(token);
  }

  private atLocalName(token: Token): boolean {
    const isLocal = (t: Token | undefined) => t?.kind === "keyword" && t.text === "local";
    const last = this.tokens[this.tokens.length - 1];
    if (isLocal(last)) return true;
    if (last?.kind !== "symbol" || last.text !== ",") return false;
    if (token.location.begin.line !== last.location.end.line && !TYPE_KEYWORDS.has(token.text)) return false;
    for (let i = this.tokens.length - 2; i >= 0; i--) {
      const t = this.tokens[i]!;
      if (isLocal(t)) return true;
      if (t.kind === "symbol" && t.text === "=") return false;
      if (t.kind === "keyword" && !TYPE_KEYWORDS.has(t.text)) return false;
      if (t.kind !== "name" && t.kind !== "symbol" && t.kind !== "keyword" && t.kind !== "string") return false;
      if (t.kind === "name" && this.tokens[i + 1]?.kind === "name") return false;
    }
    return false;
  }

  synthetic(kind: TokenKind, text: string, at: number, written?: true): void {
    this.tokens.push({ kind, text, from: at, to: at, location: this.location(at, at), source: this.source, ...(written && { written }) });
  }

  read(node: SyntaxNodeLike): void {
    if (this.islandCut === undefined) {
      this.islandCut = enclosingUnclosedIslandEnd(node, this.text) ?? null;
      try {
        this.read(node);
      } finally {
        this.islandCut = undefined;
      }
      return;
    }
    if (this.islandCut !== null && node.from >= this.islandCut) return;
    if (node.from < this.lexedTo) {
      if (node.to <= this.lexedTo) return;
      if (!node.firstChild) {
        this.lex(this.lexedTo, node.to);
        return;
      }
    }
    if (this.readSpecialOrEmpty(node)) return;
    const [from, to] = trimmedRange(this.text, node.from, node.to);
    if (this.hyphenatedNamesWhole && node.name === "LuauSparkleHyphenatedName") {
      this.push("name", from, to, node);
      return;
    }
    if (this.readSparkdownNode(node, from, to)) return;
    if (this.readLuauLeafOrStructure(node, from, to)) return;
    this.readChildren(node);
  }

  readOwn(_statement: SyntaxNodeLike, own: readonly SyntaxNodeLike[]): void {
    for (const node of own) this.read(node);
  }

  inputEnd(index: LineIndex): Position | undefined {
    const last = this.tokens[this.tokens.length - 1];
    if (last && this.wholePastCut?.token === last) return index.position(this.wholePastCut.cut);
    let retained: Position | undefined;
    for (const { to } of this.returnTriviaSpans) {
      const end = index.position(to);
      if (!retained || end.gt(retained)) retained = end;
    }
    return retained && (!last || retained.gt(last.location.end)) ? retained : undefined;
  }

  private readSpecialOrEmpty(node: SyntaxNodeLike): boolean {
    const name = node.name;
    if (isErrorNode(node) && node.to > node.from) {
      this.lexSkipped(node);
      return true;
    }
    if (isExplicitRuleName(name, "LuauReturnStatement")) {
      const cut = this.islandCut ?? null;
      const end = cut !== null && node.to > cut ? cut : node.to;
      const suffix = returnSuffixSpan(this.text, this.index, end);
      this.returnSourceLines.push(this.location(node.from, suffix.to));
      this.returnTriviaSpans.push({ from: end, to: suffix.triviaEnd });
    }
    if (isComment(node)) {
      this.comment(node);
      return true;
    }
    if ((name === "LuauElseifKeyword" || name === "LuauElseKeyword") && isIfExpressionKeyword(node)) this.closedBefore = undefined;
    const [from, to] = trimmedRange(this.text, node.from, node.to);
    if (this.luauThroughout && isErrorNode(node)) {
      this.lex(from, to);
      return true;
    }
    if (from === to) {
      const owned = isErrorNode(node) ? new Set<string>() : name.endsWith("_end") ? OWN_CLOSERS[name.slice(0, -"_end".length)] : undefined;
      if (owned) {
        const before = this.closedBefore?.at === this.tokens.length ? this.closedBefore.owned : undefined;
        this.closedBefore = { at: this.tokens.length, owned: before ? new Set([...owned].filter((c) => before.has(c))) : owned };
      }
      if (isErrorNode(node)) return true;
    }
    return false;
  }

  private readTypeLineContinuationUnread(node: SyntaxNodeLike, from: number, to: number): void {
    const lexUnread = (start: number, end: number): void => {
      const first = this.tokens.length;
      this.lex(start, end);
      for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.unread = true;
    };
    let at = from;
    const visit = (parent: SyntaxNodeLike): void => {
      for (let child = parent.firstChild; child; child = child.nextSibling) {
        if (child.to <= at) continue;
        if (child.from >= to) return;
        if (readsFromTree(child)) {
          lexUnread(at, Math.max(at, child.from));
          this.read(child);
          at = Math.max(at, child.to);
        } else {
          visit(child);
        }
      }
    };
    visit(node);
    lexUnread(at, to);
  }

  private readExplicitStatement(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    this.readChildren(node);
    if (this.tokens.length === first + 1 && this.tokens[first]!.kind === "mark" && markedDefinition(node)) {
      this.tokens.pop();
      return;
    }
    for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.authoredIsland ??= node.to;
    let eof = node.to;
    if (this.text[eof - 1] === "\n") eof--;
    if (this.text[eof - 1] === "\r") eof--;
    if (this.tokens.length > first) eof = Math.max(eof, this.tokens[this.tokens.length - 1]!.to);
    const headerOnly: SyntaxNodeLike[] = [];
    for (let child = findChildByName(node, "LuauSparkdownExplicitStatement_content")?.firstChild ?? null; child; child = child.nextSibling) {
      if (child.name === "LuauSparkdownExplicitLoop" && isStoryHeaderOnlyLoop(child)) headerOnly.push(child);
    }
    for (const loop of headerOnly) {
      for (let i = first; i < this.tokens.length; i++) {
        const token = this.tokens[i]!;
        if (token.from >= loop.from && token.from < loop.to) token.loopHeader = true;
      }
    }
    this.tokens.push({
      kind: "break",
      text: "",
      from: eof,
      to: eof,
      location: this.location(eof, eof),
      source: this.source,
      story: true,
      authoredEnd: true,
      ...(headerOnly.length ? { loopHeaderEnd: true as const } : {}),
    });
  }

  protected readStoryIsland(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    const unclosed = unclosedIslandEnd(node, this.text);
    const outerCut = this.islandCut;
    this.islandCut = unclosed ?? null;
    try {
      this.readChildren(node);
    } finally {
      this.islandCut = outerCut;
    }
    const end = unclosed ?? lastLineEnd(this.text, node.to);
    const loop = isStoryHeaderOnlyLoop(node);
    for (let i = first; i < this.tokens.length; i++) {
      this.tokens[i]!.authoredIsland ??= end;
      if (loop) this.tokens[i]!.loopHeader = true;
    }
    this.storyIslandEnds.push({
      from: node.from,
      end,
      source: this.source,
      ...(loop ? { loop: true as const } : {}),
      ...(continuesPastLine(node, this.text) ? { continued: true as const } : {}),
      ...(unclosed !== undefined ? { unclosed: true as const } : {}),
    });
  }

  private readSparkdownNode(node: SyntaxNodeLike, from: number, to: number): boolean {
    const name = node.name;
    if (name === "LuauTypeOperatorLineContinuation" && containsUnreadToken(node)) {
      this.readTypeLineContinuationUnread(node, from, to);
      return true;
    }
    if (UNREAD_TOKENS.has(name)) {
      const first = this.tokens.length;
      this.lex(from, to);
      const strayInTable = name === "LuauStrayCloser" && node.parent?.name === "LuauTable_content";
      for (let i = first; i < this.tokens.length; i++) {
        this.tokens[i]!.unread = true;
        if (strayInTable) this.tokens[i]!.strayInTable = true;
      }
      return true;
    }
    if (isSparkdownExpression(node)) {
      const cut = this.islandCut ?? null;
      if (to > from) this.push("sparkdown", from, cut !== null && to > cut ? cut : to, node);
      return true;
    }
    if (name === "LuauNewExpression") {
      this.push("new", from, to, node);
      return true;
    }
    if (name === "LuauExplicitStatementMark") {
      this.push("mark", from, to);
      return true;
    }
    if (name === STATEMENT_SEPARATOR && followsAlternator(node)) return true;
    if (isMarkedStatement(node)) {
      this.readExplicitStatement(node);
      return true;
    }
    if (isStoryStatementIsland(node)) {
      this.readStoryIsland(node);
      return true;
    }
    if (name === "LuauSparkdownChooseBlock_begin") {
      this.markKeyword("choose", node, "choose");
      return true;
    }
    if (name === "LuauSparkdownChooseThenClause_begin") {
      this.markKeyword("chooseThen", node, "then");
      return true;
    }
    if (name === "LuauSparkdownChooseBlock_end") {
      this.markKeyword("chooseEnd", node, "end");
      return true;
    }
    return false;
  }

  private readLuauScopeModifier(node: SyntaxNodeLike, from: number, to: number): void {
    const modifier = this.text.slice(from, to);
    if (LUAU_SCOPE_MODIFIERS.has(modifier)) {
      this.lex(from, to);
      return;
    }
    if (modifier === "store") {
      this.push("store", from, to);
      let rule = node.parent;
      while (rule && rule.name.includes("_")) rule = rule.parent;
      if (rule?.name === "LuauVariableDefinition") this.tokens[this.tokens.length - 1]!.luauCodeStore = true;
    }
  }

  private readLuauLiteral(node: SyntaxNodeLike, from: number, to: number): boolean {
    const name = node.name;
    let kind: TokenKind | undefined;
    if (isQuotedString(node)) kind = "string";
    else if (name === RAW_STRING) kind = "rawstring";
    else if (name === INTERPOLATED_STRING) kind = "interp";
    else if (isNumber(node)) kind = "number";
    if (!kind) return false;
    if (to > from) this.pushWhole(kind, from, to, node);
    return true;
  }

  private readLuauLeafOrStructure(node: SyntaxNodeLike, from: number, to: number): boolean {
    const name = node.name;
    if (endsStatementBefore(name, this.tokens[this.tokens.length - 1]?.text)) this.statementBreak(from, to);
    if (SPARKDOWN_ONLY.has(name)) {
      if (STORY_ALTERNATORS.has(name)) this.readStoryArms?.(node);
      if (name === "LuauDefine" && this.readDefinition) {
        for (const token of this.readDefinition(node)) {
          token.source = this.source;
          this.tokens.push(token);
        }
      }
      return true;
    }
    if (name === "LuauScopeModifier") {
      this.readLuauScopeModifier(node, from, to);
      return true;
    }
    if (!name.startsWith("Luau") && !isNeutral(node)) return true;
    if (this.readLuauLiteral(node, from, to)) return true;
    if (name === "LuauFunctionDefinition") {
      this.readFunctionDefinition(node);
      return true;
    }
    const loopContent = LUAU_LOOPS.has(name) ? findChildByName(node, `${name}_content`) : undefined;
    if (loopContent !== undefined && !(loopContent && findChildByName(loopContent, "LuauDoBlock"))) {
      this.readHeaderOnlyLoop(node);
      return true;
    }
    if (unfinishedPictureColon(node, (start, end) => this.text.slice(start, end))) {
      this.readCommentsOf(node);
      return true;
    }
    if (METHOD_COLON_RULES.has(name)) {
      this.readMethodColon(node);
      return true;
    }
    const picture = misspeltPicture(node, this.text);
    if (picture !== undefined && node.from >= this.lexedTo) {
      this.readMisspeltPicture(node.from, picture);
      if (node.to > this.lexedTo) this.readChildren(node);
      return true;
    }
    return false;
  }

  private readMisspeltPicture(from: number, picture: string): void {
    for (const { 0: part, index } of picture.matchAll(/[:.@]|[^:.@]+/g)) {
      const isMark = part.length === 1 && ":.@".includes(part);
      this.push(isMark ? "symbol" : "name", from + index, from + index + part.length);
    }
    this.lexedTo = from + picture.length;
  }

  private readCommentsOf(node: SyntaxNodeLike): void {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (isComment(child)) this.comment(child);
      else this.readCommentsOf(child);
    }
  }

  private readMethodColon(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    this.readChildren(node);
    for (let i = first; i < this.tokens.length; i++) {
      if (this.tokens[i]!.text === ":") this.tokens[i]!.methodColon = true;
    }
  }

  private readHeaderOnlyLoop(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    this.readChildren(node);
    for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.loopHeader = true;
    this.headerOnlyLoopEnd = this.tokens.length;
  }

  readChildren(node: SyntaxNodeLike, handle?: (child: SyntaxNodeLike) => boolean): void {
    let at = node.from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      at = Math.max(at, this.lexedTo);
      if (child.from > at) this.lex(at, child.from);
      child = this.skipSettled(node, child);
      at = Math.max(at, child.from);
      if (!handle?.(child)) this.read(child);
      at = Math.max(at, child.to);
    }
    at = Math.max(at, this.lexedTo);
    if (node.to > at) this.lex(at, node.to);
  }

  protected skipSettled(_parent: SyntaxNodeLike, child: SyntaxNodeLike): SyntaxNodeLike {
    return child;
  }

  private lexSkipped(node: SyntaxNodeLike): void {
    const lineEnd = this.text.indexOf("\n", node.to - 1);
    const limit = Math.min(lineEnd < 0 ? this.text.length : lineEnd, node.parent?.to ?? node.to);
    const first = this.tokens.length;
    this.interpBraces = [];
    let i = Math.max(node.from, this.lexedTo);
    while (i < node.to) i = this.lexOne(i, Math.max(limit, node.to));
    this.lexedTo = i;
    for (let t = first; t < this.tokens.length; t++) this.tokens[t]!.unread = true;
  }

  private statementBreak(from: number, to: number): void {
    if (this.luauThroughout) return;
    const text = this.text.slice(from, Math.min(to, from + 256));
    if (!breaksStatement(text)) return;
    const at = this.attributesStart();
    const before = this.tokens[at - 1];
    if (!before || before.kind === "mark") return;
    const begin = at === this.tokens.length ? from : this.tokens[at]!.from;
    if (!breaksAcrossLine(this.text.slice(before.to, begin))) return;
    if (at === this.tokens.length) {
      this.push("break", from, from + luauNameAtStart(text)!.length);
      return;
    }
    this.tokens.splice(at, 0, { kind: "break", text: "", from: begin, to: begin, location: this.location(begin, begin), source: this.source });
  }

  private attributesStart(): number {
    const tokens = this.tokens;
    let at = tokens.length;
    for (;;) {
      const last = tokens[at - 1];
      if (!last) return at;
      if (last.kind === "attribute" && last.text !== "@") {
        at--;
        continue;
      }
      if (last.kind !== "symbol" || last.text !== "]") return at;
      let depth = 0;
      let open = at - 1;
      for (; open >= 0; open--) {
        const token = tokens[open]!;
        if (token.kind === "symbol" && token.text === "]") depth++;
        else if (((token.kind === "symbol" && token.text === "[") || token.kind === "attributeOpen") && --depth === 0) break;
      }
      if (open < 0 || tokens[open]!.kind !== "attributeOpen") return at;
      at = open;
    }
  }

  private markKeyword(kind: TokenKind, node: SyntaxNodeLike, keyword: string): void {
    const text = this.text.slice(node.from, node.to);
    const at = text.indexOf(keyword);
    if (at < 0) return;
    this.push(kind, node.from + at, node.from + at + keyword.length);
  }

  private readFunctionDefinition(node: SyntaxNodeLike): void {
    const content = findChildByName(node, "LuauFunctionDefinition_content");
    const headerEnd =
      content && (findChildByName(content, "LuauFunctionHeaderLineBreak") ?? findChildByName(content, "LuauFunctionBody"));
    let listAt: number | undefined;
    if (content && headerEnd && !findChildByName(content, "LuauFunctionParameters")) {
      let last = headerEnd.prevSibling;
      while (last && NEUTRAL.test(last.name)) last = last.prevSibling;
      let name = last;
      while (name && (NEUTRAL.test(name.name) || COMMENT.test(name.name))) name = name.prevSibling;
      const named = name !== null && !/[.:]\s*$/.test(this.text.slice(name.from, name.to));
      if (last && named) {
        const line = this.index.lineAt(Math.max(last.from, last.to - 1));
        if (COMMENT.test(last.name)) {
          if (this.index.lineAt(last.from) === line) listAt = last.from;
        } else if (!this.text.slice(last.to, this.index.lineEnd(line)).trim()) {
          listAt = last.to;
        }
      }
    }
    if (listAt === undefined) {
      this.readChildren(node);
      return;
    }
    const at = listAt;
    this.readChildren(node, (child) => {
      if (child.name !== "LuauFunctionDefinition_content") return false;
      this.readChildren(child, (part) => {
        if (part.name === headerEnd?.name) {
          this.synthetic("symbol", "(", at);
          this.synthetic("symbol", ")", at);
        }
        return false;
      });
      return true;
    });
  }

  private comment(node: SyntaxNodeLike): void {
    if (isUnfinishedLongComment(node, this.text)) {
      this.push("unfinishedComment", node.from, node.to);
      return;
    }
    if (!LINE_COMMENT.test(node.name)) return;
    const [from, to] = trimmedRange(this.text, node.from, node.to);
    const content = hotCommentContent(this.text.slice(from, to));
    if (content === undefined) return;
    this.hotcomments.push({
      header: this.tokens.length === 0,
      location: this.location(from, to),
      content: byteString(utf8Encoder.encode(content.trimEnd())),
    });
  }

  lex(from: number, to: number, openInterpolations: readonly number[] = []): void {
    this.interpBraces = [...openInterpolations];
    let i = from;
    while (i < to) i = this.lexOne(i, to);
  }

  private lexQuotedString(i: number, to: number, quote: string): number {
    const text = this.text;
    let end = i + 1;
    while (end < to && text[end] !== quote && text[end] !== "\n") {
      if (text[end] !== "\\") end++;
      else if (text[end + 1] === "z") {
        end += 2;
        while (end < to && /[ \t-\r]/.test(text[end]!)) end++;
      } else if (text.startsWith("\r\n", end + 1)) end += 3;
      else end += 2;
    }
    end = Math.min(to, text[end] === quote ? end + 1 : end);
    this.push("string", i, end);
    return end;
  }

  private lexWordOrSymbol(i: number, to: number): number {
    const text = this.text;
    const name = luauNameAtStart(text.slice(i, to));
    if (name) {
      this.push(KEYWORDS.has(name) ? "keyword" : "name", i, i + name.length);
      return i + name.length;
    }
    const number = /^(?:0[xXbB][0-9A-Za-z_]*|(?:[0-9][0-9_]*\.?[0-9_]*|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9_]*)?[0-9A-Za-z_]*)/.exec(text.slice(i, to));
    if (number && /^\.?[0-9]/.test(text.slice(i, i + 2))) {
      this.push("number", i, i + number[0].length);
      return i + number[0].length;
    }
    const symbol = SYMBOLS.find((s) => text.startsWith(s, i) && i + s.length <= to);
    if (symbol) {
      this.push("symbol", i, i + symbol.length);
      return i + symbol.length;
    }
    const code = text.codePointAt(i)!;
    const length = code > 0xffff ? 2 : 1;
    this.push("unknown", i, i + length);
    return i + length;
  }

  lexOne(i: number, to: number): number {
    const text = this.text;
    const ch = text[i]!;
    if (/\s/.test(ch)) return i + 1;
    const comment = commentAt(text, i, to);
    if (comment) return comment.to;
    const long = /^\[(=*)\[/.exec(text.slice(i, i + 64));
    if (long) {
      const close = text.indexOf(`]${long[1]}]`, i + long[0].length);
      const end = close < 0 || close >= to ? to : close + long[1]!.length + 2;
      this.push("rawstring", i, end);
      return end;
    }
    const braces = this.interpBraces;
    if (ch === "{" && braces.length > 0) braces[braces.length - 1]!++;
    if (ch === "}" && braces.length > 0) {
      if (braces[braces.length - 1]! > 0) braces[braces.length - 1]!--;
      else {
        braces.pop();
        return this.interpSection(i, to);
      }
    }
    if (ch === "`") {
      const { end, opens } = sectionEnd(text, i, to);
      if (opens) return this.interpSection(i, to);
      this.push("string", i, end);
      return end;
    }
    if (ch === '"' || ch === "'") return this.lexQuotedString(i, to, ch);
    return this.lexWordOrSymbol(i, to);
  }

  private interpSection(i: number, to: number): number {
    const { end, opens, finished } = sectionEnd(this.text, i, to);
    this.push("interp", i, end);
    const token = this.tokens[this.tokens.length - 1]!;
    token.section = true;
    if (!finished) token.broken = true;
    if (opens) this.interpBraces.push(0);
    return end;
  }
}
