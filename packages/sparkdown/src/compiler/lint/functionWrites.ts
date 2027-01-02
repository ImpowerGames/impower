import { armsBeside, isAlternatorExpr } from "../typecheck/bridge/readLuauAst";
import type { AstExprAlternator } from "../typecheck/bridge/luauReadTypes";
import {
  AstExprCall,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatCompoundAssign,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatWhile,
  visitAst,
  type AstExpr,
  type AstLocal,
  type AstNode,
  type AstStat,
} from "../typecheck/luau/Ast";
import { armFlowOf } from "../typecheck/luau/DataFlowGraph";
import type { Location, Position } from "../typecheck/luau/Location";

interface Offsets {
  of(position: Position): number;
  range(location: Location): { from: number; to: number };
}

const LINE = 2 ** 24;
const of = ({ line, column }: Position): number => line * LINE + column;

export const inWrittenOrder: Offsets = { of, range: ({ begin, end }) => ({ from: of(begin), to: of(end) }) };

export interface Site {
  block: AstStatBlock;
  at: number;
  offset: number;
}

export interface ForgottenAt extends Site {
  forgotten: AstLocal[];
}

export interface WrittenLater {
  local: AstLocal;
  offset: number;
}

interface Frame {
  site: Site;
  loops: Site[];
  isCalledAtOnce: boolean;
}

function calledAtOnce({ func }: AstExprCall): AstExprFunction | undefined {
  let called: AstExpr = func;
  while (called instanceof AstExprGroup) called = called.expr;
  return called instanceof AstExprFunction ? called : undefined;
}

export const isLoop = (stat: AstStat): boolean => stat instanceof AstStatWhile || stat instanceof AstStatRepeat || stat instanceof AstStatFor || stat instanceof AstStatForIn;

const variablesOf = (stat: AstStat): readonly AstLocal[] => (stat instanceof AstStatFor ? [stat.variable] : stat instanceof AstStatForIn ? stat.vars : []);

function targetsOf(stat: AstStat): readonly AstExpr[] {
  if (stat instanceof AstStatAssign) return stat.vars;
  if (stat instanceof AstStatCompoundAssign) return [stat.variable];
  return stat instanceof AstStatFunction ? [stat.name] : [];
}

type Step = AstNode | (() => void);

export class FunctionWrites {
  readonly namesWrittenLater = new Set<string>();
  readonly forgotten: ForgottenAt[] = [];
  readonly assigned: { local: AstLocal; after: Site; offset: number }[] = [];
  readonly writtenLater = new Map<AstLocal, Site[]>();
  readonly targets: { local: AstLocal; isLater: boolean }[] = [];
  readonly declared = new Map<AstLocal, { frame: number; loops: number }>();
  private readonly frames: Frame[];
  private readonly steps: Step[] = [];
  private isInValueArm = false;

  constructor(
    root: AstStatBlock,
    private readonly offsets: Offsets,
  ) {
    this.frames = [{ site: { block: root, at: 0, offset: 0 }, loops: [], isCalledAtOnce: false }];
    this.block(root);
    for (let step = this.steps.pop(); step; step = this.steps.pop()) {
      if (typeof step === "function") step();
      else this.within(step);
    }
  }

  private next(steps: readonly Step[]): void {
    for (let at = steps.length - 1; at >= 0; at--) this.steps.push(steps[at]!);
  }

  private children(node: AstNode): void {
    const children: AstNode[] = [];
    visitAst(node, {
      visit: (inner) => {
        if (inner !== node) children.push(inner);
        return inner === node;
      },
    });
    this.next(children);
  }

  private get frame(): Frame {
    return this.frames[this.frames.length - 1]!;
  }

  private declare(locals: readonly AstLocal[]): void {
    if (this.isInValueArm) return;
    for (const local of locals) if (!local.annotation) this.declared.set(local, { frame: this.frames.length - 1, loops: this.frame.loops.length });
  }

  private block(block: AstStatBlock): void {
    const { frame } = this;
    const { site } = frame;
    const statements = block.body.map((stat, at) => () => {
      if (!this.isInValueArm) frame.site = { block, at, offset: this.offsets.of(stat.location.begin) };
      this.statement(stat);
    });
    this.next([...statements, () => void (frame.site = site)]);
  }

  private statement(stat: AstStat): void {
    const { frame } = this;
    const { site } = frame;
    const entersLoop = isLoop(stat) && !this.isInValueArm;
    if (entersLoop) frame.loops.push(site);
    this.declare(variablesOf(stat));
    if (stat instanceof AstStatLocalFunction) {
      this.declare([stat.name]);
      if (!this.isInValueArm) frame.site = { ...site, at: site.at + 1 };
    }
    const leave = () => {
      if (stat instanceof AstStatLocal) this.declare(stat.vars);
      frame.site = site;
      if (entersLoop) frame.loops.pop();
      for (const target of targetsOf(stat)) this.assign(target, stat);
    };
    this.next([...(stat instanceof AstStatRepeat ? this.repeated(stat, frame) : [this.entered(stat)]), leave]);
  }

  private entered(stat: AstStat): Step {
    const arms = armFlowOf(stat)?.blocks;
    return arms ? () => this.alternator((stat as AstStatExpr).expr as AstExprAlternator, arms, false) : stat;
  }

  private repeated({ body, condition }: AstStatRepeat, frame: Frame): Step[] {
    return [
      body,
      () => {
        if (!this.isInValueArm) frame.site = { block: body, at: body.body.length, offset: this.offsets.of(condition.location.begin) };
      },
      condition,
    ];
  }

  private within(node: AstNode): void {
    if (node instanceof AstStatBlock) this.block(node);
    else if (node instanceof AstExprFunction) this.function(node, false);
    else if (node instanceof AstExprCall) this.call(node);
    else if (isAlternatorExpr(node)) this.alternator(node, armsBeside(node)?.arms.map(({ block }) => block) ?? [], true);
    else this.children(node);
  }

  private call(call: AstExprCall): void {
    const func = calledAtOnce(call);
    if (func) this.next([() => this.function(func, true), ...call.args]);
    else this.children(call);
  }

  private alternator(expr: AstExprAlternator, arms: readonly AstStatBlock[], isValue: boolean): void {
    const { isInValueArm } = this;
    const condition = armsBeside(expr)?.condition?.expr;
    this.next([
      ...(condition ? [condition] : []),
      () => void (this.isInValueArm ||= isValue),
      ...arms,
      () => void (this.isInValueArm = isInValueArm),
    ]);
  }

  private function(func: AstExprFunction, isCalledAtOnce: boolean): void {
    this.frames.push({ site: this.frame.site, loops: [], isCalledAtOnce });
    this.declare([...(func.self ? [func.self] : []), ...func.args]);
    this.next([func.body, () => void this.frames.pop()]);
  }

  private assign(target: AstExpr, stat: AstStat): void {
    if (target instanceof AstExprLocal) this.targets.push({ local: target.local, isLater: this.frames.slice(2).some(({ isCalledAtOnce }) => !isCalledAtOnce) });
    if (target instanceof AstExprGlobal && this.frames.some(({ isCalledAtOnce }, depth) => depth > 0 && !isCalledAtOnce)) this.namesWrittenLater.add(target.name);
    const declared = target instanceof AstExprLocal ? this.declared.get(target.local) : undefined;
    if (!(target instanceof AstExprLocal) || !declared) return;
    const { local } = target;
    const around = this.frames.slice(declared.frame, -1);
    const isLater = this.frames.slice(declared.frame + 1).some(({ isCalledAtOnce }) => !isCalledAtOnce);
    if (isLater) {
      const site = around[0]!.loops[declared.loops] ?? around[0]!.site;
      const known = this.writtenLater.get(local) ?? [];
      if (!known.some(({ block, at }) => block === site.block && at === site.at)) {
        this.writtenLater.set(local, [...known, site]);
        this.forgotten.push({ ...site, forgotten: [local] });
      }
    } else for (const { site } of around) this.forgotten.push({ ...site, forgotten: [local] });
    if (this.isInValueArm) return;
    const { site } = this.frame;
    const { from, to } = this.offsets.range(stat.location);
    this.assigned.push({ local, after: { ...site, at: site.at + 1, offset: to }, offset: from });
  }
}

export const inPlaceOrder = (a: Pick<Site, "at" | "offset">, b: Pick<Site, "at" | "offset">): number => a.offset - b.offset || a.at - b.at;

export const laterWrites = ({ writtenLater }: FunctionWrites): WrittenLater[] =>
  [...writtenLater].flatMap(([local, sites]) => sites.map(({ offset }) => ({ local, offset })));

export const forgottenByFunctions = (root: AstStatBlock, offsets: Offsets): ForgottenAt[] => forgottenBy(new FunctionWrites(root, offsets));

export function forgottenBy(writes: FunctionWrites, writtenElsewhere: readonly WrittenLater[] = []): ForgottenAt[] {
  const { forgotten, assigned } = writes;
  const first = new Map<AstLocal, number>();
  const written = [...writtenElsewhere, ...laterWrites(writes)];
  for (const { local, offset } of written) first.set(local, Math.min(offset, first.get(local) ?? offset));
  const afterwards = assigned.filter(({ local, offset }) => (first.get(local) ?? Infinity) <= offset);
  return [...forgotten, ...afterwards.map(({ local, after }) => ({ ...after, forgotten: [local] }))];
}

export function namesWrittenLater(expr: AstExpr): ReadonlySet<string> {
  return new FunctionWrites(new AstStatBlock(expr.location, [new AstStatExpr(expr.location, expr)]), inWrittenOrder).namesWrittenLater;
}
