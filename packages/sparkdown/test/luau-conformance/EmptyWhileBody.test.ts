import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";
import { diagnoseDetailed } from "./diagnosticTestHarness";
import { coded } from "../reportText";

describe("while loop with an empty one-line body", () => {
  test.each([
    "  while foo do end",
    "  while foo == 1 do end",
    "  while bar(foo) do end",
    "  while foo do end\n  print(1)",
  ])("%j warns about foo", (body) => {
    const warnings = diagnoseDetailed(`function run()\n${body}\nend\n`).filter(
      (d) => d.message === coded("unresolved-variable", { name: "foo" }),
    );
    expect(warnings).toHaveLength(1);
  });

  test("evaluates its condition on every iteration", (context) => {
    const r = runConformanceSource(
      `local n = 0\nlocal function step()\n  n = n + 1\n  return n < 3\nend\nwhile step() do end\nassert(n == 3, "n is " .. tostring(n))\n`, context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
