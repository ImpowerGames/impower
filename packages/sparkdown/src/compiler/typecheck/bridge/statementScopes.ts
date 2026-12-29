import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { ALTERNATOR_CANDIDATES } from "../../syntax/alternators";
import { findExplicitChild, isExplicitRuleName, luauNameAtStart, nodeNameSet } from "../../syntax/ruleNames";
import { Location, type Position } from "../luau/Location";
import { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import { isFunctionValue, isSparkdownExpression, LUAU_STATEMENTS, STORY_ALTERNATORS } from "./LuauUnitNodes";
import { findDescendant, isErrorNode, isNeutral, readsNoValueToken, type LineIndex } from "./luauLexUtils";
import { BLOCK_CLOSERS, type Name, type ScopeListener, type Token } from "./luauReadTypes";
import { parseChunk } from "./readLuauStatements";

const LOOP_OPENERS: ReadonlySet<string> = new Set(["for", "while"]);
const DECLARING_KEYWORDS: ReadonlySet<string> = new Set(["local", "for"]);

export interface PartWithOptions {
  holdsOptions?: true;
}

export interface MenuBody<P> {
  at: number;
  isOption: boolean;
  entries: ScopeEntry<P>[];
}

export interface ChooseEntry<P> {
  kind: "choose";
  to: number;
  thenAt: number | undefined;
  preamble: ScopeEntry<P>[];
  bodies: MenuBody<P>[];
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
  | { kind: "statement"; at: number; part: P; to?: number };

interface Span {
  from: number;
  to: number;
}

export interface SettledRun {
  from: number;
  last: number;
  statements: readonly Span[];
  labels: readonly Span[];
}

export interface KnownRun<P> extends SettledRun {
  statements: readonly (Span & { part: P })[];
}

export interface ArmFindings {
  labels: number[];
  hasOption: boolean;
}

export interface StatementScopes<P> extends ArmFindings {
  entries: ScopeEntry<P>[];
  settled: SettledRun[];
}

interface OpenRun extends SettledRun {
  to: number;
  statements: Span[];
  labels: Span[];
}

function isValueAlternator(node: SyntaxNodeLike): boolean {
  return ALTERNATOR_CANDIDATES.has(node.name) && isSparkdownExpression(node);
}

export function isAlternator(node: SyntaxNodeLike): boolean {
  return STORY_ALTERNATORS.has(node.name) || isValueAlternator(node);
}

function firstWord(node: SyntaxNodeLike, text: string): string | undefined {
  let from = node.from;
  while (from < node.to && /\s/.test(text[from]!)) from++;
  return luauNameAtStart(text.slice(from, Math.min(node.to, from + 16)));
}

function isOwnStatement(node: SyntaxNodeLike, text: string): boolean {
  return LUAU_STATEMENTS.has(node.name) && !BLOCK_CLOSERS.has(firstWord(node, text) ?? "") && !isFunctionValue(node);
}

const LABELED_HEADS = nodeNameSet(["Choice", "LuauSparkdownChooseThenClause"]);

function holdsLabel(node: SyntaxNodeLike): boolean {
  if (node.name === "LabelAnchor") return true;
  if (!LABELED_HEADS.has(node.name)) return false;
  const begin = findExplicitChild(node, `${node.name}_begin`);
  return !!begin && !!findDescendant(begin, "LabelDeclarationName");
}

export function isDialogue(node: SyntaxNodeLike): boolean {
  return !node.name.startsWith("Luau") && !isErrorNode(node);
}

function textAlternators(line: SyntaxNodeLike, text: string): SyntaxNodeLike[] {
  if (!text.slice(line.from, line.to).includes("{")) return [];
  const found: SyntaxNodeLike[] = [];
  const findWithin = (node: SyntaxNodeLike): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (isAlternator(child)) found.push(child);
      else findWithin(child);
    }
  };
  findWithin(line);
  return found;
}

function heldParts<P>(nodes: readonly SyntaxNodeLike[], from: number, partOf: (node: SyntaxNodeLike) => P): ScopeEntry<P>[] {
  return nodes.map((node) => ({ kind: "statement", at: node.from - from, part: partOf(node) }));
}

export function readTextScopes<P>(
  line: SyntaxNodeLike,
  from: number,
  text: string,
  partOf: (node: SyntaxNodeLike) => P,
): ScopeEntry<P>[] {
  return heldParts(textAlternators(line, text), from, partOf);
}

function readsNothing(node: SyntaxNodeLike, text: string): boolean {
  return isNeutral(node) ? readsNoValueToken(node, text) : isDialogue(node);
}

class StatementTokenizer<P> extends LuauTokenizer {
  readonly runs: OpenRun[] = [];
  readonly knownParts = new Map<number, P>();
  protected run: OpenRun | undefined;
  protected knownAt = 0;
  readonly storyAlternators: SyntaxNodeLike[] = [];
  readonly textAlternators: SyntaxNodeLike[] = [];
  declares = false;
  hasOption = false;
  protected started = false;
  protected functionDepth = 0;

  constructor(
    text: string,
    index: LineIndex,
    protected readonly statement: SyntaxNodeLike,
    readonly labels: number[],
    protected readonly known: readonly KnownRun<P>[] = [],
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

  override readChildren(node: SyntaxNodeLike, handle?: (child: SyntaxNodeLike) => boolean): void {
    this.run = undefined;
    super.readChildren(node, handle);
    this.run = undefined;
  }

  protected override skipSettled(parent: SyntaxNodeLike, child: SyntaxNodeLike): SyntaxNodeLike {
    const { known } = this;
    if (child.from < this.lexedTo) return child;
    while (this.knownAt < known.length && known[this.knownAt]!.last <= child.from) this.knownAt++;
    const run = known[this.knownAt];
    if (!run || child.from < run.from) return child;
    const next = (parent as Partial<SyntaxNode>).childAfter?.(run.last);
    if (!next || next.from <= child.from) return child;
    const settled = this.runAt(child.from);
    for (const { from, to, part } of run.statements) {
      if (from < child.from) continue;
      this.knownParts.set(from, part);
      this.pushStatement(settled, from, to);
    }
    for (const label of run.labels) {
      if (label.from < child.from) continue;
      settled.labels.push(label);
      this.labels.push(label.from);
    }
    settled.last = Math.min(run.last, next.from);
    settled.to = next.from;
    return next;
  }

  protected runAt(from: number): OpenRun {
    if (this.run?.to !== from) {
      this.run = { from, last: from, to: from, statements: [], labels: [] };
      this.runs.push(this.run);
    }
    return this.run;
  }

  protected settle(node: SyntaxNodeLike): OpenRun {
    const run = this.runAt(node.from);
    if (node.to > node.from) run.last = node.from;
    run.to = node.to;
    return run;
  }

  protected pushStatement(run: OpenRun, from: number, to: number, node?: SyntaxNodeLike): void {
    this.declares = true;
    run.statements.push({ from, to });
    this.push("statement", from, to, node);
  }

  protected readText(node: SyntaxNodeLike, isLabeled: boolean): void {
    const alternators = textAlternators(node, this.text);
    if (alternators.length > 0) {
      this.textAlternators.push(...alternators);
      this.run = undefined;
      return;
    }
    const run = this.settle(node);
    if (isLabeled) run.labels.push({ from: node.from, to: node.to });
  }

  protected readPart(node: SyntaxNodeLike): void {
    const isChoice = isExplicitRuleName(node.name, "Choice");
    const unread = node.from >= this.lexedTo;
    const isLabeled = this.functionDepth === 0 && holdsLabel(node);
    if (isLabeled) this.labels.push(node.from);
    if (this.started && unread && !isChoice && readsNothing(node, this.text)) {
      this.readText(node, isLabeled);
      return;
    }
    if (!this.started) {
      this.started = true;
      this.declares = isValueAlternator(node);
      super.read(node);
    } else if (unread && isChoice) {
      this.hasOption = true;
      this.textAlternators.push(...textAlternators(node, this.text));
      this.push("choice", node.from, node.to, node);
    } else if (unread && this.functionDepth === 0 && STORY_ALTERNATORS.has(node.name)) {
      this.pushStatement(this.settle(node), node.from, node.to, node);
      return;
    } else if (isAlternator(node)) {
      if (this.functionDepth === 0 && node.to > this.lexedTo) {
        if (STORY_ALTERNATORS.has(node.name)) this.storyAlternators.push(node);
        else this.declares = true;
      }
      super.read(node);
    } else if (unread && isOwnStatement(node, this.text) && !this.continuesStatement(node)) {
      this.pushStatement(this.settle(node), node.from, node.to, node);
      return;
    } else {
      super.read(node);
    }
    this.run = undefined;
  }

  override push(kind: Token["kind"], from: number, to: number, node?: SyntaxNodeLike): void {
    super.push(kind, from, to, node);
    const { text } = this.tokens[this.tokens.length - 1]!;
    if (kind === "keyword" ? DECLARING_KEYWORDS.has(text) : kind === "name" && text === "const") this.declares = true;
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

class ArmTokenizer<P> extends StatementTokenizer<P> {
  protected override started = true;

  override readOwn(statement: SyntaxNodeLike, own: readonly SyntaxNodeLike[]): void {
    if (!isExplicitRuleName(statement.name, "LuauUntilCondition")) {
      super.readOwn(statement, own);
      return;
    }
    this.read(statement);
    const held = this.tokens[this.tokens.length - 1];
    if (held?.kind === "statement" && held.node === statement) held.to = own[own.length - 1]!.to;
  }
}

interface OpenScope<P> {
  entries: ScopeEntry<P>[];
  entry?: BlockEntry<P> | ChooseEntry<P>;
  options?: ChooseEntry<P>;
}

class ScopeRecorder<P extends PartWithOptions> implements ScopeListener {
  readonly entries: ScopeEntry<P>[] = [];
  hasOption = false;
  protected readonly open: OpenScope<P>[] = [];

  constructor(
    protected readonly statement: SyntaxNodeLike,
    protected readonly index: LineIndex,
    protected readonly partOf: (token: Token) => P,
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
    if (scope.options) scope.options.to = scope.entry.to;
    if (scope.entry.kind === "choose" || scope.entry.entries.length > 0) this.add(scope.entry);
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
    const entry = this.chooseEntry([]);
    this.open.push({ entry, options: entry, entries: entry.preamble });
  }

  chooseThen(at: Token): void {
    const scope = this.open[this.open.length - 1];
    if (scope?.entry?.kind !== "choose") return;
    scope.entry.thenAt = this.placeOf(at);
    scope.entries = scope.entry.gather;
  }

  held(token: Token): void {
    if (token.kind === "statement") {
      const part = this.partOf(token);
      if (part.holdsOptions) {
        this.hasOption = true;
        this.openBody(token, false);
      }
      const endsEarly = token.node !== undefined && token.to < token.node.to;
      this.add({ kind: "statement", at: this.placeOf(token), part, ...(endsEarly && { to: token.to - this.statement.from }) });
      return;
    }
    this.openBody(token, true);
  }

  protected openBody(token: Token, isOption: boolean): void {
    const scope = this.open[this.open.length - 1];
    if (!scope?.entry) return;
    if (scope.entry.kind === "block" && !scope.options) {
      scope.options = this.chooseEntry(scope.entry.entries);
      scope.entry.entries = [scope.options];
    }
    scope.entries = [];
    scope.options!.bodies.push({ at: this.placeOf(token), isOption, entries: scope.entries });
  }

  protected chooseEntry(preamble: ScopeEntry<P>[]): ChooseEntry<P> {
    return { kind: "choose", to: this.length, thenAt: undefined, preamble, bodies: [], gather: [] };
  }

  get depth(): number {
    return this.open.length;
  }

  unwind(depth: number, at: Token): void {
    while (this.open.length > depth) this.closed(at);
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

export function readStoryArmScopes<P extends PartWithOptions>(
  alternator: SyntaxNodeLike,
  from: number,
  text: string,
  partOf: (node: SyntaxNodeLike) => P,
  found: ArmFindings,
): ScopeEntry<P>[] {
  const arms: BlockEntry<P>[] = [];
  let menu: ChooseEntry<P> | undefined;
  let entries: ScopeEntry<P>[] = [];
  const openBody = (at: number, isOption: boolean): void => {
    found.hasOption = true;
    menu ??= { kind: "choose", to: 0, thenAt: undefined, preamble: entries, bodies: [], gather: [] };
    entries = [];
    menu.bodies.push({ at: at - from, isOption, entries });
  };
  const endArm = (at: number): void => {
    const to = at - from;
    if (menu) menu.to = to;
    const held = menu ? [menu] : entries;
    if (held.length > 0) arms.push({ kind: "block", to, awaitsCondition: false, entries: held });
    menu = undefined;
    entries = [];
  };
  const readWithin = (node: SyntaxNodeLike): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauAlternatorSeparator") endArm(child.from);
      if (holdsLabel(child)) found.labels.push(child.from - from);
      if (isExplicitRuleName(child.name, "Choice")) openBody(child.from, true);
      if (isDialogue(child)) entries.push(...readTextScopes(child, from, text, partOf));
      if (STORY_ALTERNATORS.has(child.name)) {
        const inner: ArmFindings = { labels: found.labels, hasOption: false };
        const held = readStoryArmScopes(child, from, text, partOf, inner);
        if (inner.hasOption) openBody(child.from, false);
        entries.push(...held);
      } else if (isOwnStatement(child, text) || isAlternator(child)) {
        const part = partOf(child);
        if (part.holdsOptions) openBody(child.from, false);
        entries.push({ kind: "statement", at: child.from - from, part });
      } else if (isDialogue(child) || isFunctionValue(child)) continue;
      else readWithin(child);
    }
  };
  readWithin(alternator);
  endArm(alternator.to);
  return arms;
}

export function readStatementScopes<P extends PartWithOptions>(
  statement: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  partOf: (node: SyntaxNodeLike) => P,
  known: readonly KnownRun<P>[] = [],
): StatementScopes<P> {
  const labelsAt: number[] = [];
  const tokenizer = new StatementTokenizer(text, index, statement, labelsAt, known);
  tokenizer.read(statement);
  const { tokens } = tokenizer;
  const inArms: ArmFindings = { labels: [], hasOption: tokenizer.hasOption };
  const arms: ScopeEntry<P>[] = [
    ...tokenizer.storyAlternators.flatMap((node) => readStoryArmScopes(node, statement.from, text, partOf, inArms)),
    ...heldParts(tokenizer.textAlternators, statement.from, partOf),
  ];
  const labels = () => [...labelsAt.map((at) => at - statement.from), ...inArms.labels];
  const within = (span: Span): Span => ({ from: span.from - statement.from, to: span.to - statement.from });
  const settled = tokenizer.runs
    .filter(({ from, last }) => last > from)
    .map(({ from, last, statements, labels }) => ({
      from: from - statement.from,
      last: last - statement.from,
      statements: statements.map(within),
      labels: labels.map(within),
    }));
  if (!tokenizer.declares) return { entries: arms, settled, labels: labels(), hasOption: inArms.hasOption };
  const start = tokens[0]!.location.begin;
  const parser = new LuauParserState([...tokens], { text, index }, new Location(start, start));
  const recorder = new ScopeRecorder(statement, index, (token) => tokenizer.knownParts.get(token.from) ?? partOf(token.node!));
  parser.scopes = recorder;
  parser.armTokenizer = () => new ArmTokenizer(text, index, statement, labelsAt);
  try {
    parseChunk(parser);
  } catch (caught) {
    parser.fatalError(caught);
  }
  recorder.unwind(0, parser.eof);
  const last = recorder.entries[recorder.entries.length - 1];
  const lastToken = tokens.findLast(({ kind }) => kind !== "break");
  if (last?.kind === "block" && lastToken?.kind === "keyword" && lastToken.text === "until") last.awaitsCondition = true;
  return { entries: [...arms, ...recorder.entries], settled, labels: labels(), hasOption: inArms.hasOption || recorder.hasOption };
}
