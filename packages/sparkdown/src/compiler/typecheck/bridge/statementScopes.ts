import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { ALTERNATOR_CANDIDATES } from "../../syntax/alternators";
import { findExplicitChild, isExplicitRuleName, luauNameAtStart } from "../../syntax/ruleNames";
import { Location, type Position } from "../luau/Location";
import { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import { isSparkdownExpression, LUAU_STATEMENTS, STORY_ALTERNATORS } from "./LuauUnitNodes";
import type { LineIndex } from "./luauLexUtils";
import { BLOCK_CLOSERS, type Name, type ScopeListener, type Token } from "./luauReadTypes";
import { parseLoneExpression } from "./readLuauExpressions";
import { parseChunk } from "./readLuauStatements";

const LOOP_OPENERS: ReadonlySet<string> = new Set(["for", "while"]);
const DECLARING_KEYWORDS: ReadonlySet<string> = new Set(["local", "for"]);

export interface ChooseEntry<P> {
  kind: "choose";
  to: number;
  choices: number[];
  thenAt: number | undefined;
  bodies: ScopeEntry<P>[][];
  gather: ScopeEntry<P>[];
}

interface BlockEntry<P> {
  kind: "block";
  to: number;
  awaitsCondition: boolean;
  entries: ScopeEntry<P>[];
}

export type ScopeEntry<P> =
  | { kind: "local"; name: string; at: number; visibleFrom: number }
  | BlockEntry<P>
  | ChooseEntry<P>
  | { kind: "arms"; to: number; entries: ScopeEntry<P>[] }
  | { kind: "statement"; at: number; part: P };

export interface ClosureRead {
  name: string;
  at: number;
}

export interface StatementScopes<P> {
  entries: ScopeEntry<P>[];
  closureReads: ClosureRead[];
}

export function isAlternator(node: SyntaxNodeLike): boolean {
  return STORY_ALTERNATORS.has(node.name) || (ALTERNATOR_CANDIDATES.has(node.name) && isSparkdownExpression(node));
}

function firstWord(node: SyntaxNodeLike, text: string): string | undefined {
  let from = node.from;
  while (from < node.to && /\s/.test(text[from]!)) from++;
  return luauNameAtStart(text.slice(from, Math.min(node.to, from + 16)));
}

function isFunctionValue(node: SyntaxNodeLike): boolean {
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  const content = findExplicitChild(node, `${node.name}_content`);
  return !content || !findExplicitChild(content, "LuauFunctionDeclarationName");
}

function isOwnStatement(node: SyntaxNodeLike, text: string): boolean {
  return LUAU_STATEMENTS.has(node.name) && !BLOCK_CLOSERS.has(firstWord(node, text) ?? "") && !isFunctionValue(node);
}

class StatementTokenizer extends LuauTokenizer {
  readonly alternators: SyntaxNodeLike[] = [];
  declares = false;
  protected started = false;
  protected functionDepth = 0;

  constructor(
    text: string,
    index: LineIndex,
    protected readonly statement: SyntaxNodeLike,
  ) {
    super(text, index);
    this.islandCut = null;
  }

  override read(node: SyntaxNodeLike): void {
    if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) {
      this.readPart(node);
      return;
    }
    this.functionDepth++;
    this.readPart(node);
    this.functionDepth--;
  }

  protected readPart(node: SyntaxNodeLike): void {
    if (!this.started) {
      this.started = true;
      super.read(node);
    } else if (isExplicitRuleName(node.name, "Choice")) {
      this.push("choice", node.from, node.to, node);
    } else if (isAlternator(node)) {
      if (this.functionDepth === 0) this.alternators.push(node);
      super.read(node);
    } else if (this.holdsStatement(node)) {
      this.declares = true;
      this.push("statement", node.from, node.to, node);
    } else {
      super.read(node);
    }
  }

  override push(kind: Token["kind"], from: number, to: number, node?: SyntaxNodeLike): void {
    super.push(kind, from, to, node);
    const { text } = this.tokens[this.tokens.length - 1]!;
    if (kind === "keyword" ? DECLARING_KEYWORDS.has(text) : kind === "name" && text === "const") this.declares = true;
  }

  functionsWithin(node: SyntaxNodeLike, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
    if (isExplicitRuleName(node.name, "LuauFunctionDefinition")) {
      found.push(node);
      return found;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (!this.holdsStatement(child)) this.functionsWithin(child, found);
    }
    return found;
  }

  protected holdsStatement(node: SyntaxNodeLike): boolean {
    return isOwnStatement(node, this.text) && !this.continuesStatement(node);
  }

  protected override readStoryIsland(node: SyntaxNodeLike): void {
    this.readChildren(node);
  }

  protected continuesStatement(node: SyntaxNodeLike): boolean {
    let rule = node.parent;
    while (rule && rule.name.includes("_")) rule = rule.parent;
    const { statement } = this;
    if (!rule || rule.name !== statement.name || rule.from !== statement.from || rule.to !== statement.to) return false;
    if (isExplicitRuleName(statement.name, "LuauFunctionAttributes")) return true;
    const opener = this.tokens[0];
    return opener?.kind === "keyword" && LOOP_OPENERS.has(opener.text) && firstWord(node, this.text) === "do";
  }
}

interface OpenScope<P> {
  entries: ScopeEntry<P>[];
  entry?: BlockEntry<P> | ChooseEntry<P>;
}

class ScopeRecorder<P> implements ScopeListener {
  readonly entries: ScopeEntry<P>[] = [];
  protected readonly open: OpenScope<P>[] = [];

  constructor(
    protected readonly statement: SyntaxNodeLike,
    protected readonly index: LineIndex,
    protected readonly partOf: (node: SyntaxNodeLike) => P,
  ) {}

  opened(): void {
    if (this.open.length === 0) {
      this.open.push({ entries: this.entries });
      return;
    }
    const entry: BlockEntry<P> = { kind: "block", to: this.length, awaitsCondition: false, entries: [] };
    this.open.push({ entry, entries: entry.entries });
  }

  closed(at: Token): void {
    const scope = this.open.pop();
    if (!scope?.entry) return;
    scope.entry.to = this.placeOf(at);
    if (scope.entry.kind === "choose" || scope.entries.length > 0) this.add(scope.entry);
  }

  declared(name: Name, visibleFrom: Position): void {
    this.add({
      kind: "local",
      name: name.name,
      at: this.offsetOf(name.location.begin),
      visibleFrom: this.offsetOf(visibleFrom),
    });
  }

  chooseOpened(): void {
    const entry: ChooseEntry<P> = { kind: "choose", to: this.length, choices: [], thenAt: undefined, bodies: [[]], gather: [] };
    this.open.push({ entry, entries: entry.bodies[0]! });
  }

  chooseThen(at: Token): void {
    const scope = this.open[this.open.length - 1];
    if (scope?.entry?.kind !== "choose") return;
    scope.entry.thenAt = this.placeOf(at);
    scope.entries = scope.entry.gather;
  }

  held(token: Token): void {
    if (token.kind === "statement") {
      this.add({ kind: "statement", at: this.placeOf(token), part: this.partOf(token.node!) });
      return;
    }
    const scope = this.open[this.open.length - 1];
    if (scope?.entry?.kind !== "choose") return;
    scope.entry.choices.push(this.placeOf(token));
    scope.entries = [];
    scope.entry.bodies.push(scope.entries);
  }

  finish(end: Token): void {
    while (this.open.length > 0) this.closed(end);
  }

  protected get length(): number {
    return this.statement.to - this.statement.from;
  }

  protected add(entry: ScopeEntry<P>): void {
    (this.open[this.open.length - 1]?.entries ?? this.entries).push(entry);
  }

  protected placeOf(token: Token): number {
    return token.kind === "eof" ? this.length : token.from - this.statement.from;
  }

  protected offsetOf(position: Position): number {
    return this.index.starts[position.line]! + position.column - this.statement.from;
  }
}

function statementsWithin(node: SyntaxNodeLike, text: string, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isOwnStatement(child, text)) found.push(child);
    else if (!isFunctionValue(child)) statementsWithin(child, text, found);
  }
  return found;
}

export function readArmScopes<P>(
  alternator: SyntaxNodeLike,
  from: number,
  text: string,
  partOf: (node: SyntaxNodeLike) => P,
): ScopeEntry<P>[] {
  const entries = statementsWithin(alternator, text).map((node): ScopeEntry<P> => ({
    kind: "statement",
    at: node.from - from,
    part: partOf(node),
  }));
  return entries.length > 0 ? [{ kind: "arms", to: alternator.to - from, entries }] : [];
}

function readClosure(node: SyntaxNodeLike, origin: number, text: string, index: LineIndex): ClosureRead[] {
  const tokenizer = new LuauTokenizer(text, index);
  tokenizer.read(node);
  const { tokens } = tokenizer;
  if (tokens.length === 0) return [];
  const start = tokens[0]!.location.begin;
  const parser = new LuauParserState(tokens, { text, index }, new Location(start, start));
  const reads: ClosureRead[] = [];
  parser.enclosing = (name, { begin }) => {
    if (parser.functionStack.length > 1) reads.push({ name, at: index.starts[begin.line]! + begin.column - origin });
    return undefined;
  };
  try {
    if (isFunctionValue(node)) parseLoneExpression(parser);
    else parseChunk(parser);
  } catch (caught) {
    parser.fatalError(caught);
  }
  return reads;
}

export function holdsFunction(node: SyntaxNodeLike, text: string): boolean {
  return text.slice(node.from, node.to).includes("function");
}

export function readClosures(
  node: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  tokenizer = new StatementTokenizer(text, index, node),
): ClosureRead[] {
  if (!holdsFunction(node, text)) return [];
  return tokenizer.functionsWithin(node).flatMap((found) => readClosure(found, node.from, text, index));
}

export function readStatementScopes<P>(
  statement: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  partOf: (node: SyntaxNodeLike) => P,
): StatementScopes<P> {
  const tokenizer = new StatementTokenizer(text, index, statement);
  tokenizer.read(statement);
  const { tokens } = tokenizer;
  const closureReads = readClosures(statement, text, index, tokenizer);
  const arms = tokenizer.alternators.flatMap((node) => readArmScopes(node, statement.from, text, partOf));
  if (!tokenizer.declares) return { entries: arms, closureReads };
  const start = tokens[0]!.location.begin;
  const parser = new LuauParserState([...tokens], { text, index }, new Location(start, start));
  const recorder = new ScopeRecorder(statement, index, partOf);
  parser.scopes = recorder;
  try {
    parseChunk(parser);
  } catch (caught) {
    parser.fatalError(caught);
  }
  recorder.finish(parser.eof);
  const last = recorder.entries[recorder.entries.length - 1];
  const lastToken = tokens.findLast(({ kind }) => kind !== "break");
  if (last?.kind === "block" && lastToken?.kind === "keyword" && lastToken.text === "until") last.awaitsCondition = true;
  return { entries: [...arms, ...recorder.entries], closureReads };
}
