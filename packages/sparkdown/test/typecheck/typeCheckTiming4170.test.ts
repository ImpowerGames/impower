import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgramTypeChecks, type TypeCheckStats } from "../../src/typecheck/ProgramTypeChecks";
import { newCompiler, URI } from "../analysis-backend/analysisSession";
import { HeldAnalysis } from "./heldAnalysis";

const encoding = vi.hoisted(() => ({ steps: 0, step: () => {} }));

vi.mock("../../src/analysis-backend/encodeUnitAst", async (original) => {
  const actual = await original<typeof import("../../src/analysis-backend/encodeUnitAst")>();
  return {
    ...actual,
    encodeUnitAst: (...args: Parameters<typeof actual.encodeUnitAst>) => {
      encoding.steps++;
      encoding.step();
      return actual.encodeUnitAst(...args);
    },
  };
});

const LIMIT = 240_000;
const STEP = 1_000_000;
const SOURCE = ["---", "typecheck: strict", "---", "scene start", '  local n: number = "text"', "  local kept = 1", "end", ""].join("\n");
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

function skippingClock() {
  const real = performance.now.bind(performance);
  let skipped = 0;
  vi.spyOn(performance, "now").mockImplementation(() => real() + skipped);
  return { skip: () => void (skipped += STEP) };
}

function start() {
  const checks = new ProgramTypeChecks(new HeldAnalysis().backend, { checkDeadlineMs: 60_000 });
  live.push(checks);
  const compiler = newCompiler({ [URI]: SOURCE });
  const requested = () => compiler.validation.typeCheckRequest(compiler.compile({ textDocument: { uri: URI } }).program)!;
  const check = async (request = requested()) => {
    const outcome = await checks.check(request);
    if (outcome.status !== "checked") throw new Error(outcome.status);
    return { stats: outcome.stats!, codes: Object.values(outcome.diagnostics).flatMap((list) => list.map(({ code }) => code)) };
  };
  return { requested, check };
}

const steps = (ms: number) => Math.floor(ms / STEP);

const timed = (stats: TypeCheckStats) => ({
  inputs: steps(stats.inputsMs),
  read: steps(stats.readMs),
  encoded: steps(stats.update?.conversionMs ?? 0),
  waited: steps(stats.waitMs),
  opened: steps(stats.openMs),
});

describe("the time of a type check on the side that asks for it (I-4170)", () => {
  it("times the reading of the documents and the encoding of the units where each runs", async () => {
    const { requested, check } = start();
    const clock = skippingClock();
    const request = requested();
    let reads = 0;
    const documents = request.documents.map((document) => ({
      ...document,
      get tree() {
        reads++;
        clock.skip();
        return document.tree;
      },
    }));
    encoding.steps = 0;
    encoding.step = clock.skip;
    const { stats, codes } = await check({ ...request, documents });
    encoding.step = () => {};

    const { inputs, read, encoded, waited, opened } = timed(stats);
    expect(codes).toEqual(["TypeMismatch"]);
    expect(encoding.steps).toBe(stats.sentUnits);
    expect({ encoded, waited, opened }).toEqual({ encoded: stats.sentUnits, waited: 0, opened: 0 });
    expect(inputs).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(0);
    expect(inputs + read).toBe(reads);
  }, LIMIT);

  it("reports no encoding for a check that sends no unit, and the same warnings", async () => {
    const { check } = start();
    const first = await check();
    const again = await check();
    expect(first.stats.sentUnits).toBeGreaterThan(0);
    expect(again.stats).toMatchObject({ sentUnits: 0, checkedUnits: 0, update: undefined, check: undefined });
    expect(again.codes).toEqual(first.codes);
  }, LIMIT);
});
