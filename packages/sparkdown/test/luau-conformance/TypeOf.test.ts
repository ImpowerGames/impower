import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("type(v) reports 'function' for callable values", () => {
  test("type(type) == 'function'", (context) => {
    const r = runConformanceSource(
      `assert(type(type) == 'function', "got " .. type(type))`, context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("type(assert) == 'function'", (context) => {
    const r = runConformanceSource(
      `assert(type(assert) == 'function', "got " .. type(assert))`, context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("type(print) == 'function'", (context) => {
    const r = runConformanceSource(
      `assert(type(print) == 'function', "got " .. type(print))`, context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("type(assert) == type(print) (both 'function')", (context) => {
    const r = runConformanceSource(`assert(type(assert) == type(print))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("type(user_named_fn) == 'function' (symbol value branch)", (context) => {
    const r = runConformanceSource(`local function f() end
assert(type(f) == 'function', "got " .. type(f))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("type(anon_fn_local) == 'function' (closure-ObjectValue branch)", (context) => {
    const r = runConformanceSource(`local x = 1
local f = function() return x end
assert(type(f) == 'function', "got " .. type(f))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("regression: type Foo = number still parses as type alias", (context) => {
    const r = runConformanceSource(`type Foo = number
local x: Foo = 5
assert(x == 5)`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
