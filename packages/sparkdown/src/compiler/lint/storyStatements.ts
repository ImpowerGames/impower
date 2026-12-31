import type { StoryStatement } from "../../analysis-backend/contract";
import { globalsIn, typeNamesIn } from "../typecheck/bridge/definitionShapes";
import { STORY_LINES, type UnitStory } from "../typecheck/bridge/LuauDocumentChecker";
import type { LuauAstUnit, LuauAstUnits } from "../typecheck/bridge/readLuauAst";
import {
  AstExprFunction,
  AstExprGlobal,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatCompoundAssign,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatTypeAlias,
  AstStatWhile,
  visitAst,
  type AstExpr,
  type AstLocal,
  type AstNode,
  type AstStat,
} from "../typecheck/luau/Ast";
import { armFlowOf } from "../typecheck/luau/DataFlowGraph";
import { Position } from "../typecheck/luau/Location";
import type { DisplayedExpression, DocumentLintFacts, UnfinishedDisplay } from "./luauLintFacts";
import type { NameRange } from "./luauNames";
import { lastFrom, Offsets } from "./luauLintSupport";
import { alternatorsInCode, isReadWithShown, type ShownRange } from "./shownAlternators";

interface Place {
  block: AstStatBlock;
  at: number;
  locals: ReadonlyMap<string, AstLocal>;
}

type Unfinished = Pick<UnfinishedDisplay, "unfinished" | "members">;

export type PlacedStatement = Place & ({ expr: AstExpr; line: number; displayed: boolean; isOfUnfinished: boolean } | (Unfinished & { line: number }) | { forgotten: AstLocal[] });

export interface PlacedStory {
  placed: ReadonlyMap<LuauAstUnit, readonly PlacedStatement[]>;
  inCode: readonly ShownRange[];
}

interface AssignedLocal {
  local: AstLocal;
  offset: number;
}

function readsMember(expr: AstExpr): boolean {
  let found = false;
  visitAst(expr, {
    visit(node) {
      found ||= node instanceof AstExprIndexName || node instanceof AstExprIndexExpr;
      return !found;
    },
  });
  return found;
}

function blockAt(stat: AstStat, offset: number, offsets: Offsets): AstStatBlock | undefined {
  if (stat instanceof AstStatBlock) return stat;
  if (stat instanceof AstStatWhile || stat instanceof AstStatRepeat || stat instanceof AstStatFor || stat instanceof AstStatForIn) return stat.body;
  if (!(stat instanceof AstStatIf)) return undefined;
  if (!stat.elsebody || !stat.elseLocation || offset < offsets.of(stat.elseLocation.begin)) return stat.thenbody;
  return blockAt(stat.elsebody, offset, offsets);
}

function holds(node: AstNode, offset: number, offsets: Offsets): boolean {
  const { from, to } = offsets.range(node.location);
  return from <= offset && offset < to;
}

function functionAt(stat: AstStat, offset: number, offsets: Offsets): AstExprFunction | undefined {
  let found: AstExprFunction | undefined;
  visitAst(stat, {
    visit(node) {
      if (found || node instanceof AstStatBlock) return false;
      if (!(node instanceof AstExprFunction)) return true;
      if (holds(node, offset, offsets)) found = node;
      return false;
    },
  });
  return found;
}

function declaredBy(stat: AstStat): readonly AstLocal[] {
  if (stat instanceof AstStatLocal) return stat.vars;
  return stat instanceof AstStatLocalFunction ? [stat.name] : [];
}

function loopVariables(stat: AstStat): readonly AstLocal[] {
  if (stat instanceof AstStatFor) return [stat.variable];
  return stat instanceof AstStatForIn ? stat.vars : [];
}

function enter(stat: AstStat, offset: number, offsets: Offsets, isInCode: boolean): { block: AstStatBlock; locals: readonly AstLocal[] } | undefined {
  const func = isInCode ? functionAt(stat, offset, offsets) : undefined;
  if (func) {
    const around = stat instanceof AstStatRepeat ? stat.body.body.flatMap(declaredBy) : stat instanceof AstStatLocalFunction ? [stat.name] : [];
    return { block: func.body, locals: [...around, ...(func.self ? [func.self] : []), ...func.args] };
  }
  const arms = isInCode ? armFlowOf(stat)?.blocks : undefined;
  const block = arms ? arms.find((arm) => holds(arm, offset, offsets)) : blockAt(stat, offset, offsets);
  const isInHeader = isInCode && !!block && offset < offsets.of(block.location.begin);
  return block && !isInHeader ? { block, locals: loopVariables(stat) } : undefined;
}

function placeIn(unit: LuauAstUnit, offset: number, offsets: Offsets, isInCode = false): Place | undefined {
  const [flow] = unit.root.body;
  if (!(flow instanceof AstStatLocalFunction)) return undefined;
  const locals = new Map<string, AstLocal>();
  const declare = (names: readonly AstLocal[]) => names.forEach((local) => locals.set(local.name, local));
  declare(flow.func.args);
  let block = flow.func.body;
  for (let at = 0; ; at++) {
    const stat = block.body[at];
    const range = stat && offsets.range(stat.location);
    if (!range || range.from >= offset) return { block, at, locals };
    if (offset < range.to) {
      const inner = enter(stat, offset, offsets, isInCode);
      if (!inner) return isInCode ? { block, at, locals } : undefined;
      declare(inner.locals);
      block = inner.block;
      at = -1;
    } else declare(declaredBy(stat));
  }
}

function assignedLocals(unit: LuauAstUnit, offsets: Offsets): AssignedLocal[] {
  const found: AssignedLocal[] = [];
  const visitor = {
    visit(node: AstNode) {
      const targets = node instanceof AstStatAssign ? node.vars : node instanceof AstStatCompoundAssign ? [node.variable] : [];
      if (node instanceof AstStatLocal) for (const local of node.vars) found.push({ local, offset: offsets.of(local.location.begin) });
      for (const target of targets) if (target instanceof AstExprLocal) found.push({ local: target.local, offset: offsets.of(target.location.begin) });
      if (node instanceof AstStatExpr) for (const block of armFlowOf(node)?.blocks ?? []) visitAst(block, visitor);
      return true;
    },
  };
  visitAst(unit.root, visitor);
  return found;
}

function isWithin(sorted: readonly NameRange[], { from, to }: NameRange): boolean {
  const around = lastFrom(sorted, from);
  return !!around && to <= around.to;
}

function namesDeclaredIn({ root }: LuauAstUnit): Set<string> {
  return new Set(
    root.body.flatMap((stat) => {
      if (stat instanceof AstStatFunction) return stat.name instanceof AstExprGlobal ? [stat.name.name] : [];
      if (stat instanceof AstStatLocal) return stat.vars.map(({ name }) => name);
      return stat instanceof AstStatTypeAlias ? [stat.name] : [];
    }),
  );
}

export function placeStory({ prelude, flows, emptyFlows, definitions, flowRanges }: LuauAstUnits, { outside, displayed, unfinished, choices }: DocumentLintFacts, starts: number[]): PlacedStory {
  const placed = new Map<LuauAstUnit, PlacedStatement[]>();
  const document = new Offsets(starts, undefined);
  const flowsByStart = new Map([...flows, ...emptyFlows].map((flow) => [flow.header?.from, flow.withArms ?? flow]));
  const typedFlowsByStart = new Map(definitions.flatMap((unit) => (unit.header ? [[unit.header.from, unit.withArms ?? unit] as const] : [])));
  const assigned = new Map<LuauAstUnit, AssignedLocal[]>();
  const inCode = [prelude, ...[...flows, ...emptyFlows].flatMap(({ withArms }) => withArms ?? [])]
    .flatMap(({ root, lines }) => alternatorsInCode(root, new Offsets(starts, lines)))
    .sort((a, b) => a.from - b.from);
  const declared = namesDeclaredIn(prelude);
  const needsFlow = (expr: AstExpr, locals: Place["locals"]) => globalsIn(expr).some(({ name }) => locals.has(name) || declared.has(name)) || [...typeNamesIn(expr)].some((name) => declared.has(name));
  const points: { offset: number; expr?: AstExpr; line?: number; shown?: DisplayedExpression; unread?: Unfinished; display?: NameRange; choice?: NameRange; assigns?: readonly string[]; isInCode?: boolean }[] = [
    ...displayed.map((shown) => ({ offset: shown.from, shown })),
    ...displayed.filter(({ assigned }) => assigned.length > 0).map(({ to, assigned }) => ({ offset: to, assigns: assigned })),
    ...inCode.filter(({ assigned }) => assigned.length > 0).map(({ from, assigned }) => ({ offset: from, assigns: assigned, isInCode: true })),
    ...unfinished.map(({ unfinished, members, line, from, to }) => ({ offset: from, unread: { unfinished, members }, line, display: { from, to } })),
    ...choices.map((choice) => ({ offset: choice.to, choice })),
    ...outside.flatMap(({ expr, statements, method, ignored }) =>
      statements || method || ignored || !readsMember(expr) ? [] : [{ offset: document.of(expr.location.begin), expr }],
    ),
  ].sort((a, b) => a.offset - b.offset);
  const add = (unit: LuauAstUnit, statement: PlacedStatement) => {
    const others = placed.get(unit);
    if (others) others.push(statement);
    else placed.set(unit, [statement]);
  };
  const forgetAssigned = (names: readonly string[], offset: number, unit: LuauAstUnit, isInCode: boolean) => {
    const place = placeIn(unit, offset, new Offsets(starts, unit.lines), isInCode);
    const forgotten = names.flatMap((name) => place?.locals.get(name) ?? []);
    if (place && forgotten.length) add(unit, { ...place, forgotten });
  };
  const forgetAfter = (choice: NameRange, unit: LuauAstUnit) => {
    const offsets = new Offsets(starts, unit.lines);
    let writes = assigned.get(unit);
    if (!writes) assigned.set(unit, (writes = assignedLocals(unit, offsets)));
    const inChoice = new Set(writes.filter((write) => choice.from <= write.offset && write.offset < choice.to).map(({ local }) => local));
    const place = inChoice.size ? placeIn(unit, choice.to, offsets) : undefined;
    const forgotten = [...inChoice].filter((local) => place?.locals.get(local.name) === local);
    if (place && forgotten.length) add(unit, { ...place, forgotten });
  };
  const read: ShownRange[] = [];
  const notFinished: NameRange[] = [];
  const addShown = (shown: DisplayedExpression, unit: LuauAstUnit) => {
    const place = placeIn(unit, shown.from, new Offsets(starts, unit.lines));
    if (!place) return;
    read.push(shown);
    add(unit, { ...place, expr: shown.expr, line: shown.line, displayed: true, isOfUnfinished: false });
  };
  const addRead = (expr: AstExpr, offset: number, unit: LuauAstUnit) => {
    if (isReadWithShown(read, expr, document) || isReadWithShown(inCode, expr, document)) return;
    const range = document.range(expr.location);
    const place = placeIn(unit, offset, new Offsets(starts, unit.lines), isWithin(inCode, range));
    if (place && needsFlow(expr, place.locals)) add(unit, { ...place, expr, line: 0, displayed: false, isOfUnfinished: isWithin(notFinished, range) });
  };
  let begun = 0;
  for (const { offset, expr, line = 0, shown, unread, display, choice, assigns, isInCode = false } of points) {
    while (begun < flowRanges.length && flowRanges[begun]!.from <= offset) begun++;
    let around = begun - 1;
    while (around >= 0 && flowRanges[around]!.to <= offset) around--;
    const flow = flowsByStart.get(flowRanges[around]?.from);
    if (!flow) continue;
    if (shown) addShown(shown, flow);
    else if (expr) addRead(expr, offset, flow);
    else if (unread) {
      if (display) notFinished.push(display);
      const place = placeIn(flow, offset, new Offsets(starts, flow.lines));
      if (place) add(flow, { ...place, ...unread, line });
    } else {
      const typed = typedFlowsByStart.get(flow.header!.from);
      for (const unit of typed ? [flow, typed] : [flow]) {
        if (choice) forgetAfter(choice, unit);
        else if (assigns) forgetAssigned(assigns, offset, unit, isInCode);
      }
    }
  }
  return { placed, inCode };
}

function returnsIn(expr: AstExpr): Position[] {
  const found: Position[] = [];
  visitAst(expr, {
    visit(node) {
      if (node instanceof AstStatReturn) found.push(node.location.begin);
      return true;
    },
  });
  return found;
}

export function unitStory(placed: readonly PlacedStatement[], text: string, offsets: Offsets): UnitStory {
  const statements = new Map<AstStatBlock, StoryStatement[]>();
  const returns: Position[] = [];
  const lines: number[] = [];
  const unfinished = new Set<number>();
  const key: string[] = [];
  for (const { block, at, locals, ...statement } of placed) {
    let others = statements.get(block);
    if (!others) statements.set(block, (others = []));
    const where = `${block.location.begin} ${at}`;
    if ("forgotten" in statement) {
      others.push({ at, forgotten: statement.forgotten });
      key.push(`forget ${where} ${statement.forgotten.map(({ name, location }) => `${name}@${location.begin}`).join(" ")}`);
      continue;
    }
    const { line: before } = statement;
    const { begin, end } = ("unfinished" in statement ? statement.unfinished : statement.expr).location;
    const from = offsets.of(new Position(before + begin.line, begin.column));
    const to = offsets.of(new Position(before + end.line, end.column));
    const firstLine = begin.line - STORY_LINES - lines.length;
    let use = "list";
    if ("unfinished" in statement) {
      others.push({ at, unfinished: statement.unfinished, members: statement.members, locals, firstLine });
      for (let line = begin.line; line <= end.line; line++) unfinished.add(line - firstLine);
    } else {
      const { expr, displayed } = statement;
      use = displayed ? "show" : "read";
      others.push({ at, expr, displayed, locals, firstLine });
      if (displayed) returns.push(...returnsIn(expr).map(({ line, column }) => new Position(line - firstLine, column)));
    }
    for (let line = begin.line; line <= end.line; line++) lines.push(before + line);
    key.push(`${use} ${where} ${begin.column} ${text.slice(from, to)}`);
  }
  const forLists = placed.every((statement) => "unfinished" in statement || ("expr" in statement && statement.isOfUnfinished));
  return { statements, returns, lines, unfinished, forLists, key: key.join("\n") };
}
