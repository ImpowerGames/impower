import {
  AstAttr,
  AstAttrType,
  AstExpr,
  AstExprError,
  AstLocal,
  AstStat,
  AstStatError,
  AstType,
  AstTypeError,
} from "../luau/Ast";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import type { Reported } from "../../types/diagnosticTypes";
import { ALTERNATOR_CANDIDATES } from "../../syntax/alternators";
import { isBlankOrComment, opensSlashBlockComment } from "../../syntax/codeComments";
import { Location, Position } from "../luau/Location";
import {
  deprecatedArgsErrors,
  describe,
  describeKind,
  firstLexeme,
  quotedValue,
  rawValue,
} from "./luauLexUtils";
import {
  ATTRIBUTES,
  AWAITS_VALUE,
  CLOSERS,
  ERROR_LIMIT,
  FatalReadError,
  OPENERS,
  RECURSION_LIMIT,
  SPARKDOWN_TOKENS,
  type ArmReading,
  type Binding,
  type FunctionState,
  type LuauStatementSource,
  type LuauSyntaxError,
  type MalformedConstruct,
  type OpenBlock,
  type ScopeListener,
  type ReadContext,
  type StatementSpan,
  type Token,
  type TreeNodeRef,
} from "./luauReadTypes";
import type { LuauTokenizer } from "./LuauTokenizer";
import { interpLexemes } from "./readLuauStrings";
import diagnostics from "../../syntax/luauSyntax.diagnostics.ts";

export class LuauParserState {
  pos = 0;
  readonly errors: LuauSyntaxError[] = [];
  readonly sourceDependencies = new Set<string>();
  readonly functionStack: FunctionState[];
  readonly localMap: Map<string, AstLocal | undefined>;
  readonly localStack: AstLocal[];
  eof: Token;
  blockDepth = 0;
  recursionCounter = 0;
  recursionContext = "block";
  typeFunctionDepth = 0;
  returnFunction?: FunctionState;
  sparkdownDepth = 0;
  stringError = false;
  pastChunkEnd: Location | undefined;
  readonly blocks: OpenBlock[] = [];
  closedBlock: OpenBlock | undefined;
  readonly luauClosed = new Set<Token>();
  attributeListDepth = 0;
  reports = 0;
  errorPos = -1;
  errorLine = -1;
  expectedPos = -1;
  skippedPos = -1;
  valuePos = -1;
  statementState: { begin: Position; hasError: boolean; startsAtError: boolean } | undefined;
  followerStart: Position | undefined;
  statementErrorBegin: Position | undefined;
  readonly abandonedClosers: { text: string }[] = [];
  private readonly recoveryStops: string[] = [];
  private lastWritten: Location | undefined;
  endMismatchSuspect: Token | undefined;
  readonly statementSpans: StatementSpan[][] = [];
  readonly errorsAtUnread = new Set<number>();
  readonly malformedNamesRead = new Set<number>();
  readonly unreadStatements: { from: number; to: number }[] = [];

  scopes?: ScopeListener;
  armTokenizer?: () => LuauTokenizer;
  armReading: ArmReading = "children";
  private readonly scopesBefore: number | undefined;
  private readonly localsBefore: number;

  recordDepth = -1;
  storyFunctions = 1;
  eofOnNextLine = false;
  readonly statements: { statement: AstStat; from: number; first: number; end: number; errorsFrom: number }[] = [];
  readonly unitTokens: readonly Token[];

  constructor(
    public tokens: Token[],
    public readonly ctx: ReadContext,
    public previous: Location,
    eofAt?: Position,
    outer?: LuauParserState,
  ) {
    const around = outer?.currentFunction();
    this.functionStack = [
      ...(outer?.functionStack.slice(0, -1) ?? []),
      { vararg: around?.vararg ?? true, luau: around?.luau, loopDepth: 0, isArm: outer !== undefined },
    ];
    this.localMap = outer?.localMap ?? new Map();
    this.localStack = outer?.localStack ?? [];
    this.localsBefore = this.localStack.length;
    this.scopes = outer?.scopes;
    this.scopesBefore = this.scopes?.depth;
    this.armTokenizer = outer?.armTokenizer;
    if (outer) this.armReading = outer.armReading === "children" ? "children" : "beside";
    if (outer) this.storyFunctions = outer.functionStack.length;
    const last = tokens[tokens.length - 1];
    const end = eofAt ?? (last ? last.location.end : previous.end);
    this.eof = { kind: "eof", text: "", from: last?.to ?? 0, to: last?.to ?? 0, location: new Location(end, end), source: -1 };
    this.unitTokens = tokens;
  }

  readsArms(): boolean {
    return this.armReading !== "besideInFunctions" || this.functionStack.length > this.storyFunctions;
  }

  isOutsideLoop(): boolean {
    const { loopDepth, isArm } = this.currentFunction();
    return loopDepth === 0 && !isArm;
  }

  within(tokens: Token[], eofAt?: Position): LuauParserState {
    const begin = tokens[0]?.location.begin ?? this.current().location.begin;
    return new LuauParserState(tokens, this.ctx, new Location(begin, begin), eofAt, this);
  }

  statementSources(nodes: readonly TreeNodeRef[]): LuauStatementSource[] {
    return this.statements.map(({ statement, from, first, end, errorsFrom }) => {
      const seen = new Set<number>();
      for (let i = first; i < end; i++) {
        const source = this.unitTokens[i]?.source ?? -1;
        if (source >= 0) seen.add(source);
      }
      return { statement, from, nodes: [...seen].sort((a, b) => a - b).map((i) => nodes[i]!), errorsFrom };
    });
  }

  current(): Token {
    return this.tokens[this.pos] ?? this.eof;
  }

  rejected(): Token {
    const lexemes = interpLexemes(this, this.current());
    if (lexemes) this.tokens.splice(this.pos, 1, ...lexemes);
    return this.current();
  }

  lookahead(): Token {
    return this.tokens[this.pos + 1] ?? this.eof;
  }

  next(): void {
    const token = this.tokens[this.pos];
    if (token) {
      if (token.malformedName && !this.malformedNamesRead.has(token.from)) {
        this.malformedNamesRead.add(token.from);
        this.report(token.malformedName.location, report(diagnostics["invalid-at-in-name"], { name: token.malformedName.text }));
      }
      this.previous = token.location;
      this.pos++;
    }
  }

  previousLocation(): Location {
    return this.previous;
  }

  recordSourceDependency(from: number, to: number): void {
    this.sourceDependencies.add(
      JSON.stringify([this.ctx.index.position(from), this.ctx.index.position(to), this.ctx.text.slice(from, to)]),
    );
  }

  is(text: string, token = this.current()): boolean {
    return (token.kind === "symbol" || token.kind === "keyword") && token.text === text;
  }

  isName(token = this.current()): boolean {
    return token.kind === "name";
  }

  isAttribute(): boolean {
    const kind = this.current().kind;
    return kind === "attribute" || kind === "attributeOpen";
  }

  charArray(token: Token): string | undefined {
    if (token.kind === "rawstring") return rawValue(token.text);
    return quotedValue(token.text.slice(1, token.text.length - 1));
  }

  locationOf(from: number, to: number): Location {
    return new Location(this.ctx.index.position(from), this.ctx.index.position(to));
  }

  withTokens<T>(tokens: Token[], end: Location, endAt: number, read: () => T): T {
    const saved = { tokens: this.tokens, pos: this.pos, previous: this.previous, eof: this.eof };
    this.tokens = tokens;
    this.pos = 0;
    this.eof = { kind: "eof", text: "", from: endAt, to: endAt, location: end, source: -1 };
    try {
      return read();
    } finally {
      this.tokens = saved.tokens;
      this.pos = saved.pos;
      this.previous = saved.previous;
      this.eof = saved.eof;
    }
  }

  private resolveMalformed(explicit: MalformedConstruct | undefined, boundedStoryEnd: boolean): MalformedConstruct | undefined {
    if (explicit) return explicit;
    if (this.attributeListDepth > 0) return "attribute";
    const cur = this.current();
    if ((boundedStoryEnd && cur.loopHeaderEnd) || cur.loopHeader) return "statement";
    if (cur.methodColon) return "expression";
    return undefined;
  }

  private isAtSparkdownToken(boundedStoryEnd: boolean, malformed: MalformedConstruct | undefined): boolean {
    if (boundedStoryEnd || malformed === "attribute" || this.isAtAlternator()) return false;
    const cur = this.current();
    if (!SPARKDOWN_TOKENS.has(cur.kind) && !(cur.story && cur.kind === "keyword")) return false;
    return !(cur.story && (malformed === "type" || malformed === "annotation"));
  }

  private isAtAlternator(): boolean {
    const { kind, node } = this.current();
    return kind === "sparkdown" && node !== undefined && ALTERNATOR_CANDIDATES.has(node.name);
  }

  private isPlacedAtAlternator(location: Location): boolean {
    return this.isAtAlternator() && location.begin.equals(this.current().location.begin);
  }

  private reportedLocation(location: Location): Location {
    const at = this.current();
    return this.isAtAlternator() && location.equals(at.location) ? this.locationOf(at.from, at.from + firstLexeme(at).length) : location;
  }

  private annotateReportedError(
    error: LuauSyntaxError,
    location: Location,
    errorPos: number,
    aboutRead: boolean,
    malformed: MalformedConstruct | undefined,
  ): void {
    const follows = this.followerStart !== undefined && location.begin.equals(this.followerStart);
    const statement = this.statementState;
    if (statement && !statement.hasError) {
      statement.hasError = true;
      statement.startsAtError = location.begin.equals(statement.begin);
    }
    const recovering = statement?.startsAtError === true && location.begin.gt(statement.begin);
    const consequence = recovering || (this.statementErrorBegin !== undefined && !location.begin.gt(this.statementErrorBegin));
    const cur = this.current();
    const boundedStoryEnd = (!this.currentFunction().luau || cur.unclosedEnd === true) && cur.kind === "break" && cur.authoredEnd === true;
    const resolvedMalformed = this.resolveMalformed(malformed, boundedStoryEnd);
    const sparkdownOwned = this.sparkdownDepth > 0 && resolvedMalformed !== "attribute";
    const atSparkdown = this.isAtSparkdownToken(boundedStoryEnd, resolvedMalformed);
    if (resolvedMalformed && !follows && !consequence && !sparkdownOwned && !atSparkdown && !this.atAbandonedCloser()) {
      error.malformed = resolvedMalformed;
      this.statementErrorBegin = location.begin;
    }
    if (this.stringError) error.ofString = true;
    else if (atSparkdown) error.sparkdown = true;
    if (this.isPlacedAtAlternator(location)) error.atAlternator = true;
    if (this.pastChunkEnd) error.pastChunkEnd = this.pastChunkEnd;
    const before = this.tokens[errorPos - 1];
    if (!aboutRead && before && AWAITS_VALUE.has(before.text)) error.awaiting = before.location;
  }

  report(written: Location, worded: string | Reported, malformed?: MalformedConstruct): void {
    const location = this.reportedLocation(written);
    this.reports++;
    const aboutRead = !location.begin.equals(location.end) && !location.end.gt(this.previousLocation().end) && this.pos > 0;
    const errorPos = aboutRead ? this.pos - 1 : this.pos;
    if (errorPos >= this.errorPos) {
      this.errorPos = errorPos;
      this.errorLine = location.end.line;
    }
    const last = this.errors[this.errors.length - 1];
    if (last && (last.location.equals(location) || this.lastWritten?.equals(written))) return;
    if (this.stopsAtSlashComment()) return;
    this.lastWritten = written;
    const error: LuauSyntaxError = typeof worded === "string" ? { location, message: worded } : { location, message: worded.message.value, report: worded };
    this.annotateReportedError(error, location, errorPos, aboutRead, malformed);
    if (this.tokens[errorPos]?.unread) this.errorsAtUnread.add(this.errors.length);
    this.errors.push(error);
    if (this.errors.length >= ERROR_LIMIT) throw new FatalReadError(location, `Reached error limit (${ERROR_LIMIT})`);
  }

  private stopsAtSlashComment(): boolean {
    const { kind, text } = this.current();
    return kind === "unfinishedComment" && opensSlashBlockComment(text);
  }

  atAbandonedCloser(): boolean {
    const current = this.current();
    return current.kind === "symbol" && this.abandonedClosers.some((closer) => closer.text === current.text);
  }

  markUnreadErrors(span: StatementSpan, recovery: boolean): boolean {
    const nested = this.statementSpans.pop() ?? [];
    let unread = recovery;
    const own = (e: number) => !nested.some((inner) => inner.errorsFrom <= e && e < inner.errorsTo);
    for (let e = span.errorsFrom; e < span.errorsTo && !unread; e++) if (this.errorsAtUnread.has(e) && own(e)) unread = true;
    let n = 0;
    for (let i = span.first; i < span.end && !unread; i++) {
      while (n < nested.length && (nested[n]!.tokens !== span.tokens || nested[n]!.end <= i)) n++;
      const inner = nested[n];
      if (inner && inner.first <= i) {
        i = inner.end - 1;
        continue;
      }
      if (span.tokens[i]?.unread) unread = true;
    }
    const last = span.tokens[span.end - 1];
    const after = span.tokens[span.end];
    if (after?.unread && last && after.location.begin.line === last.location.end.line) unread = true;
    if (unread) {
      for (let e = span.errorsFrom; e < span.errorsTo; e++) if (own(e)) this.errors[e]!.unread = true;
      const first = span.tokens[span.first];
      if (first && last) this.unreadStatements.push({ from: first.from, to: last.to });
    }
    this.statementSpans[this.statementSpans.length - 1]?.push(span);
    return unread;
  }

  incrementRecursionCounter(context: string): void {
    this.recursionCounter++;
    this.recursionContext = context;
    if (this.recursionCounter > RECURSION_LIMIT) {
      throw new FatalReadError(this.current().location, `Exceeded allowed recursion depth; simplify your ${context} to make the code compile`);
    }
  }

  fatalError(caught: unknown): LuauSyntaxError {
    this.dropLocals(this.localsBefore);
    if (this.scopesBefore !== undefined) this.scopes?.unwind(this.scopesBefore, this.current());
    if (caught instanceof FatalReadError) return { location: caught.location, message: caught.message };
    const stackExhausted = caught instanceof RangeError || (caught instanceof Error && caught.name === "InternalError");
    if (!stackExhausted) throw caught;
    return { location: this.current().location, message: `Exceeded allowed recursion depth; simplify your ${this.recursionContext} to make the code compile` };
  }

  reportExprError(location: Location, expressions: AstExpr[], worded: string | Reported, malformed?: MalformedConstruct): AstExprError {
    this.report(location, worded, malformed);
    return new AstExprError(location, expressions, this.errors.length - 1);
  }

  reportStringError(location: Location, expressions: AstExpr[], worded: string | Reported, malformed?: MalformedConstruct): AstExprError {
    this.stringError = true;
    try {
      return this.reportExprError(location, expressions, worded, malformed);
    } finally {
      this.stringError = false;
    }
  }

  reportStatError(location: Location, expressions: AstExpr[], statements: AstStat[], message: string, malformed?: MalformedConstruct): AstStatError {
    this.report(location, message, malformed);
    return new AstStatError(location, expressions, statements, this.errors.length - 1);
  }

  reportMissingAttributedFunction(message: string): AstStatError {
    const reported = this.errors.length;
    const stat = this.reportStatError(this.current().location, [], [], message, "attribute");
    const error = this.errors[reported];
    if (error) error.missingAttributedFunction = true;
    return stat;
  }

  reportTypeError(location: Location, types: AstType[], message: string, malformed?: MalformedConstruct): AstTypeError {
    this.report(location, message, malformed);
    return new AstTypeError(location, types, false, this.errors.length - 1);
  }

  validateAttribute(loc: Location, name: string, attributes: AstAttr[], args: AstExpr[]): AstAttrType | undefined {
    const type = ATTRIBUTES.get(name);
    if (type === undefined) {
      this.report(loc, name.length === 0 ? "Attribute name is missing" : `Invalid attribute '@${name}'`, "attribute");
      return undefined;
    }
    for (const attr of attributes) if (attr.type === type) this.report(loc, `Cannot duplicate attribute '@${name}'`, "attribute");
    if (type === AstAttrType.Deprecated) for (const [errorLoc, message] of deprecatedArgsErrors(loc, args)) this.report(errorLoc, message, "attribute");
    return type;
  }

  expectAndConsume(text: string, context?: string, malformed?: MalformedConstruct): boolean {
    if (this.is(text)) {
      this.nextExpected();
      return true;
    }
    this.expectAndConsumeFail(text, context, malformed);
    if (this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
    }
    return false;
  }

  expectLoopDo(loop: "for loop" | "while loop", keyword: Token): boolean {
    const at = this.current();
    const location = this.reportedLocation(at.location);
    if (this.expectAndConsume("do", loop)) return true;
    const error = this.errors[this.errors.length - 1];
    if (error?.location.equals(location)) {
      delete error.sparkdown;
      const to = at.kind === "sparkdown" ? at.from + firstLexeme(at).length : at.to;
      error.missingDo = { loop: keyword.from, from: at.from, to };
      if (at.kind === "sparkdown" || (at.kind === "break" && at.text)) {
        error.location = new Location(this.ctx.index.position(at.from), this.ctx.index.position(to));
        error.message = error.message.replace(/<eof>$/, () => `'${at.text}'`);
      }
    }
    return false;
  }

  nextExpected(): void {
    this.expectedPos = this.pos;
    this.next();
  }

  standsAtError(): boolean {
    if (this.errorPos < 0) return false;
    const at = this.errorPos === this.pos || this.errorPos === this.skippedPos || (this.errorPos === this.pos - 1 && this.expectedPos !== this.errorPos);
    return at && this.tokens[this.errorPos]?.text !== ";";
  }

  isAnnotationColon(): boolean {
    if (!this.is("::")) return false;
    const before = this.tokens[this.pos - 1];
    if (!before) return false;
    return before.kind === "name" || this.is(")", before) || this.is("local", before) || before.kind === "store";
  }

  expectAndConsumeFail(text: string, context?: string, malformed?: MalformedConstruct): void {
    const got = describe(this.rejected());
    const message = context !== undefined ? `Expected '${text}' when parsing ${context}, got ${got}` : `Expected '${text}', got ${got}`;
    this.report(this.current().location, message, malformed ?? (this.isAnnotationColon() ? "annotation" : undefined));
  }

  stoppingRecoveryAt<T>(text: string, read: () => T): T {
    this.recoveryStops.push(text);
    try {
      return read();
    } finally {
      this.recoveryStops.pop();
    }
  }

  private stopsRecovery(closer: string): boolean {
    if (this.is("end")) return true;
    return this.recoveryStops.some((text) => this.is(text)) && !(this.is("=") && this.closesOnThisLine(closer));
  }

  private closesOnThisLine(closer: string): boolean {
    const { line } = this.current().location.begin;
    let open = 0;
    for (let i = this.pos; i < this.tokens.length; i++) {
      const token = this.tokens[i]!;
      if (token.location.begin.line !== line || token.unclosedEnd || this.is("end", token)) return false;
      if (token.kind !== "symbol") continue;
      if (OPENERS.has(token.text)) open++;
      else if (CLOSERS.has(token.text) && --open < 0) return token.text === closer;
    }
    return false;
  }

  expectMatchAndConsume(text: string, begin: Token, searchForMissing = false, construct?: MalformedConstruct): boolean {
    if (this.is(text)) {
      this.nextExpected();
      return true;
    }
    this.expectMatchAndConsumeFail(text, begin, "", construct);
    if (searchForMissing) {
      const line = this.previousLocation().end.line;
      while (this.current().kind !== "eof" && !this.current().unclosedEnd && this.current().location.begin.line === line && !this.is(text) && !this.stopsRecovery(text)) this.next();
      if (this.is(text)) {
        this.nextExpected();
        return true;
      }
    } else if (!this.current().unclosedEnd && this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
      return true;
    }
    if (CLOSERS.has(text)) this.abandonedClosers.push({ text });
    return false;
  }

  expectMatchAndConsumeFail(text: string, begin: Token, extra = "", construct?: MalformedConstruct): void {
    const location = this.rejected().location;
    const got = `${describe(this.current())}${extra}`;
    const open = begin.kind === "chooseThen" || begin.kind === "choose" ? "choose" : begin.text;
    const boundedDelimiter = CLOSERS.has(text) && begin.from < begin.to && begin.authoredIsland !== undefined && !this.currentFunction().luau;
    const malformed = construct ?? (this.isAnnotationColon() ? "annotation" : boundedDelimiter ? "expression" : undefined);
    const line = this.endOfInputOnNextLine() ? location.begin.line + 1 : location.begin.line;
    const message =
      line === begin.location.begin.line
        ? `Expected '${text}' (to close '${open}' at column ${begin.location.begin.column + 1}), got ${got}`
        : `Expected '${text}' (to close '${open}' at line ${begin.location.begin.line + 1}), got ${got}`;
    const reported = this.errors.length;
    this.report(location, message, malformed);
    if (this.errors.length > reported && begin.from < begin.to) this.errors[reported]!.opener = begin.location;
  }

  endOfInputOnNextLine(): boolean {
    const at = this.current();
    if (at.kind !== "eof" && !at.storyStatementEnd) return false;
    if (at.kind === "eof" && this.eofOnNextLine) return true;
    const lineEnd = this.ctx.text.indexOf("\n", at.to);
    return lineEnd >= 0 && isBlankOrComment(this.ctx.text.slice(at.to, lineEnd));
  }

  writtenOpener(begin: Token | undefined): boolean {
    return begin !== undefined && (begin.from < begin.to || begin.written === true);
  }

  luauBlockFrom(at: number): number {
    for (; at >= 0 && this.writtenOpener(this.blocks[at]!.begin); at--) if (!this.blocks[at]!.ended) return at;
    return -1;
  }

  stopAtChunkEnd(): void {
    const token = this.rejected();
    this.report(token.location, `Expected <eof>, got ${describe(token)}`, "statement");
    this.pastChunkEnd = token.location;
    for (const block of this.blocks) block.ended = false;
  }

  closeWrittenBlock(closed: OpenBlock | undefined): void {
    if (!closed?.ended || this.luauClosed.has(this.current())) return;
    for (let at = this.blocks.length - 1; ; ) {
      const index = this.luauBlockFrom(at);
      if (index < 0) {
        if (this.current().kind !== "eof") this.stopAtChunkEnd();
        return;
      }
      const block = this.blocks[index]!;
      const begin = block.begin!;
      const closer = begin.text === "repeat" ? "until" : "end";
      block.ended = true;
      if (this.is(closer) || (begin.text === "then" && (this.is("else") || this.is("elseif")))) {
        if (this.is(closer)) this.noteEndMismatchSuspect(begin);
        this.luauClosed.add(this.current());
        return;
      }
      this.expectMatchAndConsumeFail(closer, begin, this.endMismatchSuggestion(begin));
      if (this.is(closer, this.lookahead())) {
        this.luauClosed.add(this.current());
        this.luauClosed.add(this.lookahead());
        return;
      }
      at = index - 1;
    }
  }

  closedBlockOf(begin: Token): OpenBlock | undefined {
    return this.closedBlock?.begin === begin ? this.closedBlock : undefined;
  }

  endMismatchSuggestion(begin: Token): string {
    const suspect = this.endMismatchSuspect;
    return suspect && suspect.location.begin.line > begin.location.begin.line
      ? `; did you forget to close ${describeKind(suspect)} at line ${suspect.location.begin.line + 1}?`
      : "";
  }

  noteEndMismatchSuspect(begin: Token): void {
    const at = this.current().location.begin;
    const opened = begin.location.begin;
    if (begin.from < begin.to && at.line !== opened.line && at.column !== opened.column && (this.endMismatchSuspect?.location.begin.line ?? 0) < opened.line) {
      this.endMismatchSuspect = begin;
    }
  }

  expectMatchEndAndConsume(text: string, begin: Token): boolean {
    if (this.is(text)) {
      const closed = this.closedBlockOf(begin);
      if (closed?.ended) this.closeWrittenBlock(closed);
      else if (!this.luauClosed.has(this.current())) this.noteEndMismatchSuspect(begin);
      this.nextExpected();
      return true;
    }
    const misplacedElseBranch =
      begin.authoredIsland !== undefined &&
      !this.currentFunction().luau &&
      begin.from < begin.to &&
      begin.text === "else" &&
      (this.is("else") || this.is("elseif")) &&
      this.current().from < this.current().to;
    const closed = this.closedBlockOf(begin);
    if (closed?.ended) {
      this.closeWrittenBlock(closed);
      return false;
    }
    if (!this.writtenOpener(begin) && this.current().kind === "keyword" && this.blockFollow(this.current())) {
      this.report(this.rejected().location, `Expected <eof>, got ${describe(this.current())}`, "statement");
    } else {
      this.expectMatchAndConsumeFail(text, begin, this.endMismatchSuggestion(begin), misplacedElseBranch ? "statement" : undefined);
    }
    if (this.current().kind === "unfinishedComment") {
      this.next();
      return false;
    }
    if (!this.current().unclosedEnd && this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
      return true;
    }
    return false;
  }

  currentFunction(): FunctionState {
    return this.functionStack[this.functionStack.length - 1]!;
  }

  pushLocal(binding: Binding): AstLocal {
    const name = binding.name;
    const local = new AstLocal(
      name.name,
      name.location,
      this.localMap.get(name.name),
      this.functionStack.length - 1,
      this.currentFunction().loopDepth,
      binding.annotation,
      binding.isConst,
    );
    this.localMap.set(name.name, local);
    this.localStack.push(local);
    if (!binding.isConst) this.bodyScopes()?.declared(name, this.previousLocation().end);
    return local;
  }

  bodyScopes(): ScopeListener | undefined {
    return this.functionStack.length === 1 ? this.scopes : undefined;
  }

  saveLocals(): number {
    this.bodyScopes()?.opened();
    return this.localStack.length;
  }

  restoreLocals(offset: number, at?: number): void {
    this.dropLocals(offset);
    this.bodyScopes()?.closed(at === undefined ? this.current() : this.markAt(at));
  }

  private dropLocals(offset: number): void {
    for (let i = this.localStack.length; i > offset; --i) {
      const l = this.localStack[i - 1]!;
      this.localMap.set(l.name, l.shadow);
    }
    this.localStack.length = offset;
  }

  private markAt(at: number): Token {
    return { kind: "break", text: "", from: at, to: at, location: this.locationOf(at, at), source: -1 };
  }

  endsIslandBlock(begin: Token | undefined): boolean {
    const current = this.current();
    return current.kind === "break" && current.unclosedEnd === true && begin?.authoredIsland === current.from;
  }

  blockFollow(token: Token): boolean {
    if (token.kind === "eof" || token.kind === "unfinishedComment" || token.kind === "chooseThen" || token.kind === "chooseEnd") return true;
    return token.kind === "keyword" && (token.text === "else" || token.text === "elseif" || token.text === "end" || token.text === "until");
  }
}
