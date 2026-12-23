import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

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

describe("stdlib n-ary numeric", () => {
  test("math.clamp clamps into [min, max]", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(math.clamp(5, 0, 10))
host_record(math.clamp(-3, 0, 10))
host_record(math.clamp(15, 0, 10))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([5, 0, 10]);
  });

  test("math.map remaps linearly across ranges", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(math.map(0.5, 0, 1, 0, 100))
host_record(math.map(5, 0, 10, -1, 1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([50, 0]);
  });
});

describe("stdlib globals", () => {
  test("tostring coerces numbers, booleans, nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(tostring(42))
host_record(tostring(true))
host_record(tostring("hi"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["42", "true", "hi"]);
  });

  test("type / typeof return Lua-style type names", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(type(1))
host_record(type("s"))
host_record(type(true))
host_record(typeof(1))
host_record(typeof("s"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([
      "number",
      "string",
      "boolean",
      "number",
      "string",
    ]);
  });
});

describe("stdlib string.char + select + raw*", () => {
  test("string.char produces single-byte string from codepoints", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.char(65))
host_record(string.char(72, 105))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["A", "Hi"]);
  });

  test('select("#", ...) returns the variadic arg count', (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(select("#", 1, 2, 3))
host_record(select("#"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 0]);
  });

  test("utf8.charpattern constant is accessible", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(utf8.charpattern)
end
`, context);
    expect(errors).toEqual([]);
    expect(typeof recorded[0]).toBe("string");
    expect((recorded[0] as string).length).toBeGreaterThan(0);
  });
});

describe("stdlib bit32", () => {
  test("bit32 variadic ops fold across args", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(bit32.band(0xFF, 0x0F, 0x07))
host_record(bit32.bor(0x01, 0x02, 0x04))
host_record(bit32.bxor(0xFF, 0x0F))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0x07, 0x07, 0xf0]);
  });
});

describe("stdlib string.rep + utf8 extras", () => {
  test("string.rep accepts an optional separator", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.rep("ab", 3))
host_record(string.rep("ab", 3, "-"))
host_record(string.rep("x", 0, "-"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["ababab", "ab-ab-ab", ""]);
  });

  test("utf8.nfcnormalize / nfdnormalize roundtrip", (context) => {
    const combining = "é";
    const precomposed = "é";
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(#utf8.nfcnormalize("${combining}"))
host_record(#utf8.nfdnormalize("${precomposed}"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2]);
  });

  test("utf8.len counts code points across byte ranges", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(utf8.len("h\\xC3\\xA9llo"))
host_record(utf8.len("h\\xC3\\xA9llo", 1, 1))
host_record(utf8.len("h\\xC3\\xA9llo", 2, 3))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([5, 1, 1]);
  });

  test("utf8.offset returns 1-based byte positions", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(utf8.offset("h\\xC3\\xA9llo", 1))
host_record(utf8.offset("h\\xC3\\xA9llo", 2))
host_record(utf8.offset("h\\xC3\\xA9llo", 3))
host_record(utf8.offset("h\\xC3\\xA9llo", 0, 3))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 4, 2]);
  });
});

describe("bracket-key table literals", () => {
  test('{ ["k"] = v } produces a named-key table', (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { ["name"] = "Anonymous", ["score"] = 42 }
host_record(rawget(t, "name"))
host_record(rawget(t, "score"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Anonymous", 42]);
  });

  test("bracket-key + bare-key + array entries mix", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 100, ["foo"] = "x", 200, bar = "y" }
host_record(rawget(t, "1"))
host_record(rawget(t, "2"))
host_record(rawget(t, "foo"))
host_record(rawget(t, "bar"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100, 200, "x", "y"]);
  });

  test("bracket numeric key works for static integers", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { [5] = "five", [10] = "ten" }
host_record(rawget(t, "5"))
host_record(rawget(t, "10"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["five", "ten"]);
  });
});

describe("stdlib os.time table form", () => {
  test("os.time({year, month, day [, hour, min, sec]}) converts to a Unix timestamp", (context) => {
    const expected = Math.floor(
      Date.UTC(2026, 0, 15, 12, 0, 0) / 1000,
    );
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(os.time({ year = 2026, month = 1, day = 15 }))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([expected]);
  });

  test("os.time accepts bracket-key table form too", (context) => {
    const expected = Math.floor(
      Date.UTC(2026, 0, 15, 9, 30, 0) / 1000,
    );
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(os.time({ ["year"] = 2026, ["month"] = 1, ["day"] = 15, ["hour"] = 9, ["min"] = 30 }))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([expected]);
  });
});

describe("stdlib table.* (read-only)", () => {
  test("table.getn counts the array portion", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 10, 20, 30 }
host_record(table.getn(t))
local empty = {}
host_record(table.getn(empty))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 0]);
  });

  test("table.concat joins with separator", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { "a", "b", "c" }
host_record(table.concat(t))
host_record(table.concat(t, "-"))
host_record(table.concat(t, ",", 2))
host_record(table.concat({ 1, 2, 3 }, "+"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["abc", "a-b-c", "b,c", "1+2+3"]);
  });

  test("table.insert appends or inserts shifting later elements", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 10, 20, 30 }
table.insert(t, 40)
host_record(table.concat(t, ","))
table.insert(t, 1, 5)
host_record(table.concat(t, ","))
table.insert(t, 3, 15)
host_record(table.concat(t, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["10,20,30,40", "5,10,20,30,40", "5,10,15,20,30,40"]);
  });

  test("table.remove pops last by default, or at given index", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 10, 20, 30, 40 }
host_record(table.remove(t))
host_record(table.concat(t, ","))
host_record(table.remove(t, 1))
host_record(table.concat(t, ","))
host_record(table.remove(t, 5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([40, "10,20,30", 10, "20,30", null]);
  });

  test("table.clear empties a table", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 2, 3 }
host_record(table.getn(t))
table.clear(t)
host_record(table.getn(t))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 0]);
  });

  test("table.clone makes a shallow copy", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 2, 3 }
local c = table.clone(t)
table.insert(c, 4)
host_record(table.concat(t, ","))
host_record(table.concat(c, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["1,2,3", "1,2,3,4"]);
  });

  test("table.create builds an n-entry table sharing one value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = table.create(3, "x")
host_record(table.concat(t, ","))
host_record(table.getn(t))
local empty = table.create(0)
host_record(table.getn(empty))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["x,x,x", 3, 0]);
  });

  test("table.pack collects variadic args plus n field", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = table.pack(10, 20, 30)
host_record(rawget(t, "n"))
host_record(rawget(t, "1"))
host_record(rawget(t, "3"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 10, 30]);
  });

  test("table.move copies an index range into another table", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local a = { 1, 2, 3, 4, 5 }
local b = { 0, 0, 0, 0, 0 }
table.move(a, 2, 4, 1, b)
host_record(table.concat(b, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["2,3,4,0,0"]);
  });

  test("table.freeze blocks mutation and table.isfrozen reports it", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 2, 3 }
host_record(table.isfrozen(t))
table.freeze(t)
host_record(table.isfrozen(t))
table.insert(t, 4)
end
`, context);
    expect(recorded).toEqual([false, true]);
    expect(errors.length).toBe(1);
    expect(errors[0]).toMatch(/frozen/);
  });

  test("table.clone of a frozen table is unfrozen", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 2 }
table.freeze(t)
local c = table.clone(t)
host_record(table.isfrozen(c))
table.insert(c, 3)
host_record(table.concat(c, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([false, "1,2,3"]);
  });

  test("table.find returns first matching index, or nil if absent", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { "x", "y", "z", "y" }
host_record(table.find(t, "y"))
host_record(table.find(t, "y", 3))
host_record(table.find(t, "missing"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2, 4, null]);
  });
});

describe("iterators (pairs / ipairs / next)", () => {
  test("ipairs walks integer keys 1..N in order", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { "a", "b", "c" }
for i, v in ipairs(t) do
host_record(i)
host_record(v)
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, "a", 2, "b", 3, "c"]);
  });

  test("ipairs stops at the first integer gap", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { [1] = "first", [2] = "second", [4] = "skipped" }
for i, v in ipairs(t) do
host_record(v)
end
host_record("done")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["first", "second", "done"]);
  });

  test("ipairs over an empty table runs zero iterations", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = {}
for i, v in ipairs(t) do
host_record("never")
end
host_record("ok")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["ok"]);
  });

  test("pairs walks all keys (including string-keyed entries)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { name = "alpha", score = 42 }
local n = 0
for k, v in pairs(t) do
host_record(k)
n = n + 1
end
host_record(n)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["name", "score", 2]);
  });

  test("next(t, nil) returns first entry; next(t, last_key) returns nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { "x", "y" }
local k, v = next(t, nil)
host_record(k)
host_record(v)
local k2, v2 = next(t, 1)
host_record(k2)
host_record(v2)
local k3 = next(t, 2)
if k3 == nil then
host_record("nil-after-end")
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, "x", 2, "y", "nil-after-end"]);
  });
});

describe("string.format", () => {
  test("%d / %i — integers", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("%d", 42))
host_record(string.format("%d", -7))
host_record(string.format("%05d", 42))
host_record(string.format("%-5d|", 42))
host_record(string.format("%+d", 42))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["42", "-7", "00042", "42   |", "+42"]);
  });

  test("%s — strings, with precision-as-max-length", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("%s", "hello"))
host_record(string.format("%.3s", "abcdef"))
host_record(string.format("[%10s]", "hi"))
host_record(string.format("[%-10s]", "hi"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["hello", "abc", "[        hi]", "[hi        ]"]);
  });

  test("%f / %.Nf — floats", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("%f", 3.14159))
host_record(string.format("%.2f", 3.14159))
host_record(string.format("%.0f", 3.7))
host_record(string.format("%8.2f", 3.14159))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["3.141590", "3.14", "4", "    3.14"]);
  });

  test("%x / %X / %o — bases", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("%x", 255))
host_record(string.format("%X", 255))
host_record(string.format("%#x", 255))
host_record(string.format("%o", 8))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["ff", "FF", "0xff", "10"]);
  });

  test("%% — literal percent", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("100%% done"))
host_record(string.format("%d%%", 42))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["100% done", "42%"]);
  });

  test("multi-arg format string", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.format("%s = %d", "score", 100))
host_record(string.format("(%d, %d)", 3, 4))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["score = 100", "(3, 4)"]);
  });
});

describe("string.split / contains / startswith / endswith", () => {
  test("string.split on a separator", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local parts = string.split("a,b,c", ",")
host_record(parts[1])
host_record(parts[2])
host_record(parts[3])
host_record(table.getn(parts))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "c", 3]);
  });

  test("string.split with empty separator splits into characters", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local chars = string.split("xyz", "")
host_record(table.concat(chars, "|"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["x|y|z"]);
  });

  test("string.contains / startswith / endswith", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.contains("hello world", "lo wo"))
host_record(string.contains("hello", "xyz"))
host_record(string.startswith("filename.txt", "file"))
host_record(string.startswith("filename.txt", "name"))
host_record(string.endswith("filename.txt", ".txt"))
host_record(string.endswith("filename.txt", ".sd"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, false, true, false, true, false]);
  });
});

describe("string.trim / trimstart / trimend", () => {
  test("string.trim strips leading and trailing whitespace", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.trim("   hello   "))
host_record(string.trim("\\t\\nworld\\n "))
host_record(string.trim("no-whitespace"))
host_record(string.trim(""))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["hello", "world", "no-whitespace", ""]);
  });

  test("string.trimstart / trimend strip only one side", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(string.trimstart("   hello   "))
host_record(string.trimend("   hello   "))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["hello   ", "   hello"]);
  });
});

describe("math.lerp / math.ult", () => {
  test("math.lerp interpolates a to b by t", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(math.lerp(0, 10, 0))
host_record(math.lerp(0, 10, 1))
host_record(math.lerp(0, 10, 0.5))
host_record(math.lerp(10, 20, 0.25))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0, 10, 5, 12.5]);
  });

  test("math.lerp extrapolates outside [0, 1]", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(math.lerp(0, 10, 2))
host_record(math.lerp(0, 10, -1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([20, -10]);
  });

  test("math.ult treats negative as large unsigned", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(math.ult(1, 2))
host_record(math.ult(2, 1))
host_record(math.ult(0, -1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, false, true]);
  });
});

describe("table.maxn", () => {
  test("table.maxn returns the largest integer key", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = {}
t[1] = "a"
t[3] = "c"
t[7] = "g"
host_record(table.maxn(t))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([7]);
  });

  test("table.maxn returns 0 for empty / non-numeric keys", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local empty = {}
local strkeys = { name = "x", title = "y" }
host_record(table.maxn(empty))
host_record(table.maxn(strkeys))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0, 0]);
  });
});
