import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("Void in single-value contexts coerces to nil", () => {
  test("empty function compared to nil is true", (context) => {
    const r = runConformanceSource(
      `assert((function() end)() == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("explicit empty return compared to nil is true", (context) => {
    const r = runConformanceSource(
      `assert((function() return end)() == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("Void counts as zero args in variadic stdlib calls", () => {
  test("select('#', (function() end)()) == 0", (context) => {
    const r = runConformanceSource(
      `assert(select('#', (function() end)()) == 0)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("select('#', (function() return end)()) == 0", (context) => {
    const r = runConformanceSource(
      `assert(select('#', (function() return end)()) == 0)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("select with single-return fn still counts as 1", (context) => {
    const r = runConformanceSource(
      `assert(select('#', (function() return 42 end)()) == 1)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("select with multi-return fn counts correctly", (context) => {
    const r = runConformanceSource(
      `assert(select('#', (function() return 1, 2, 3 end)()) == 3)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("under-supplied closure args pad with nil", () => {
  test("single-param fn called with zero args", (context) => {
    const r = runConformanceSource(
      `local function foo(a) return a end\n` +
      `assert(foo() == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("two-param fn called with one arg (basic.luau line 31)", (context) => {
    const r = runConformanceSource(
      `local function foo(a, b) return b end\n` +
      `assert(foo(1) == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("three-param fn called with one arg", (context) => {
    const r = runConformanceSource(
      `local function foo(a, b, c) return c end\n` +
      `assert(foo(1) == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("called arg(s) bind correctly even with padding", (context) => {
    const r = runConformanceSource(
      `local function foo(a, b) return a end\n` +
      `assert(foo(42) == 42, "got " .. tostring(foo(42)))`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("regression: exact arg count still binds correctly", (context) => {
    const r = runConformanceSource(
      `local function foo(a, b) return b end\n` +
      `assert(foo(1, 2) == 2)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("regression: overflow args still bind correctly", (context) => {
    const r = runConformanceSource(
      `local function foo(a, b) return b end\n` +
      `assert(foo(1, 2, 3) == 2)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.includes("Can't use a divert target")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
