import { afterEach, describe, expect, test, vi } from "vitest";
import {
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprLocal,
  AstExprSparkdownConditionalAlternator,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatWhile,
  type AstExpr,
  type AstStat,
} from "../../src/compiler/typecheck/luau/Ast";
import { Location, Position } from "../../src/compiler/typecheck/luau/Location";

const valueArms = vi.hoisted(() => new Map<unknown, unknown>());
vi.mock("../../src/compiler/typecheck/bridge/readAlternatorArms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/typecheck/bridge/readAlternatorArms")>();
  return { ...actual, armsBeside: (expr: Parameters<typeof actual.armsBeside>[0]) => valueArms.get(expr) ?? actual.armsBeside(expr) };
});
const { FunctionWrites, inWrittenOrder } = await import("../../src/compiler/lint/functionWrites");

const DEPTH = 20_000;
const SHALLOW = 3;

const at = new Location(new Position(1, 0), new Position(1, 1));
const local = (name: string) => new AstLocal(name, at, undefined, 0, 0, undefined);
const yes = new AstExprConstantBool(at, true);
const one = new AstExprConstantNumber(at, 1);
const block = (...body: AstStat[]) => new AstStatBlock(at, body);
const func = (body: AstStatBlock) => new AstExprFunction(at, [], [], [], undefined, [], false, at, body, 0, "", undefined, undefined, undefined);
const call = (called: AstExpr, ...args: AstExpr[]) => new AstExprCall(at, called, args, false, [], at);
const use = new AstExprGlobal(at, "use");
const source = {} as ConstructorParameters<typeof AstExprSparkdownConditionalAlternator>[1];

function armsInCode(inner: AstStatBlock): AstStat {
  const expr = new AstExprSparkdownConditionalAlternator(at, source, { expr: yes });
  expr.armFlow = { blocks: [inner], alwaysRunsOne: false };
  return new AstStatExpr(at, expr);
}

function armsOfValue(inner: AstStatBlock): AstStat {
  const expr = new AstExprSparkdownConditionalAlternator(at, source);
  valueArms.set(expr, { condition: { expr: yes }, arms: [{ block: inner }] });
  return new AstStatExpr(at, new AstExprGroup(at, expr));
}

type Nest = (inner: AstStatBlock) => AstStat;

const STATEMENTS: Record<string, Nest> = {
  "`do` blocks": (inner) => inner,
  "`if` branches": (inner) => new AstStatIf(at, yes, inner, undefined, at, undefined),
  "`else` branches": (inner) => new AstStatIf(at, yes, block(), inner, at, at),
  "`while` loops": (inner) => new AstStatWhile(at, yes, inner, true, at),
  "`repeat` loops": (inner) => new AstStatRepeat(at, yes, inner),
  "`for` loops": (inner) => new AstStatFor(at, local("i"), one, one, undefined, inner, true, at),
  "`for in` loops": (inner) => new AstStatForIn(at, [local("k")], [use], inner, true, at, true, at),
  functions: (inner) => new AstStatLocalFunction(at, local("f"), func(inner)),
  "functions called at once": (inner) => new AstStatExpr(at, call(new AstExprGroup(at, func(inner)))),
  "functions in a call's arguments": (inner) => new AstStatExpr(at, call(use, func(inner))),
  "arms of a statement": armsInCode,
  "arms of a value": armsOfValue,
};

const EXPRESSIONS: Record<string, (inner: AstExpr) => AstExpr> = {
  "a call's arguments": (inner) => call(use, one, inner),
  "arguments of functions called at once": (inner) => call(func(block()), inner),
  "called values": (inner) => call(new AstExprIndexExpr(at, inner, one)),
  parentheses: (inner) => new AstExprGroup(at, inner),
};

function nested<T>(depth: number, innermost: T, nest: (inner: T) => T): T {
  let node = innermost;
  for (let level = 0; level < depth; level++) node = nest(node);
  return node;
}

function found(depth: number, nest: (depth: number, innermost: AstStatBlock) => AstStat) {
  const outer = local("outer");
  const inner = local("inner");
  const innermost = block(
    new AstStatLocal(at, [inner], [one], at),
    new AstStatAssign(at, [new AstExprLocal(at, outer, true), new AstExprGlobal(at, "written")], [one, one]),
  );
  const last = new AstStatLocal(at, [local("last")], [one], at);
  const writes = new FunctionWrites(block(new AstStatLocal(at, [outer], [one], at), nest(depth, innermost), last), inWrittenOrder);
  const inserted = writes.declared.get(inner);
  return {
    framesOfInner: inserted && inserted.frame / depth,
    loopsOfInner: inserted && inserted.loops / depth,
    isLastInTheFirstFrame: [...writes.declared].at(-1)![0] === last.vars[0] && writes.declared.get(last.vars[0]!)!.frame === 0 && writes.declared.get(last.vars[0]!)!.loops === 0,
    assigned: writes.assigned.map(({ local: { name }, after }) => `${name} ${after.at} ${after.block === innermost}`),
    laterAt: (writes.writtenLater.get(outer) ?? []).map((site) => site.at),
    firstForgottenAt: writes.forgotten.slice(0, 2).map((site) => site.at),
    namesWrittenLater: [...writes.namesWrittenLater],
  };
}

afterEach(() => valueArms.clear());

describe("what functions assign is found at any depth of nesting (I-5135)", () => {
  test.each(Object.entries(STATEMENTS))("in %s", (_kind, nest) => {
    const inStatements = (depth: number, innermost: AstStatBlock) => nested(depth, innermost, (inner) => block(nest(inner)));
    const shallow = found(SHALLOW, inStatements);
    expect(shallow.isLastInTheFirstFrame).toBe(true);
    expect(found(DEPTH, inStatements)).toEqual(shallow);
  });

  test.each(Object.entries(EXPRESSIONS))("in %s", (_kind, nest) => {
    const inExpressions = (depth: number, innermost: AstStatBlock) => new AstStatExpr(at, nested<AstExpr>(depth, func(innermost), nest));
    const shallow = found(1, inExpressions);
    expect(shallow.laterAt).toEqual([1]);
    expect(shallow.namesWrittenLater).toEqual(["written"]);
    expect(shallow.framesOfInner).toBe(1);
    expect(found(DEPTH, inExpressions)).toEqual({ ...shallow, framesOfInner: 1 / DEPTH });
  });

  test("the statements of every kind of nesting are told apart", () => {
    const summary = Object.fromEntries(
      Object.entries(STATEMENTS).map(([kind, nest]) => {
        const { framesOfInner, loopsOfInner, assigned, laterAt } = found(SHALLOW, (depth, innermost) => nested(depth, innermost, (inner) => block(nest(inner))));
        return [kind, { framesOfInner, loopsOfInner, assigned: assigned.length, laterAt }];
      }),
    );
    const inBlocks = { framesOfInner: 0, loopsOfInner: 0, assigned: 1, laterAt: [] };
    const inLoops = { ...inBlocks, loopsOfInner: 1 };
    const inFunctions = { ...inBlocks, framesOfInner: 1, laterAt: [0] };
    expect(summary).toEqual({
      "`do` blocks": inBlocks,
      "`if` branches": inBlocks,
      "`else` branches": inBlocks,
      "`while` loops": inLoops,
      "`repeat` loops": inLoops,
      "`for` loops": inLoops,
      "`for in` loops": inLoops,
      functions: { ...inFunctions, laterAt: [1] },
      "functions called at once": { ...inFunctions, laterAt: [] },
      "functions in a call's arguments": inFunctions,
      "arms of a statement": inBlocks,
      "arms of a value": { framesOfInner: undefined, loopsOfInner: undefined, assigned: 0, laterAt: [] },
    });
  });
});
