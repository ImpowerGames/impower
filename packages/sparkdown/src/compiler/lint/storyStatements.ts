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
import { forgottenBy, FunctionWrites, inPlaceOrder, isLoop, laterWrites, type ForgottenAt, type Site, type WrittenLater } from "./functionWrites";
import type { NameRange } from "./luauNames";
import { lastFrom, Offsets } from "./luauLintSupport";
import { reachedPoints, type ReachedPoint } from "./storyJumps";
import { alternatorsInCode, isReadWithShown, ownNamesIn, type ShownRange } from "./shownAlternators";

interface Place {
  block: AstStatBlock;
  at: number;
  locals: ReadonlyMap<string, AstLocal>;
  repeated: ReadonlyMap<AstLocal, Site>;
}

type Unfinished = Pick<UnfinishedDisplay, "unfinished" | "members">;

type PlacedRead = Place & { offset: number } & ({ expr: AstExpr; line: number; displayed: boolean; isOfUnfinished: boolean } | (Unfinished & { line: number }));

export type PlacedStatement = PlacedRead | ForgottenAt;

export interface PlacedStory {
  placed: ReadonlyMap<LuauAstUnit, readonly PlacedStatement[]>;
  inCode: readonly ShownRange[];
  forgottenAlone(root: AstStatBlock, lines?: number[]): PlacedStatement[];
}

interface CodeRange extends ShownRange {
  unit: LuauAstUnit;
}

interface WrittenIn {
  name: string;
  offset: number;
  from?: LuauAstUnit;
  flow?: number;
  isOnce?: boolean;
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

function enter(stat: AstStat, offset: number, offsets: Offsets, isInCode: boolean): { block: AstStatBlock; locals: readonly AstLocal[]; isRepeated: boolean } | undefined {
  const func = isInCode ? functionAt(stat, offset, offsets) : undefined;
  if (func) {
    const around = stat instanceof AstStatRepeat ? stat.body.body.flatMap(declaredBy) : stat instanceof AstStatLocalFunction ? [stat.name] : [];
    return { block: func.body, locals: [...around, ...(func.self ? [func.self] : []), ...func.args], isRepeated: true };
  }
  const arms = isInCode ? armFlowOf(stat)?.blocks : undefined;
  const block = arms ? arms.find((arm) => holds(arm, offset, offsets)) : blockAt(stat, offset, offsets);
  const isInHeader = isInCode && !!block && offset < offsets.of(block.location.begin);
  return block && !isInHeader ? { block, locals: loopVariables(stat), isRepeated: isLoop(stat) } : undefined;
}

function placeIn(unit: LuauAstUnit, offset: number, offsets: Offsets, isInCode = false): Place | undefined {
  const [flow] = unit.root.body;
  const locals = new Map<string, AstLocal>();
  const repeated = new Map<AstLocal, Site>();
  const declare = (names: readonly AstLocal[]) => names.forEach((local) => locals.set(local.name, local));
  let block = unit.root;
  if (unit.header) {
    if (!(flow instanceof AstStatLocalFunction)) return undefined;
    declare(flow.func.args);
    block = flow.func.body;
  }
  for (let at = 0; ; at++) {
    const stat = block.body[at];
    const range = stat && offsets.range(stat.location);
    if (!range || range.from >= offset) return { block, at, locals, repeated };
    if (offset < range.to) {
      const inner = enter(stat, offset, offsets, isInCode);
      if (!inner) return isInCode ? { block, at, locals, repeated } : undefined;
      if (inner.isRepeated) for (const local of locals.values()) if (!repeated.has(local)) repeated.set(local, { block, at, offset: range.from });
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

function localsOfScene({ header, root }: LuauAstUnit, scene: number): AstLocal[] {
  const [flow] = root.body;
  if (!(flow instanceof AstStatLocalFunction)) return [];
  const { args, body: { body } } = flow.func;
  if (header?.from === scene) return [...args, ...body.flatMap(declaredBy)];
  const [first] = body;
  const isOfScene = first instanceof AstStatLocal && first.vars.every(({ location: { begin, end } }) => begin.equals(end));
  return [...args, ...(isOfScene ? first.vars : [])];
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

function alternatorsOf(unit: LuauAstUnit, offsets: Offsets): CodeRange[] {
  return alternatorsInCode(unit.root, offsets).map((range) => ({ ...range, unit }));
}

function isReportedIn({ unit: { reportedIn, lines }, from, to }: CodeRange, starts: number[]): boolean {
  return !reportedIn || reportedIn.some((location) => isWithin([new Offsets(starts, lines).range(location)], { from, to }));
}

class PlacedStatements {
  readonly placed = new Map<LuauAstUnit, PlacedStatement[]>();
  private readonly assigned = new Map<LuauAstUnit, AssignedLocal[]>();
  private readonly writtenElsewhere = new Map<LuauAstUnit, WrittenLater[]>();
  private readonly writtenIn = new Map<number, WrittenIn[]>();
  private readonly targets = new Map<LuauAstUnit, { local: AstLocal; isLater: boolean }[]>();
  private readonly written = new Map<number, ReadonlyMap<string, boolean>>();
  private readonly byHeader = new Map<number | undefined, LuauAstUnit[]>();
  private readonly defined: readonly { names: readonly string[]; line: number; offset: number }[];

  constructor(
    private readonly units: readonly LuauAstUnit[],
    private readonly starts: number[],
    definedValues: readonly AstExpr[],
  ) {
    for (const unit of units) this.byHeader.set(unit.header?.from, [...this.unitsIn(unit.header?.from), unit]);
    const document = new Offsets(starts, undefined);
    this.defined = definedValues.flatMap((value) => {
      const { begin } = value.location;
      const { assigned } = ownNamesIn(value);
      return assigned.length > 0 ? [{ names: assigned, line: begin.line, offset: document.of(begin) }] : [];
    });
  }

  add(unit: LuauAstUnit, statement: PlacedStatement): void {
    const others = this.placed.get(unit);
    if (others) others.push(statement);
    else this.placed.set(unit, [statement]);
  }

  unitsBeside({ header }: LuauAstUnit): readonly LuauAstUnit[] {
    return this.unitsIn(header?.from);
  }

  private unitsIn(flow: number | undefined): readonly LuauAstUnit[] {
    return this.byHeader.get(flow) ?? [];
  }

  offsetsOf({ lines }: LuauAstUnit): Offsets {
    return new Offsets(this.starts, lines);
  }

  forgetAssigned(names: readonly string[], offset: number, unit: LuauAstUnit, isInCode: boolean): Place | undefined {
    const place = placeIn(unit, offset, this.offsetsOf(unit), isInCode);
    const forgotten = names.flatMap((name) => place?.locals.get(name) ?? []);
    if (place && forgotten.length) this.add(unit, { ...place, offset, forgotten });
    this.assign(unit, forgotten, false);
    return place;
  }

  forgetAfter(choice: NameRange, unit: LuauAstUnit): void {
    const offsets = this.offsetsOf(unit);
    let writes = this.assigned.get(unit);
    if (!writes) this.assigned.set(unit, (writes = assignedLocals(unit, offsets)));
    const inChoice = new Set(writes.filter((write) => choice.from <= write.offset && write.offset < choice.to).map(({ local }) => local));
    const place = inChoice.size ? placeIn(unit, choice.to, offsets) : undefined;
    const forgotten = [...inChoice].filter((local) => place?.locals.get(local.name) === local);
    if (place && forgotten.length) this.add(unit, { ...place, offset: choice.to, forgotten });
  }

  forgetShown({ assigned, writtenLater, to }: DisplayedExpression, unit: LuauAstUnit): void {
    this.forgetLater(writtenLater, to, unit, this.forgetAssigned(assigned, to, unit, false));
  }

  isLocal(name: string, flow: number, at: number): boolean {
    const [unit] = this.unitsIn(flow);
    return !!unit && !!placeIn(unit, at, this.offsetsOf(unit), true)?.locals.has(name);
  }

  forgetInFlows(points: readonly ReachedPoint[]): void {
    const writes = new Map(this.units.map((unit) => [unit, new FunctionWrites(unit.root, this.offsetsOf(unit))]));
    for (const [from, found] of writes) {
      const offsets = this.offsetsOf(from);
      for (const { local, offset } of laterWrites(found)) this.writeIn(offsets.of(local.location.begin), { name: local.name, offset, from });
      this.forgetDefined(from);
      this.targets.set(from, [...(this.targets.get(from) ?? []), ...found.targets]);
    }
    for (const point of points) this.forgetAt(point);
    for (const [unit, found] of writes) this.forgetIn(unit, found);
  }

  private forgetAt({ scene, flow, offset, writers }: ReachedPoint): void {
    const written = new Map<number, WrittenIn>();
    for (const writer of writers) {
      const before = writer === scene ? offset : Math.min(offset, writer);
      for (const [name, isLater] of this.writesIn(writer, scene)) {
        const declaredAt = this.declaredAt(scene, name, before);
        if (declaredAt === undefined) continue;
        const isOnce = !isLater && written.get(declaredAt)?.isOnce !== false;
        written.set(declaredAt, { name, offset, flow, isOnce });
      }
    }
    for (const [declaredAt, entry] of written) this.writeIn(declaredAt, entry);
  }

  private writesIn(flow: number, scene: number): ReadonlyMap<string, boolean> {
    const known = this.written.get(flow);
    if (known) return known;
    const written = new Map<string, boolean>();
    this.written.set(flow, written);
    for (const unit of this.unitsIn(flow)) {
      const ofScene = new Set(localsOfScene(unit, scene));
      for (const { local, isLater } of this.targets.get(unit) ?? []) if (ofScene.has(local)) written.set(local.name, isLater || !!written.get(local.name));
    }
    return written;
  }

  private declaredAt(scene: number, name: string, before: number): number | undefined {
    const [unit] = this.unitsIn(scene);
    if (!unit) return undefined;
    const offsets = this.offsetsOf(unit);
    return localsOfScene(unit, scene)
      .filter((local) => local.name === name)
      .map(({ location }) => offsets.of(location.begin))
      .findLast((at) => at < before);
  }

  private writeIn(declaredAt: number, written: WrittenIn): void {
    this.writtenIn.set(declaredAt, [...(this.writtenIn.get(declaredAt) ?? []), written]);
  }

  private assign(unit: LuauAstUnit, locals: readonly AstLocal[], isLater: boolean): void {
    this.targets.set(unit, [...(this.targets.get(unit) ?? []), ...locals.map((local) => ({ local, isLater }))]);
  }

  forgottenAlone(root: AstStatBlock, lines?: number[]): PlacedStatement[] {
    const unit: LuauAstUnit = { kind: "block", root, errors: [], hotcomments: [], statements: [], ...(lines && { lines }) };
    const offsets = this.offsetsOf(unit);
    for (const { assigned, from } of alternatorsInCode(root, offsets)) if (assigned.length > 0) this.forgetAssigned(assigned, from, unit, true);
    this.forgetDefined(unit);
    this.forgetIn(unit, new FunctionWrites(root, offsets));
    const forgotten = this.placed.get(unit) ?? [];
    this.placed.delete(unit);
    this.writtenElsewhere.delete(unit);
    this.targets.delete(unit);
    return forgotten;
  }

  private forgetDefined(unit: LuauAstUnit): void {
    const offsets = this.offsetsOf(unit);
    const first = offsets.line(unit.root.location.begin);
    const last = offsets.line(unit.root.location.end);
    for (const { names, line, offset } of this.defined) {
      if (first <= line && line <= last) this.forgetLater(names, offset, unit, placeIn(unit, offset, offsets, true));
    }
  }

  private forgetIn(unit: LuauAstUnit, found: FunctionWrites): void {
    const offsets = this.offsetsOf(unit);
    for (const local of found.declared.keys()) {
      for (const { name, offset, from, flow, isOnce } of this.writtenIn.get(offsets.of(local.location.begin)) ?? []) {
        if (name !== local.name || from === unit || (flow !== undefined && flow !== unit.header?.from)) continue;
        const place = placeIn(unit, offset, offsets, true);
        if (!place || (flow === undefined && place.locals.get(name) !== local)) continue;
        const site = (flow !== undefined && !isOnce && place.repeated.get(local)) || { block: place.block, at: place.at, offset };
        this.add(unit, { ...site, forgotten: [local] });
        if (!isOnce) this.writeLater(unit, { local, offset: site.offset });
      }
    }
    const statements = [...forgottenBy(found, this.writtenElsewhere.get(unit)), ...(this.placed.get(unit) ?? [])];
    if (statements.length > 0) this.placed.set(unit, statements.sort(inPlaceOrder));
  }

  private writeLater(unit: LuauAstUnit, written: WrittenLater): void {
    this.writtenElsewhere.set(unit, [...(this.writtenElsewhere.get(unit) ?? []), written]);
  }

  private forgetLater(names: Iterable<string>, offset: number, unit: LuauAstUnit, place: Place | undefined): void {
    for (const name of names) {
      const local = place?.locals.get(name);
      if (local) this.assign(unit, [local], true);
      if (!place || !local || local.annotation) continue;
      const site = place.repeated.get(local) ?? { block: place.block, at: place.at, offset };
      this.add(unit, { ...site, forgotten: [local] });
      this.writeLater(unit, { local, offset: site.offset });
    }
  }
}

interface StoryPoint {
  offset: number;
  expr?: AstExpr;
  line?: number;
  shown?: DisplayedExpression;
  unread?: Unfinished;
  display?: NameRange;
  choice?: NameRange;
  assigns?: DisplayedExpression;
}

function storyPoints({ outside, displayed, unfinished, choices }: DocumentLintFacts, document: Offsets): StoryPoint[] {
  return [
    ...displayed.map((shown) => ({ offset: shown.from, shown })),
    ...displayed.filter(({ assigned }) => assigned.length > 0).map((assigns) => ({ offset: assigns.to, assigns })),
    ...unfinished.map(({ unfinished, members, line, from, to }) => ({ offset: from, unread: { unfinished, members }, line, display: { from, to } })),
    ...choices.map((choice) => ({ offset: choice.to, choice })),
    ...outside.flatMap(({ expr, statements, method, ignored }) =>
      statements || method || ignored || !readsMember(expr) ? [] : [{ offset: document.of(expr.location.begin), expr }],
    ),
  ].sort((a, b) => a.offset - b.offset);
}

export function placeStory({ prelude, flows, emptyFlows, definitions, definitionFunctions, flowRanges }: LuauAstUnits, facts: DocumentLintFacts, starts: number[], isScene: (name: string) => boolean): PlacedStory {
  const document = new Offsets(starts, undefined);
  const flowsByStart = new Map([...flows, ...emptyFlows].map((flow) => [flow.header?.from, flow.withArms ?? flow]));
  const units = [prelude, ...flows, ...emptyFlows, ...definitions, ...definitionFunctions].map((unit) => unit.withArms ?? unit);
  const statements = new PlacedStatements(units, starts, facts.defineValues);
  const alternators = units.flatMap((unit) => alternatorsOf(unit, statements.offsetsOf(unit)));
  const inCode = alternators.filter((range) => isReportedIn(range, starts)).sort((a, b) => a.from - b.from);
  const declared = namesDeclaredIn(prelude);
  const needsFlow = (expr: AstExpr, locals: Place["locals"]) => globalsIn(expr).some(({ name }) => locals.has(name) || declared.has(name)) || [...typeNamesIn(expr)].some((name) => declared.has(name));
  const read: ShownRange[] = [];
  const notFinished: NameRange[] = [];
  const addShown = (shown: DisplayedExpression, unit: LuauAstUnit) => {
    const place = placeIn(unit, shown.from, statements.offsetsOf(unit));
    if (!place) return;
    read.push(shown);
    statements.add(unit, { ...place, offset: shown.from, expr: shown.expr, line: shown.line, displayed: true, isOfUnfinished: false });
  };
  const addRead = (expr: AstExpr, offset: number, flow: LuauAstUnit | undefined) => {
    if (isReadWithShown(read, expr, document) || isReadWithShown(inCode, expr, document)) return;
    const range = document.range(expr.location);
    const code = isWithin(inCode, range) ? lastFrom(inCode, offset) : undefined;
    const unit = code?.unit ?? flow;
    const place = unit && placeIn(unit, offset, statements.offsetsOf(unit), !!code);
    const isAtTopLevel = prelude.kind === "prelude" && place?.block === prelude.root;
    if (place && !isAtTopLevel && needsFlow(expr, place.locals)) statements.add(unit, { ...place, offset, expr, line: 0, displayed: false, isOfUnfinished: isWithin(notFinished, range) });
  };
  let begun = 0;
  for (const { offset, expr, line = 0, shown, unread, display, choice, assigns } of storyPoints(facts, document)) {
    while (begun < flowRanges.length && flowRanges[begun]!.from <= offset) begun++;
    let around = begun - 1;
    while (around >= 0 && flowRanges[around]!.to <= offset) around--;
    const flow = flowsByStart.get(flowRanges[around]?.from);
    if (expr) addRead(expr, offset, flow);
    if (!flow || expr) continue;
    if (shown) addShown(shown, flow);
    else if (unread) {
      if (display) notFinished.push(display);
      const place = placeIn(flow, offset, statements.offsetsOf(flow));
      if (place) statements.add(flow, { ...place, offset, ...unread, line });
    } else {
      for (const unit of statements.unitsBeside(flow)) {
        if (choice) statements.forgetAfter(choice, unit);
        else if (assigns) statements.forgetShown(assigns, unit);
      }
    }
  }
  for (const { assigned, from, unit } of alternators) if (assigned.length > 0) statements.forgetAssigned(assigned, from, unit, true);
  statements.forgetInFlows(reachedPoints(flowRanges, facts.jumps, { isScene, isLocal: (name, flow, at) => statements.isLocal(name, flow, at) }));
  return { placed: statements.placed, inCode, forgottenAlone: (root, lines) => statements.forgottenAlone(root, lines) };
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
  for (const statement of placed) {
    const { block, at } = statement;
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
      others.push({ at, unfinished: statement.unfinished, members: statement.members, locals: statement.locals, firstLine });
      for (let line = begin.line; line <= end.line; line++) unfinished.add(line - firstLine);
    } else {
      const { expr, displayed, locals } = statement;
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
