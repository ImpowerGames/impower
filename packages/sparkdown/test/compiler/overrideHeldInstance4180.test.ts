import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { errorsOf, MAIN_URI, programCompiler, programSession, warningsOf } from "../program/programHarness";

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const live = (program: SparkProgram) =>
  buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>;

const WARE = `define ware {
  store price = 1
}
`;
const HELD = "store cost = ware.price + 0\n";
const TOOL = `define tool {
  cost = cost
}
`;
const OVERRIDE = `override ware {
  price = 7
}
`;

const storedCost = ({ chunkStore }: SparkdownCompiler) =>
  (chunkStore!.declarationVm!.global("cost") as { value?: unknown }).value;

const costIn = (program: SparkProgram) => live(program)["tool"]?.["$default"].cost;

describe("a variable a definition reads follows the override of another file", () => {
  test.each([
    ["the override", WARE + HELD + TOOL, OVERRIDE],
    ["the kind and its override", HELD + TOOL, WARE + OVERRIDE],
    ["the variable and its reader", WARE + OVERRIDE, HELD + TOOL],
    ["the reader", WARE + HELD + OVERRIDE, TOOL],
  ])("%s", (_name, main, other) => {
    const { program } = programCompiler(
      { [MAIN_URI]: main + SCENE, [OTHER_URI]: other },
      { seedBuiltinsIntoStory: true },
    ).compile();
    expect([errorsOf(program), warningsOf(program)]).toEqual([[], []]);
    expect(costIn(program)).toBe(7);
  });
});

test("a variable a definition reads follows the override of a built-in definition", () => {
  const { program } = programCompiler(
    {
      [MAIN_URI]: `store distance = config.assets.predict_distance + 0
define tool {
  cost = distance
}
override config.assets {
  predict_distance = 77
}
${SCENE}`,
    },
    { seedBuiltinsIntoStory: true },
  ).compile();
  expect(errorsOf(program)).toEqual([]);
  expect(costIn(program)).toBe(77);
});

test("editing what reads the variable matches a cold compile", () => {
  const session = programSession(`${WARE}${HELD}${OVERRIDE}${SCENE}`);
  const steps: [string, string, unknown, number][] = [
    ["\nscene start", `${TOOL}\nscene start`, 7, 7],
    ["price = 7", "price = 8", 8, 8],
    ["Hello.", "Hello again.", 8, 8],
    [TOOL, "", undefined, 8],
    ["\nscene start", `${TOOL}\nscene start`, 8, 8],
    [OVERRIDE.replace("7", "8"), "", 1, 1],
    ["\nscene start", `${OVERRIDE}\nscene start`, 7, 7],
    ["ware.price + 0", "ware.price + 1", 8, 8],
  ];
  for (const [before, after, cost, stored] of steps) {
    session.edit(before, after);
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    expect(costIn(session.program)).toEqual(cost);
    expect(storedCost(session.compiler)).toBe(stored);
    expect(live(session.program)).toEqual(live(fresh));
    expect(session.program.context).toEqual(fresh.context);
    expect([errorsOf(session.program), warningsOf(session.program)]).toEqual([errorsOf(fresh), warningsOf(fresh)]);
  }
});
