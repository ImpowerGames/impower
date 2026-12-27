import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName, isTopLevelNode, nodeAfter, topLevelNodes } from "../../syntax/cstTraversal";
import { ALTERNATOR_CANDIDATES, armSeparators } from "../../syntax/alternators";
import { scopeOf } from "../../syntax/declarations";
import { RUN_WRAPPER_SUFFIX } from "../../syntax/parser";
import { isExplicitRuleName, luauNameAtStart, STATEMENT_SEPARATOR } from "../../syntax/ruleNames";
import { AstStatBlock } from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import { bodyLocalsOf } from "./bodyLocals";
import { FLOW_HEADERS, LUAU_STATEMENTS, NEUTRAL, STORY_ALTERNATORS } from "./LuauUnitNodes";
import { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import { lineIndexFor, type KeptDefinition, type LuauDocumentCache } from "./luauDocumentCache";
import {
  appendAll,
  findAll,
  findDescendant,
  isErrorNode,
  isNeutral,
  trimmedRange,
  UnitLineIndex,
  type LineIndex,
} from "./luauLexUtils";
import type {
  LuauAstUnit,
  LuauAstUnits,
  LuauSyntaxError,
  ReadContext,
  ReadOptions,
  Token,
  TreeNodeRef,
} from "./luauReadTypes";
import { brokenTypeSpan, type DefinitionTokensRead, holdsCheckedTypes, holdsFunctions, holdsTypesInFunctions, readDefinition, withOneErrorPerType, writeTypesTo } from "./readDefinitionTokens";
import { parseChunk, readsAsParameterList } from "./readLuauStatements";
import { holdsArmStatements, readArmsAsBranches } from "./storyArms";

export const COMMENT_NODE = /^Luau(?!(?:SparkdownExplicit)?TargetTypeCastAfterComment$)\w*Comment$/;
const WRAPPER = /_(begin|content|end)(_c\d+)*$/;

interface Vararg {
  dots: SyntaxNodeLike;
  annotation: SyntaxNodeLike | undefined;
  type: string;
}

type ParameterReading =
  | { node: SyntaxNodeLike; whole: true; vararg: Vararg | undefined }
  | { node: SyntaxNodeLike; whole: false; names: SyntaxNodeLike[]; vararg: Vararg | undefined };

type FlowPart = { node: SyntaxNodeLike } | { branch: SyntaxNodeLike; parameters: ParameterReading | undefined; sceneLocals: string[] };

interface Flow {
  header: SyntaxNodeLike;
  sceneHeader?: SyntaxNodeLike;
  sceneVararg?: Vararg;
  parameters: ParameterReading | undefined;
  body: FlowPart[];
  varargs: Vararg[];
  variadic: boolean;
  end?: SyntaxNodeLike;
}

function ref(node: SyntaxNodeLike): TreeNodeRef {
  return { name: node.name, from: node.from, to: node.to };
}

function nodeShape(node: SyntaxNodeLike): string {
  const out: string[] = [node.name];
  const walk = (parent: SyntaxNodeLike) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      out.push(`${child.name}@${child.from - node.from}-${child.to - node.from}`);
      walk(child);
    }
  };
  walk(node);
  return out.join(" ");
}

function unitLinesOf(kind: LuauAstUnit["kind"], tokenizer: LuauTokenizer, start: Position, eofLine?: number): number[] {
  const found = new Set<number>([start.line]);
  if (eofLine !== undefined) found.add(eofLine);
  const cover = (location: Location) => {
    for (let line = location.begin.line; line <= location.end.line; line++) found.add(line);
  };
  for (const token of tokenizer.tokens) if (token.kind !== "break" || token.authoredEnd) cover(token.location);
  for (const comment of tokenizer.hotcomments) cover(comment.location);
  for (const location of tokenizer.returnSourceLines) cover(location);
  const lines = [...found].sort((a, b) => a - b);
  if (kind !== "file") return lines;
  const first = lines[0]!;
  return Array.from({ length: lines[lines.length - 1]! - first + 1 }, (_, i) => first + i);
}

function unitKey(
  tokenizer: LuauTokenizer,
  start: Position,
  eof: Position | undefined,
  sourceDependencies: ReadonlySet<string>,
  errors: readonly LuauSyntaxError[],
): string {
  const parts: string[] = [`start ${start}`, `eof ${eof ?? "-"}`];
  const islandEnds = new Set<string>();
  for (const token of tokenizer.tokens) if (token.kind === "break" && token.authoredEnd) islandEnds.add(`${token.location.begin}`);
  for (const error of errors) if (islandEnds.has(`${error.location.begin}`)) parts.push(`error at island end ${error.location.begin}`);
  for (const token of tokenizer.tokens) {
    if (token.kind === "break") {
      parts.push("break");
      continue;
    }
    parts.push(`${token.kind}${token.unread ? " unread" : ""} ${token.location.begin}-${token.location.end} ${token.text}`);
    if (token.malformedName) parts.push(`malformed ${token.malformedName.location.begin}-${token.malformedName.location.end} ${token.malformedName.text}`);
    if (token.node) parts.push(nodeShape(token.node));
  }
  for (const comment of tokenizer.hotcomments) parts.push(`--! ${comment.header} ${comment.location.begin}-${comment.location.end} ${comment.content}`);
  for (const dependency of sourceDependencies) parts.push(`source ${dependency}`);
  return parts.join("\n");
}

function armsOfAlternator({ kind, node, location }: Token, index: LineIndex): Location[] {
  if (kind !== "sparkdown" || !node || !ALTERNATOR_CANDIDATES.has(node.name)) return [];
  const bar = armSeparators(node as SyntaxNode)[0];
  return bar ? [new Location(index.position(bar.from), location.end)] : [];
}

function readUnit(
  kind: LuauAstUnit["kind"],
  tokenizer: LuauTokenizer,
  nodes: TreeNodeRef[],
  recordDepth: number,
  start: Position,
  options: ReadOptions = {},
  eofAt?: number,
): LuauAstUnit {
  let index: LineIndex = tokenizer.index;
  let lines: number[] | undefined;
  if (options.unitLines) {
    lines = unitLinesOf(kind, tokenizer, start, eofAt === undefined ? undefined : tokenizer.index.position(eofAt).line);
    const unitIndex = new UnitLineIndex(index, lines);
    const toUnit = (location: Location) => new Location(unitIndex.unitPosition(location.begin), unitIndex.unitPosition(location.end));
    for (const token of tokenizer.tokens) token.location = toUnit(token.location);
    for (const comment of tokenizer.hotcomments) comment.location = toUnit(comment.location);
    start = unitIndex.unitPosition(start);
    index = unitIndex;
  }
  const ctx: ReadContext = { text: tokenizer.text, index };
  const eof = eofAt !== undefined ? index.position(eofAt) : tokenizer.inputEnd(index);
  const parser = new LuauParserState(tokenizer.tokens, ctx, new Location(start, start), eof);
  for (const span of tokenizer.returnTriviaSpans) parser.recordSourceDependency(span.from, span.to);
  parser.recordDepth = recordDepth;
  parser.storyFunctions = kind === "flow" ? 2 : kind === "file" ? 0 : 1;
  if (options.isArm) parser.currentFunction().isArm = true;
  parser.eofOnNextLine = options.eofOnNextLine === true;
  if (options.arms && kind !== "definition" && kind !== "definitionFunction") {
    parser.armTokenizer = () => new LuauTokenizer(tokenizer.text, index);
    parser.armReading = options.arms;
  }
  let root: AstStatBlock;
  try {
    root = parseChunk(parser);
  } catch (caught) {
    parser.errors.push(parser.fatalError(caught));
    parser.statements.length = 0;
    root = new AstStatBlock(new Location(start, start), []);
  }
  const tokens = tokenizer.tokens;
  const statements = parser.statementSources(nodes);
  const unit: LuauAstUnit = { kind, root, errors: parser.errors, hotcomments: tokenizer.hotcomments, statements, unreadStatements: parser.unreadStatements };
  if (lines) {
    unit.lines = lines;
    unit.key = unitKey(tokenizer, start, eof, parser.sourceDependencies, parser.errors);
    unit.markRanges = tokens.filter(({ kind, arm }) => kind === "mark" && !arm).map(({ location }) => location);
    unit.armRanges = tokens.flatMap((token) => (token.arm ? [token.location] : armsOfAlternator(token, index)));
    unit.tokenRanges = tokens.filter((token) => token.to > token.from && !token.story && token.kind !== "break" && token.kind !== "mark" && token.kind !== "flowArgument" && !token.arm).map(({ location }) => location);
  }
  return unit;
}

type StoryTree = Pick<Tree, "resolveInner"> | Pick<SyntaxNode, "resolveInner">;

function storyBetween(tree: StoryTree, text: string, from: number, to: number): number | undefined {
  for (let at = from; at < to; ) {
    if (/\s/.test(text[at]!)) {
      at++;
      continue;
    }
    let node: SyntaxNodeLike | null = tree.resolveInner(at, 1);
    while (node && isNeutral(node)) node = node.parent;
    if (!node || !node.name.startsWith("Luau")) return at;
    at = Math.max(at + 1, node.to);
  }
  return undefined;
}

function insertStoryBreaks(tokenizer: LuauTokenizer, tree: StoryTree, end?: number): void {
  const tokens: Token[] = [];
  let previous: Token | undefined;
  const last = tokenizer.tokens[tokenizer.tokens.length - 1];
  const after: Token[] = end !== undefined && last ? [{ kind: "eof", text: "", from: end, to: end, location: tokenizer.location(end, end), source: last.source }] : [];
  for (const token of [...tokenizer.tokens, ...after]) {
    if (previous && previous.to > previous.from && previous.to < token.from && (previous.source >= 0 || token.source >= 0)) {
      const at = storyBetween(tree, tokenizer.text, previous.to, token.from);
      if (at !== undefined) {
        const word = luauNameAtStart(tokenizer.text.slice(at, token.from)) ?? tokenizer.text[at]!;
        tokens.push({ kind: "break", text: word, from: at, to: at + word.length, location: tokenizer.location(previous.to, previous.to), source: -1, story: true });
      }
    }
    if (token.kind !== "eof") tokens.push(token);
    previous = token;
  }
  const islands = tokenizer.storyIslandEnds;
  const merged: Token[] = [];
  let lastStoryBreak = -1;
  let next = 0;
  const endIsland = (island: (typeof islands)[number]) => {
    if (island.continued) return;
    if (lastStoryBreak >= island.from) {
      const shared = merged[merged.length - 1];
      if (island.loop && shared?.authoredEnd && shared.from === island.end) shared.loopHeaderEnd = true;
      return;
    }
    merged.push({
      kind: "break",
      text: "",
      from: island.end,
      to: island.end,
      location: tokenizer.location(island.end, island.end),
      source: merged[merged.length - 1]?.source ?? island.source,
      story: true,
      authoredEnd: true,
      storyStatementEnd: true,
      ...(island.loop ? { loopHeaderEnd: true as const } : {}),
      ...(island.unclosed ? { unclosedEnd: true as const } : {}),
    });
    lastStoryBreak = island.end;
  };
  for (const token of tokens) {
    while (next < islands.length && token.from >= islands[next]!.end) {
      const island = islands[next++]!;
      if (token.authoredEnd && token.from === island.end) continue;
      endIsland(island);
    }
    merged.push(token);
    if (token.kind === "break" && token.story) lastStoryBreak = token.from;
  }
  while (next < islands.length) endIsland(islands[next++]!);
  tokenizer.tokens.length = 0;
  appendAll(tokenizer.tokens, merged);
}

function readParameterReading(header: SyntaxNodeLike, documentText: string, index: LineIndex): ParameterReading | undefined {
  const node = findDescendant(header, "LuauFunctionParameters");
  if (!node) return undefined;
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.read(node);
  const parser = new LuauParserState(tokenizer.tokens, { text: documentText, index }, new Location());
  let whole = false;
  try {
    whole = readsAsParameterList(parser);
  } catch (caught) {
    parser.fatalError(caught);
  }
  if (whole) {
    const dots = findAll(node, "LuauVariadicParameter", true)[0];
    let vararg: Vararg | undefined;
    if (dots) {
      let annotation = dots.nextSibling;
      while (annotation && (NEUTRAL.test(annotation.name) || COMMENT_NODE.test(annotation.name))) annotation = annotation.nextSibling;
      vararg =
        annotation && isExplicitRuleName(annotation.name, "LuauTypeAnnotationOperation")
          ? { dots, annotation, type: documentText.slice(annotation.from, annotation.to).replace(/^\s*:/, "").trim() }
          : { dots, annotation: undefined, type: "" };
    }
    return { node, whole: true, vararg };
  }
  const dots = findDescendant(node, "LuauVariadicParameter");
  return { node, whole: false, names: findAll(node, "LuauFunctionParameter"), vararg: dots ? { dots, annotation: undefined, type: "" } : undefined };
}

function openFlowHeader(
  node: SyntaxNodeLike,
  open: Flow[],
  flows: Flow[],
  tree: Tree,
  documentText: string,
  index: LineIndex,
): void {
  const enclosing = open[open.length - 1];
  const parameters = readParameterReading(node, documentText, index);
  if (enclosing && node.name === "Branch") {
    const own = enclosing.variadic ? enclosing.varargs[0] : undefined;
    const branchVararg = parameters?.vararg;
    const sceneLocals = enclosing.sceneHeader ? [] : bodyLocalsOf(tree, () => documentText).flowLocals(enclosing.header.from);
    const flow: Flow = {
      header: node,
      sceneHeader: enclosing.sceneHeader ?? enclosing.header,
      parameters: enclosing.parameters,
      body: parameters || sceneLocals.length ? [{ branch: node, parameters, sceneLocals }] : [],
      varargs: branchVararg ? [branchVararg] : own ? [own] : [],
      variadic: own !== undefined && branchVararg === undefined,
      ...(own && branchVararg ? { sceneVararg: own } : {}),
    };
    flows.push(flow);
    open.push(flow);
    return;
  }
  const own = parameters?.vararg;
  const flow: Flow = { header: node, parameters, body: [], varargs: own ? [own] : [], variadic: own !== undefined };
  flows.push(flow);
  open.push(flow);
}

function movedUnit(unit: LuauAstUnit, lines: number, offset: number): LuauAstUnit {
  if (lines === 0 && offset === 0) return unit;
  const movedNode = (node: TreeNodeRef): TreeNodeRef => ({ ...node, from: node.from + offset, to: node.to + offset });
  return {
    ...unit,
    ...(unit.lines && { lines: unit.lines.map((line) => line + lines) }),
    statements: unit.statements.map((source) => ({ ...source, nodes: source.nodes.map(movedNode) })),
  };
}

function spanOf(tokens: readonly Token[]): Location {
  let { begin, end } = tokens[0]!.location;
  for (const { location } of tokens) {
    if (location.begin.lt(begin)) begin = location.begin;
    if (location.end.gt(end)) end = location.end;
  }
  return new Location(begin, end);
}

function writeDefinitionsInto(tokenizer: LuauTokenizer, cache: LuauDocumentCache | undefined): DefinitionTokensRead[] {
  const written: DefinitionTokensRead[] = [];
  tokenizer.readDefinition = writeTypesTo(written, tokenizer.text, tokenizer.index, cache);
  return written;
}

function writeFunctionsInto(tokenizer: LuauTokenizer, cache: LuauDocumentCache | undefined): LuauTokenizer[] {
  const written: LuauTokenizer[] = [];
  tokenizer.readDefinition = (define) => {
    const { functions } = readDefinition(define, tokenizer.text, tokenizer.index, cache);
    written.push(...functions);
    return functions.flatMap(({ tokens }) => tokens);
  };
  return written;
}

function reportFunctionsAlone(unit: LuauAstUnit, written: readonly LuauTokenizer[]): LuauAstUnit {
  return { ...unit, kind: "definitionFunction", errors: [], reportedIn: written.map(({ tokens }) => spanOf(tokens)) };
}

function spansOfTypes({ tokenizer, functionsBetween = [] }: DefinitionTokensRead): Location[] {
  const starts = functionsBetween.map(({ tokens }) => tokens[0]!.location.begin);
  const parts = new Map<number, Token[]>();
  for (const token of tokenizer.tokens) {
    const part = starts.filter((start) => start.le(token.location.begin)).length;
    const tokens = parts.get(part);
    if (tokens) tokens.push(token);
    else parts.set(part, [token]);
  }
  return [...parts.values()].map(spanOf);
}

function reportDefinitionsAlone(unit: LuauAstUnit, written: readonly DefinitionTokensRead[]): LuauAstUnit {
  const unreadTypes = written.flatMap(({ brokenTypes }) => brokenTypes.map(brokenTypeSpan));
  const opened = written.flatMap(({ tokenizer }) => tokenizer.tokens.filter(({ text, from, to }) => text === "do" && from === to));
  const isAtOpened = ({ location }: LuauSyntaxError) => opened.some((token) => token.location.begin.equals(location.begin));
  return {
    ...unit,
    kind: "definition",
    errors: withOneErrorPerType(unit.errors.filter((error) => !isAtOpened(error)), unreadTypes),
    unreadTypes,
    reportedIn: written.flatMap(spansOfTypes),
  };
}

interface DefinitionUnits {
  types: LuauAstUnit[];
  functions: LuauAstUnit[];
}

function readUnitsOfDefinition(
  node: SyntaxNodeLike,
  tree: Tree,
  documentText: string,
  index: LineIndex,
  options: ReadOptions,
  cache?: LuauDocumentCache,
): DefinitionUnits & { isSelfContained: boolean } {
  const start = new Position(index.lineAt(node.from), 0);
  if (node.name === "LuauDefine") {
    const { types: read, functions, typesInFunctions } = readDefinition(node, documentText, index, cache);
    const readFunction = (kind: LuauAstUnit["kind"], tokenizer: LuauTokenizer) => {
      const { begin } = tokenizer.tokens[0]!.location;
      return readUnit(kind, tokenizer, [ref(node)], 1, new Position(begin.line, 0), options);
    };
    const functionUnits = functions.map((tokenizer) => ({ ...readFunction("definitionFunction", tokenizer), errors: [] }));
    const types = typesInFunctions.map(({ tokenizer, written }) => reportDefinitionsAlone(readFunction("definition", tokenizer), written));
    const isSelfContained = typesInFunctions.every(({ written }) => written.every((inner) => inner.isSelfContained));
    if (!read) return { types, functions: functionUnits, isSelfContained };
    const unit = readUnit("definition", read.tokenizer, [ref(node)], 1, start, options);
    unit.unreadTypes = read.brokenTypes.map(brokenTypeSpan);
    unit.errors = withOneErrorPerType(unit.errors, unit.unreadTypes);
    return { types: [unit, ...types], functions: functionUnits, isSelfContained: isSelfContained && read.isSelfContained };
  }
  const readNode = (tokenizer: LuauTokenizer): LuauAstUnit => {
    tokenizer.source = 0;
    tokenizer.read(node);
    insertStoryBreaks(tokenizer, tree);
    return readUnit("definition", tokenizer, [ref(node)], 1, start, options);
  };
  const typed = new LuauTokenizer(documentText, index);
  const types = writeDefinitionsInto(typed, cache);
  const typesUnit = readNode(typed);
  const untyped = new LuauTokenizer(documentText, index);
  const functions = writeFunctionsInto(untyped, cache);
  const functionsUnit = readNode(untyped);
  return {
    types: types.length > 0 ? [reportDefinitionsAlone(typesUnit, types)] : [],
    functions: functions.length > 0 ? [reportFunctionsAlone(functionsUnit, functions)] : [],
    isSelfContained: types.every((read) => read.isSelfContained),
  };
}

function readDefinitionUnits(
  holders: readonly SyntaxNodeLike[],
  tree: Tree,
  documentText: string,
  index: LineIndex,
  options: ReadOptions,
  cache?: LuauDocumentCache,
): DefinitionUnits[] {
  const units: DefinitionUnits[] = [];
  const kept = new Map<string, KeptDefinition>();
  for (const define of holders) {
    const line = index.lineAt(define.from);
    const lineStart = index.starts[line]!;
    const lines = documentText.slice(lineStart, index.starts[index.lineAt(define.to) + 1]);
    const key = `${define.from - lineStart} ${define.to - lineStart} ${lines}`;
    const before = options.unitLines && !kept.has(key) ? cache?.definitions.get(key) : undefined;
    if (before) {
      const moved = (unit: LuauAstUnit) => movedUnit(unit, line - before.line, define.from - before.from);
      const { types, functions } = before;
      const placed = { types: types.map(moved), functions: functions.map(moved) };
      kept.set(key, { ...placed, line, from: define.from });
      units.push(placed);
      continue;
    }
    const { isSelfContained, ...read } = readUnitsOfDefinition(define, tree, documentText, index, options, cache);
    units.push(read);
    if (isSelfContained && read.types.every(({ errors }) => errors.length === 0)) kept.set(key, { ...read, line, from: define.from });
  }
  if (cache && options.unitLines) cache.definitions = kept;
  return units;
}

export function readLuauUnits(tree: Tree, documentText: string, options: ReadOptions = {}, cache?: LuauDocumentCache): LuauAstUnits {
  const index = lineIndexFor(documentText, cache);
  const preludeNodes: SyntaxNodeLike[] = [];
  const flows: Flow[] = [];
  const open: Flow[] = [];
  const holders: SyntaxNodeLike[] = [];
  let last: { from: number; flow: Flow | undefined } | undefined;
  const add = (node: SyntaxNodeLike, flow: Flow | undefined) => {
    if (flow) flow.body.push({ node });
    else preludeNodes.push(node);
    last = { from: node.from, flow };
  };
  const statements = topLevelNodes(tree);
  for (const [i, node] of statements.entries()) {
    if (FLOW_HEADERS.has(node.name)) {
      openFlowHeader(node, open, flows, tree, documentText, index);
    } else if (node.name === "LuauEndKeyword") {
      const closed = open.pop();
      if (closed && !open.includes(closed)) closed.end = node;
    } else if (node.name === "LuauDefine") {
      holders.push(node);
    } else if (node.name === "LuauFunctionDefinition" && (open.length === 0 || scopeOf(node, (from, to) => documentText.slice(from, to)) !== "local")) {
      add(node, undefined);
    } else if (LUAU_STATEMENTS.has(node.name) || node.name === "LuauFunctionDefinition") {
      add(node, open[open.length - 1]);
    } else if (STORY_ALTERNATORS.has(node.name) && open.length > 0) {
      add(node, open[open.length - 1]);
    } else if (node.name === STATEMENT_SEPARATOR && last && last.from === statements[i - 1]?.from) {
      add(node, last.flow);
    }
  }
  const preludeTokenizer = new LuauTokenizer(documentText, index);
  preludeNodes.forEach((node, i) => {
    let isHolder = false;
    preludeTokenizer.readDefinition = (define) => {
      isHolder ||= holdsCheckedTypes(define, documentText) || holdsFunctions(define, documentText, index);
      return [];
    };
    preludeTokenizer.source = i;
    preludeTokenizer.read(node);
    if (isHolder) holders.push(node);
  });
  insertStoryBreaks(preludeTokenizer, tree, documentText.length);
  const preludeStart = preludeNodes[0] ? new Position(index.lineAt(preludeNodes[0].from), 0) : new Position(0, 0);
  const prelude = readUnit("prelude", preludeTokenizer, preludeNodes.map(ref), 1, preludeStart, options);

  const units: LuauAstUnit[] = [];
  const emptyFlows: LuauAstUnit[] = [];
  const inFlows: DefinitionUnits[] = [];
  for (const flow of flows) {
    const read = readFlow(flow, tree, documentText, index, options, cache);
    if (!read) {
      emptyFlows.push(readFlowUnit(new LuauTokenizer(documentText, index), flow, tree, documentText, index, options, () => true)!);
      continue;
    }
    units.push(read.unit);
    inFlows.push(read.definitions);
  }
  const definitions = [...readDefinitionUnits(holders, tree, documentText, index, options, cache), ...inFlows];
  return {
    prelude,
    flows: units,
    emptyFlows,
    definitions: definitions.flatMap(({ types }) => types),
    definitionFunctions: definitions.flatMap(({ functions }) => functions),
    flowRanges: flows.map(({ header, end }) => ({ from: header.from, to: end?.to ?? documentText.length })),
  };
}

function writeAnyParameters(tokenizer: LuauTokenizer, names: SyntaxNodeLike[]): void {
  names.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", name.from);
    tokenizer.push("name", name.from, name.to);
    tokenizer.synthetic("symbol", ":", name.to);
    tokenizer.synthetic("name", "any", name.to);
  });
}

function emitFlowSignature(
  tokenizer: LuauTokenizer,
  flow: Flow,
  headerAt: number,
  documentText: string,
  index: LineIndex,
): void {
  const agreed = new Set(flow.varargs.map((vararg) => vararg.type)).size === 1;
  const parameters = flow.parameters;
  const own = flow.variadic ? flow.varargs[0] : undefined;
  const branchVararg = flow.variadic ? undefined : flow.varargs[0];
  let cut = Number.POSITIVE_INFINITY;
  if (flow.sceneVararg) {
    let separator = flow.sceneVararg.dots.prevSibling;
    while (separator && separator.name !== "LuauCommaSeparator") separator = separator.prevSibling;
    cut = separator ? separator.from : flow.sceneVararg.dots.from;
  }
  const named =
    parameters &&
    (parameters.whole
      ? findAll(parameters.node, "LuauFunctionParameter", true).some((name) => name.from < cut)
      : parameters.names.length > 0);

  if (parameters?.whole) {
    const list = new LuauTokenizer(documentText, index);
    list.read(parameters.node);
    let tokens = list.tokens;
    if (flow.sceneVararg) {
      const close = parameters.node.to - 1;
      tokens = tokens.filter((t) => t.from < cut || t.from >= close);
    }
    if (own?.annotation && !agreed) {
      const annotation = own.annotation;
      tokens = tokens.filter((t) => t.from < annotation.from || t.from >= annotation.to);
    }
    if (branchVararg) tokens = tokens.slice(0, -1);
    tokenizer.tokens.push(...tokens);
  } else if (parameters) {
    tokenizer.synthetic("symbol", "(", parameters.node.from);
    writeAnyParameters(tokenizer, parameters.names);
    if (flow.variadic) {
      if (parameters.names.length) tokenizer.synthetic("symbol", ",", parameters.node.to);
      tokenizer.synthetic("symbol", "...", parameters.node.to);
    }
    if (!branchVararg) tokenizer.synthetic("symbol", ")", parameters.node.to);
  } else {
    tokenizer.synthetic("symbol", "(", headerAt);
    if (!branchVararg) tokenizer.synthetic("symbol", ")", headerAt);
  }
  if (branchVararg) {
    if (named) tokenizer.synthetic("symbol", ",", branchVararg.dots.from);
    tokenizer.read(branchVararg.dots);
    if (branchVararg.annotation && agreed) tokenizer.read(branchVararg.annotation);
    tokenizer.synthetic("symbol", ")", branchVararg.dots.to);
  }
}

function readFlow(
  flow: Flow,
  tree: Tree,
  documentText: string,
  index: LineIndex,
  options: ReadOptions,
  cache?: LuauDocumentCache,
): { unit: LuauAstUnit; definitions: DefinitionUnits } | undefined {
  let holdsTypes = false;
  let holdsBodies = false;
  let holdsArms = false;
  const plain = new LuauTokenizer(documentText, index);
  plain.readDefinition = (define) => {
    holdsTypes ||= holdsCheckedTypes(define, documentText) || holdsTypesInFunctions(define, documentText, index);
    holdsBodies ||= holdsFunctions(define, documentText, index);
    return [];
  };
  plain.readStoryArms = (alternator) => {
    holdsArms ||= holdsArmStatements(alternator as SyntaxNode);
  };
  const readPlain = (tokenizer: LuauTokenizer) => readFlowUnit(tokenizer, flow, tree, documentText, index, options, () => holdsArms);
  const unit = readPlain(plain);
  if (!unit) return undefined;
  holdsArms ||= plain.tokens.some(({ kind, node }) => kind === "sparkdown" && !!node && ALTERNATOR_CANDIDATES.has(node.name));
  const readWithArms = (tokenizer: LuauTokenizer): LuauAstUnit | undefined => {
    tokenizer.readStoryArms = readArmsAsBranches(tokenizer);
    return readFlowUnit(tokenizer, flow, tree, documentText, index, { ...options, ...(options.arms && { arms: "beside" }) });
  };
  const addArms = (to: LuauAstUnit, read: () => LuauAstUnit | undefined) => {
    const branched = holdsArms ? read() : undefined;
    if (branched) to.withArms = { ...branched, errors: [] };
  };
  addArms(unit, () => readWithArms(new LuauTokenizer(documentText, index)));
  const definitions: DefinitionUnits = { types: [], functions: [] };
  if (holdsTypes) {
    const readTypes = (read: typeof readPlain) => {
      const typed = new LuauTokenizer(documentText, index);
      const written = writeDefinitionsInto(typed, cache);
      const checked = read(typed);
      return checked && written.length > 0 ? reportDefinitionsAlone(checked, written) : undefined;
    };
    const types = readTypes(readPlain);
    if (types) {
      addArms(types, () => readTypes(readWithArms));
      definitions.types.push(types);
    }
  }
  if (holdsBodies) {
    const untyped = new LuauTokenizer(documentText, index);
    const written = writeFunctionsInto(untyped, cache);
    const checked = readWithArms(untyped);
    if (checked && written.length > 0) definitions.functions.push(reportFunctionsAlone(checked, written));
  }
  return { unit, definitions };
}

function readFlowUnit(
  tokenizer: LuauTokenizer,
  flow: Flow,
  tree: Tree,
  documentText: string,
  index: LineIndex,
  options: ReadOptions,
  keepsEmpty: () => boolean = () => false,
): LuauAstUnit | undefined {
  const nodes: TreeNodeRef[] = [];
  const opening = flow.sceneHeader ?? flow.header;
  const headerText = documentText.slice(opening.from, opening.to);
  const headerAt = opening.from + headerText.length - headerText.trimStart().length;

  tokenizer.synthetic("keyword", "local", headerAt);
  tokenizer.synthetic("keyword", "function", headerAt);
  tokenizer.synthetic("name", "__flow", headerAt);
  emitFlowSignature(tokenizer, flow, headerAt, documentText, index);

  let statements = 0;
  for (const part of flow.body) {
    tokenizer.source = nodes.length;
    if ("node" in part) {
      nodes.push(ref(part.node));
      const before = tokenizer.tokens.length;
      tokenizer.read(part.node);
      if (tokenizer.tokens.length > before) statements++;
    } else {
      nodes.push(ref(part.branch));
      declareSceneLocals(tokenizer, part.branch, part.sceneLocals, documentText);
      const before = tokenizer.tokens.length;
      if (part.parameters) declareBranchParameters(tokenizer, part.branch, part.parameters, documentText);
      if (tokenizer.tokens.length > before) statements++;
    }
    tokenizer.source = -1;
  }
  if (statements === 0 && !keepsEmpty()) return undefined;

  if (flow.end) {
    const [from, to] = trimmedRange(documentText, flow.end.from, flow.end.to);
    tokenizer.push("keyword", from, to);
    tokenizer.tokens[tokenizer.tokens.length - 1]!.story = true;
  } else {
    const last = tokenizer.tokens[tokenizer.tokens.length - 1]!;
    let at = last.to;
    for (const island of tokenizer.storyIslandEnds) if (island.end > at) at = island.end;
    tokenizer.synthetic("keyword", "end", at);
  }
  insertStoryBreaks(tokenizer, tree);
  const start = new Position(index.lineAt(opening.from), 0);
  const unit = readUnit("flow", tokenizer, nodes, 2, start, options);
  unit.header = ref(flow.header);
  return unit;
}

function declareSceneLocals(tokenizer: LuauTokenizer, header: SyntaxNodeLike, names: string[], documentText: string): void {
  if (!names.length) return;
  const text = documentText.slice(header.from, header.to);
  const start = header.from + text.length - text.trimStart().length;
  tokenizer.synthetic("keyword", "local", start);
  names.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", start);
    tokenizer.synthetic("name", name, start);
    tokenizer.synthetic("symbol", ":", start);
    tokenizer.synthetic("name", "any", start);
  });
  tokenizer.synthetic("symbol", ";", start);
}

function declareBranchParameters(tokenizer: LuauTokenizer, header: SyntaxNodeLike, parameters: ParameterReading, documentText: string): void {
  const text = documentText.slice(header.from, header.to);
  const start = header.from + text.length - text.trimStart().length;
  if (!parameters.whole) {
    if (!parameters.names.length) return;
    tokenizer.synthetic("keyword", "local", start);
    writeAnyParameters(tokenizer, parameters.names);
    return;
  }
  let end = parameters.node.to - 1;
  if (parameters.vararg) {
    let separator = parameters.vararg.dots.prevSibling;
    while (separator && separator.name !== "LuauCommaSeparator") separator = separator.prevSibling;
    end = separator ? separator.from : parameters.vararg.dots.from;
  }
  const named = findAll(parameters.node, "LuauFunctionParameter", true).filter((name) => name.from < end);
  if (!named.length) return;
  const list = new LuauTokenizer(documentText, tokenizer.index);
  list.read(parameters.node);
  tokenizer.synthetic("keyword", "local", start);
  tokenizer.tokens.push(...list.tokens.filter((t) => t.from > parameters.node.from && t.to <= end).map((t) => ({ ...t, source: tokenizer.source })));
  tokenizer.synthetic("symbol", "=", end);
  named.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", name.to);
    tokenizer.tokens.push({ kind: "flowArgument", text: "", from: name.from, to: name.to, location: tokenizer.location(end, end), source: tokenizer.source });
  });
}

function readBody(tokenizer: LuauTokenizer, nodes: TreeNodeRef[], body: SyntaxNodeLike): void {
  const children: SyntaxNodeLike[] = [];
  for (let child = body.firstChild; child; child = child.nextSibling) children.push(child);
  readBodyStatements(tokenizer, nodes, children, body);
}

function readBodyStatements(
  tokenizer: LuauTokenizer,
  nodes: TreeNodeRef[],
  statements: readonly SyntaxNodeLike[],
  span: { from: number; to: number },
): void {
  let at = span.from;
  for (const child of statements) {
    if (child.from > at) tokenizer.lex(at, child.from);
    if (WRAPPER.test(child.name)) {
      readBody(tokenizer, nodes, child);
    } else {
      tokenizer.source = nodes.length;
      nodes.push(ref(child));
      tokenizer.read(child);
      tokenizer.source = -1;
    }
    at = Math.max(at, child.to);
  }
  if (span.to > at) tokenizer.lex(at, span.to);
}

export function readLuauRunFile(tree: Tree, documentText: string, options: ReadOptions = {}, cache?: LuauDocumentCache): LuauAstUnit | undefined {
  const index = lineIndexFor(documentText, cache);
  const statements = topLevelNodes(tree);
  const wrapperAt = statements.findIndex((node) => node.name === "LuauFunctionDefinition");
  const wrapper = statements[wrapperAt];
  const wrapped = wrapper && findChildByName(wrapper, "LuauFunctionDefinition_content");
  const headerEnd =
    wrapped && (findChildByName(wrapped, "LuauFunctionHeaderLineBreak") ?? findChildByName(wrapped, "LuauFunctionBody"));
  if (!wrapper || !headerEnd) return undefined;
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.luauThroughout = true;
  const nodes: TreeNodeRef[] = [];
  let bodyEnd = headerEnd.from;
  for (let part: SyntaxNodeLike | null = headerEnd; part; part = part.nextSibling) {
    if (part.from > bodyEnd) tokenizer.lex(bodyEnd, part.from);
    if (part.name === "LuauFunctionHeaderLineBreak" || part.name === "LuauFunctionBody") {
      readBody(tokenizer, nodes, part);
    } else {
      tokenizer.source = nodes.length;
      nodes.push(ref(part));
      tokenizer.read(part);
      tokenizer.source = -1;
    }
    bodyEnd = Math.max(bodyEnd, part.to);
  }
  const fileEnd = documentText.endsWith(RUN_WRAPPER_SUFFIX) ? documentText.length - RUN_WRAPPER_SUFFIX.length : undefined;
  if (fileEnd !== undefined && wrapper.to < fileEnd) {
    tokenizer.lex(bodyEnd, wrapper.to);
    let at = wrapper.to;
    for (const node of statements.slice(wrapperAt + 1)) {
      if (node.from >= fileEnd) break;
      if (node.from > at) tokenizer.lex(at, node.from);
      tokenizer.source = nodes.length;
      nodes.push(ref(node));
      if (node.to <= fileEnd && (node.name.startsWith("Luau") || isNeutral(node))) tokenizer.read(node);
      else tokenizer.lex(node.from, Math.min(node.to, fileEnd));
      tokenizer.source = -1;
      at = Math.max(at, node.to);
    }
    if (fileEnd > at) tokenizer.lex(at, fileEnd);
  }
  if (fileEnd !== undefined) {
    const inFile = tokenizer.tokens.filter((token) => token.from < fileEnd);
    tokenizer.tokens.length = 0;
    appendAll(tokenizer.tokens, inFile);
  }
  return readUnit("file", tokenizer, nodes, 1, new Position(index.lineAt(headerEnd.from) + 1, 0), options, fileEnd);
}

export function readLuauFile(tree: Tree, documentText: string, options: ReadOptions = {}, cache?: LuauDocumentCache): LuauAstUnit {
  const tokenizer = new LuauTokenizer(documentText, lineIndexFor(documentText, cache));
  tokenizer.luauThroughout = true;
  const nodes: TreeNodeRef[] = [];
  readBodyStatements(tokenizer, nodes, topLevelNodes(tree), { from: 0, to: tree.length });
  return readUnit("file", tokenizer, nodes, 1, new Position(0, 0), options, documentText.length);
}

export function readLuauBlock(
  nodes: readonly SyntaxNodeLike[],
  documentText: string,
  afterType = false,
  options: ReadOptions = {},
  cache?: LuauDocumentCache,
): LuauAstUnit {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  const refs: TreeNodeRef[] = [];
  const at = nodes[0]?.from;
  if (afterType && at !== undefined) {
    tokenizer.synthetic("name", "type", at);
    tokenizer.synthetic("name", "_", at);
    tokenizer.synthetic("symbol", "=", at);
    tokenizer.synthetic("name", "any", at);
  }
  for (const node of nodes) {
    tokenizer.source = refs.length;
    refs.push(ref(node));
    tokenizer.read(node);
  }
  tokenizer.source = -1;
  const first = tokenizer.tokens[0];
  const unit = readUnit("block", tokenizer, refs, 1, first ? first.location.begin : new Position(0, 0), options);
  if (!afterType || at === undefined) return unit;
  return { ...unit, statements: unit.statements.slice(1) };
}

export function readLuauStoryStatements(
  nodes: readonly SyntaxNode[],
  root: StoryTree,
  documentText: string,
  cache?: LuauDocumentCache,
  options: ReadOptions = {},
): LuauAstUnit {
  const tokenizer = new LuauTokenizer(documentText, lineIndexFor(documentText, cache));
  nodes.forEach((node, i) => {
    tokenizer.source = i;
    tokenizer.read(node);
  });
  insertStoryBreaks(tokenizer, root);
  return readUnit("block", tokenizer, nodes.map(ref), 1, tokenizer.tokens[0]?.location.begin ?? new Position(0, 0), options);
}

export function readLuauStatementCandidate(
  node: SyntaxNodeLike,
  documentText: string,
  from: number,
  to: number,
  options: ReadOptions = {},
  cache?: LuauDocumentCache,
): Pick<LuauAstUnit, "root" | "errors" | "statements"> {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.luauThroughout = true;
  tokenizer.hyphenatedNamesWhole = true;
  const firstChildren = new Map<SyntaxNodeLike, SyntaxNodeLike>();
  let root = node;
  while ((root.from > from || root.to < to) && !isTopLevelNode(root)) {
    const parent = root.parent!;
    firstChildren.set(parent, root);
    root = parent;
  }
  const statements = [root];
  for (let next = nodeAfter(root); next && statements.at(-1)!.to < to; next = nodeAfter(next)) statements.push(next);
  if (from < node.from || from > node.to || to < from || to > Math.min(statements.at(-1)!.to, documentText.length)) {
    throw new Error("Statement diagnostic span lies outside its document tree");
  }
  const read = (current: SyntaxNodeLike): void => {
    if (current.to <= from || current.from >= to) return;
    if (current.from >= from && current.to <= to && !WRAPPER.test(current.name)) {
      if (current.name.startsWith("Luau") && !isErrorNode(current)) tokenizer.read(current);
      else tokenizer.lex(current.from, current.to);
      return;
    }
    let at = Math.max(from, current.from);
    for (let child = firstChildren.get(current) ?? current.firstChild; child; child = child.nextSibling) {
      if (child.from >= to) break;
      if (child.to <= from) continue;
      if (child.from > at) tokenizer.lex(at, Math.min(to, child.from));
      read(child);
      at = Math.max(at, Math.min(to, child.to));
    }
    if (at < Math.min(to, current.to)) tokenizer.lex(at, Math.min(to, current.to));
  };
  if (options.targetName) tokenizer.synthetic("name", options.targetName, from);
  let at = from;
  for (const statement of statements) {
    if (statement.from > at) tokenizer.lex(at, Math.min(to, statement.from));
    read(statement);
    at = Math.max(at, Math.min(to, statement.to));
  }
  const result = readUnit("block", tokenizer, [], 1, index.position(from), options, to);
  return { root: result.root, errors: result.errors, statements: result.statements };
}
