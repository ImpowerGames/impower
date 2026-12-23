import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("math functions two correct VMs can round differently", () => {
  test.for<[string, number]>([
    ["math.sin(1)", 0.8414709848078965],
    ["math.exp(1)", 2.718281828459045],
    ["math.pow(2, 0.5)", 1.4142135623730951],
  ])("%s", ([expression, expected], context) => {
    const { errorMessages, output, returnedOK } = runConformanceSource(`display(${expression})`, context);
    expect(errorMessages).toEqual([]);
    expect(returnedOK).toBe(true);
    expect(Number(output.split("\n")[0])).toBeCloseTo(expected, 12);
  });
});
