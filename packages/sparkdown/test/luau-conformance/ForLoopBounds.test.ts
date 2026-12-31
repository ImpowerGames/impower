import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";

const HELPERS = `local function raised(run)
  local ok, err = pcall(run)
  if ok then return "no error" end
  return (string.gsub(err, "^.-:%d+: ", ""))
end
local function count(first, last, step)
  local seen = {}
  for i = first, last, step do seen[#seen + 1] = i end
  return table.concat(seen, " ")
end
local function none() end
local function two() return 2, 16 end
`;

const printed = (body: string, context: RecordingContext): string[] => {
  const result = runConformanceSource(HELPERS + body, context);
  expect(result.errorMessages).toEqual([]);
  return result.printed;
};

describe("a numeric for loop whose bound is no number", () => {
  test("names the bound and the type it was given", (context) => {
    expect(
      printed(
        `print(raised(function() for i = "a", 2 do end end))
print(raised(function() for i = nil, 2 do end end))
print(raised(function() for i = 1, "b" do end end))
print(raised(function() for i = 1, print do end end))
print(raised(function() for i = 1, 2, {} do end end))
print(raised(function() for i = 1, 2, "c" do end end))`,
        context,
      ),
    ).toEqual([
      "invalid 'for' initial value (number expected, got string)",
      "invalid 'for' initial value (number expected, got nil)",
      "invalid 'for' limit (number expected, got string)",
      "invalid 'for' limit (number expected, got function)",
      "invalid 'for' step (number expected, got table)",
      "invalid 'for' step (number expected, got string)",
    ]);
  });

  test("refuses a boolean, written as one or worked out from a number", (context) => {
    expect(
      printed(
        `print(raised(function() for i = true, 2 do end end))
print(raised(function() for i = 1, false do end end))
print(raised(function() for i = 1, 2, not 1 do end end))`,
        context,
      ),
    ).toEqual([
      "invalid 'for' initial value (number expected, got boolean)",
      "invalid 'for' limit (number expected, got boolean)",
      "invalid 'for' step (number expected, got boolean)",
    ]);
  });

  test("works out every bound before it refuses the first wrong one", (context) => {
    expect(
      printed(
        `local worked = {}
local function bound(name, value)
  worked[#worked + 1] = name
  return value
end
print(raised(function() for i = bound("initial"), bound("limit", {}), bound("step", "x") do end end))
print(table.concat(worked, " "))
print(raised(function() for i = 1, {}, "x" do end end))`,
        context,
      ),
    ).toEqual([
      "invalid 'for' initial value (number expected, got nil)",
      "initial limit step",
      "invalid 'for' limit (number expected, got table)",
    ]);
  });

  test("reads a call as its first value, or as nil where it returns none", (context) => {
    expect(
      printed(
        `for i = two(), two() do print(i) end
for i = 1, 3, two() do print(i) end
print(raised(function() for i = none(), 2 do end end))
print(raised(function() for i = 1, none() do end end))
print(raised(function() for i = 1, 2, none() do end end))`,
        context,
      ),
    ).toEqual([
      "2",
      "1",
      "3",
      "invalid 'for' initial value (number expected, got nil)",
      "invalid 'for' limit (number expected, got nil)",
      "invalid 'for' step (number expected, got nil)",
    ]);
  });

  test("stops the story at the loop's line where nothing catches the error", (context) => {
    const result = runConformanceSource(
      `local last = {}
local sum = 0
for i = 1, last do
  sum += i
end`,
      context,
    );
    expect(result.errorMessages).toEqual([
      "RUNTIME ERROR: 'main' line 11: invalid 'for' limit (number expected, got table)",
    ]);
  });
});

describe("a numeric for loop whose bounds read as numbers", () => {
  test("counts through strings, constants and worked-out numbers", (context) => {
    expect(
      printed(
        `print(count("1", "3", 1))
print(count(" 0x1 ", 5, "2"))
print(count(3, 1, "-1"))
local out = {}
for i = "1", "2" do out[#out + 1] = type(i) end
for i = 1, math.pi do out[#out + 1] = i end
for i = -1, -2, -1 do out[#out + 1] = i end
print(table.concat(out, " "))`,
        context,
      ),
    ).toEqual(["1 2 3", "1 3 5", "3 2 1", "number number 1 2 3 -1 -2"]);
  });

  test("keeps to the library when the script has a tonumber of its own", (context) => {
    expect(
      printed(
        `tonumber = function() return 9 end
print(count(1, 3, 1))`,
        context,
      ),
    ).toEqual(["1 2 3"]);
  });
});
