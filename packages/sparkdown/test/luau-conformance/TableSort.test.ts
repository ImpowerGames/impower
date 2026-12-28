import { beforeAll, describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const errors: string[] = [];
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("table.sort — default comparator", () => {
  test("sorts an array of numbers ascending", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 3, 1, 4, 1, 5, 9, 2, 6 }
table.sort(t)
for i = 1, 8 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 1, 2, 3, 4, 5, 6, 9]);
  });

  test("sorts an array of strings lexicographically", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { "banana", "apple", "cherry" }
table.sort(t)
for i = 1, 3 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["apple", "banana", "cherry"]);
  });

  test("preserves ties (stable sort)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 3, 1, 2, 3, 1, 2 }
table.sort(t)
for i = 1, 6 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe("table.sort — user comparator", () => {
  test("descending sort via custom comparator", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 4, 2, 3 }
table.sort(t, function(a, b) return a > b end)
for i = 1, 4 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([4, 3, 2, 1]);
  });

  test("comparator can be a bare-named function", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function desc(a, b)
return a > b
end

function run()
local t = { 5, 2, 8, 1 }
table.sort(t, desc)
for i = 1, 4 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([8, 5, 2, 1]);
  });

  test("comparator with closure capture", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local pivot = 5
local t = { 1, 7, 3, 9, 2 }
table.sort(t, function(a, b)
local ad = math.abs(a - pivot)
local bd = math.abs(b - pivot)
return ad < bd
end)
for i = 1, 5 do
host_record(t[i])
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([7, 3, 2, 1, 9]);
  });
});

describe("table.sort — error paths", () => {
  test("refuses a frozen table", (context) => {
    const { errors } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 3, 1, 2 }
table.freeze(t)
table.sort(t)
end
`, context);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]!).toContain("readonly");
  });

  test("default comparator errors on mismatched types", (context) => {
    const snippet = `local t = { 1, "two", 3 }\ntable.sort(t)`;
    expect(vm(snippet)).toMatchObject({ status: "runtime-error", error: "attempt to compare string < number" });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });
});
