import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";

function expectRuns(source: string, context: RecordingContext) {
  const r = runConformanceSource(source, context);
  expect(r.errorMessages).toEqual([]);
  expect(r.returnedOK).toBe(true);
}

describe("a value on the line after return is returned", () => {
  test("an expression on the next line", (context) => {
    expectRuns(`local function f()
  return
    1 + 2
end
assert(f() == 3)`, context);
  });

  test("several values on the next line", (context) => {
    expectRuns(`local function f()
  return
    1, 2
end
local a, b = f()
assert(a == 1)
assert(b == 2)`, context);
  });

  test("a blank line between return and its value", (context) => {
    expectRuns(`local function f()
  return

    "v"
end
assert(f() == "v")`, context);
  });

  test("a comment after return and on the line before the value", (context) => {
    expectRuns(`local function f()
  return -- the sum
    -- of two numbers
    1 + 2
end
assert(f() == 3)`, context);
  });

  test("inside an if block", (context) => {
    expectRuns(`local function f(x)
  if x then
    return
      "yes"
  end
  return "no"
end
assert(f(true) == "yes")
assert(f(false) == "no")`, context);
  });
});

describe("a return with nothing before the end of its block returns nothing", () => {
  test("end on the next line", (context) => {
    expectRuns(`local function f()
  return
end
assert(f() == nil)
assert(select("#", f()) == 0)`, context);
  });

  test("else and elseif on the next line", (context) => {
    expectRuns(`local function f(x)
  if x == 1 then
    return
  elseif x == 2 then
    return
  else
    return 3
  end
end
assert(f(1) == nil)
assert(f(2) == nil)
assert(f(3) == 3)`, context);
  });

  test("until on the next line", (context) => {
    expectRuns(`local function f()
  repeat
    return
  until true
  return 1
end
assert(f() == nil)`, context);
  });

  test("a comment and then end", (context) => {
    expectRuns(`local function f()
  return -- nothing
end
assert(f() == nil)`, context);
  });
});
