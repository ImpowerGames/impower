import { describe, expect, test } from "vitest";
import { compileScript, recordedScript, warningsOf } from "./programHarness";

const SCRIPT = `function floor_of_more()
  return FLOOR(1.5, 9)
end
function least_of_more()
  return MIN(1, 2, 3)
end
function most_of_more()
  return MAX(1, 2, 3)
end
function power_of_more()
  return POW(2, 3, 4)
end
function floor_of_none()
  return FLOOR()
end
function least_of_one()
  return MIN(4)
end
`;

const called = (name: string, context: Parameters<typeof recordedScript>[1]) =>
  recordedScript(SCRIPT, context).perform({ op: "call", name, args: [] });

describe("an operator called by its name with another number of values than it takes (I-3037)", () => {
  test("the compiler warns of the count and compiles the call", () => {
    const warnings = warningsOf(compileScript(SCRIPT).program).map(([, message]) => message);

    expect(warnings.filter((message) => message.includes("should take"))).toEqual([
      "FLOOR should take 1 parameter, got 2",
      "MIN should take 2 parameters, got 3",
      "MAX should take 2 parameters, got 3",
      "POW should take 2 parameters, got 3",
      "FLOOR should take 1 parameter, got 0",
      "MIN should take 2 parameters, got 1",
    ]);
  });

  test.for([
    ["floor_of_more", 1],
    ["least_of_more", 1],
    ["most_of_more", 2],
    ["power_of_more", 8],
  ] as const)("%s takes the first values it has a place for", ([name, value], context) => {
    const record = called(name, context);

    expect(record).toMatchObject({ ok: true, values: [value] });
  });

  test.for(["floor_of_none", "least_of_one"] as const)("%s has no value for an operand", (name, context) => {
    const record = called(name, context);

    expect(record).toMatchObject({ ok: false });
  });
});
