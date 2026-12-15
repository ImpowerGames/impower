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

describe("stdlib multi-return", () => {
  test("math.modf splits into integer + fractional parts (multi-target)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local i, f = math.modf(3.7)
host_record(i)
host_record(f)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded.length).toBe(2);
    expect(recorded[0]).toBe(3);
    expect(typeof recorded[1]).toBe("number");
    expect(recorded[1] as number).toBeCloseTo(0.7, 10);
  });

  test("math.modf handles negative numbers (integer part follows sign of x)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local i, f = math.modf(-2.3)
host_record(i)
host_record(f)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded[0]).toBe(-2);
    expect(recorded[1] as number).toBeCloseTo(-0.3, 10);
  });

  test("single-target assignment auto-unwraps to first value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local x = math.modf(3.7)
host_record(x)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("multi-return as a function arg uses only the first value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(math.modf(3.7))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });
});

describe("user-defined multi-return", () => {
  test("return a, b packs and unpacks across function boundary", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function pair()
return 100, 200
end

function run()
local a, b = pair()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100, 200]);
  });

  test("return a, b in single-target context gives first value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function pair()
return 100, 200
end

function run()
local x = pair()
host_record(x)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100]);
  });

  test("return a, b, c with three-target consumer", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function triple()
return 1, 2, 3
end

function run()
local x, y, z = triple()
host_record(x)
host_record(y)
host_record(z)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });
});

describe("math.frexp", () => {
  test("frexp(8) = (0.5, 4) since 8 = 0.5 * 2^4", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local m, e = math.frexp(8)
host_record(m)
host_record(e)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded[0]).toBeCloseTo(0.5, 10);
    expect(recorded[1]).toBe(4);
  });

  test("frexp(0) = (0, 0)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local m, e = math.frexp(0)
host_record(m)
host_record(e)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0, 0]);
  });

  test("frexp(-3) gives negative mantissa", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local m, e = math.frexp(-3)
host_record(m)
host_record(e)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded[0]).toBeCloseTo(-0.75, 10);
    expect(recorded[1]).toBe(2);
  });

  test("frexp roundtrips via ldexp", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local m, e = math.frexp(42.5)
host_record(math.ldexp(m, e))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded[0]).toBeCloseTo(42.5, 10);
  });
});

describe("string.byte", () => {
  test("string.byte(s) returns first byte", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(string.byte("A"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([65]);
  });

  test("string.byte(s, i, j) returns range", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b, c = string.byte("ABC", 1, 3)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([65, 66, 67]);
  });

  test("string.byte with negative index counts from end", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(string.byte("hello", -1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([111]);
  });
});

describe("utf8.codepoint", () => {
  test("utf8.codepoint(s) returns first codepoint", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(utf8.codepoint("A"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([65]);
  });

  test("utf8.codepoint over a multi-byte char", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(utf8.codepoint("\\xC3\\xA9"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0xe9]);
  });

  test("utf8.codepoint(s, i, j) returns multiple codepoints", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b, c = utf8.codepoint("ABC", 1, 3)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([65, 66, 67]);
  });
});

describe("table.unpack / unpack", () => {
  test("table.unpack returns array values as multi-return", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { 10, 20, 30 }
local a, b, c = table.unpack(t)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30]);
  });

  test("table.unpack with i, j returns a slice", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { "a", "b", "c", "d" }
local x, y = table.unpack(t, 2, 3)
host_record(x)
host_record(y)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["b", "c"]);
  });

  test("unpack global alias works identically", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { 100, 200, 300 }
local a, b, c = unpack(t)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100, 200, 300]);
  });
});

describe("select(n, ...)", () => {
  test("select(2, a, b, c) returns b, c", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b = select(2, "x", "y", "z")
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["y", "z"]);
  });

  test("select(1, ...) returns all of the varargs", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b, c = select(1, 10, 20, 30)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30]);
  });

  test("select(-1, ...) returns the last arg", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(select(-1, "x", "y", "z"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["z"]);
  });
});

describe("spread context — return", () => {
  test("return f() (single expression) forwards all values", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function inner()
return 1, 2, 3
end

function outer()
return inner()
end

function run()
local a, b, c = outer()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });

  test("return a, b, f() spreads the last expression", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 30, 40, 50
end

function wrap()
return 10, 20, multi()
end

function run()
local a, b, c, d, e = wrap()
host_record(a)
host_record(b)
host_record(c)
host_record(d)
host_record(e)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30, 40, 50]);
  });

  test("return f(), b truncates a non-last multi-return", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 10, 20, 30
end

function wrap()
return multi(), 99
end

function run()
local a, b, c = wrap()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 99, null]);
  });
});

describe("spread context — table literal", () => {
  test("{a, b, f()} spreads the last array-style entry", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 30, 40, 50
end

function run()
local t = {10, 20, multi()}
host_record(table.concat(t, ","))
host_record(table.getn(t))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["10,20,30,40,50", 5]);
  });

  test("{f()} alone spreads", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 1, 2, 3, 4
end

function run()
local t = {multi()}
host_record(table.concat(t, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["1,2,3,4"]);
  });

  test("{f(), b} truncates non-last multi-return", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 10, 20, 30
end

function run()
local t = {multi(), 99}
host_record(table.concat(t, ","))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["10,99"]);
  });

  test("named-key last entry does NOT spread (key is not numeric)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 100, 200
end

function run()
local t = {1, 2, name = multi()}
host_record(rawget(t, "name"))
host_record(table.getn(t))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100, 2]);
  });
});

describe("spread context — call args", () => {
  test("last variadic-call arg spreads", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 100, 200, 300
end

function run()
-- select's tail-args see the spread MultiValue: 4 trailing args.
host_record(select("#", "a", multi()))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([4]);
  });

  test("non-last arg truncates a multi-return", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 100, 200, 300
end

function run()
-- multi() is in arg position 2 of 3 → truncates to 100.
-- "tail" is in last position → unchanged.
host_record(select("#", "a", multi(), "tail"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });
});

describe("multi-RHS positional assignment", () => {
  test("local a, b = 10, 20 — basic multi-RHS", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b = 10, 20
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });

  test("local a, b = f(), g() — multi-RHS with function calls", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function f()
return 10
end

function g()
return 99
end

function run()
local a, b = f(), g()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 99]);
  });

  test("local a, b, c = 10, 20 — pads missing RHS with nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b, c = 10, 20
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, null]);
  });

  test("local a, b = 10, multi() — last expression spreads", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 20, 30
end

function run()
-- Targets: 2. RHS: 2 (10, multi()). multi() is last → first spread
-- value fills b. Extras (30) are discarded since there are only 2 targets.
local a, b = 10, multi()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });

  test("local a, b, c = 10, multi() — spread fills remaining targets", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 20, 30, 40
end

function run()
-- 3 targets, 2 RHS. multi() spreads to fill b, c (and discards 40).
local a, b, c = 10, multi()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30]);
  });

  test("local a, b = multi(), 99 — non-last multi-return truncates", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 10, 20, 30
end

function run()
-- multi() is non-last → truncates to first value (10). b gets 99.
local a, b = multi(), 99
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 99]);
  });
});

describe("multi-target reassignment", () => {
  test("& a, b = 99, 100 — multi-RHS reassignment", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = 1
local b = 2
a, b = 99, 100
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99, 100]);
  });

  test("& a, b = pair() — single-RHS multi-return reassignment", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function pair()
return 99, 100
end

function run()
local a = 1
local b = 2
a, b = pair()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99, 100]);
  });

  test("& a, b, c = 10, multi() — spread fills trailing targets", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 20, 30
end

function run()
local a = 0
local b = 0
local c = 0
a, b, c = 10, multi()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30]);
  });
});

describe("implicit multi-target reassignment", () => {
  test("a, b = 10, 20 (no &)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = 1
local b = 2
a, b = 10, 20
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });

  test("a, b = pair() (no &)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function pair()
return 99, 100
end

function run()
local a = 1
local b = 2
a, b = pair()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99, 100]);
  });

  test("a, b, c = 10, multi() — spread fills trailing targets", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function multi()
return 20, 30
end

function run()
local a = 0
local b = 0
local c = 0
a, b, c = 10, multi()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20, 30]);
  });
});

describe("multi-target globals (store)", () => {
  test("store a, b = 10, 20 declares two globals positionally", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
store a, b = 10, 20

scene start
  & host_record(a)
  & host_record(b)
  done
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });

  test("store a, b = 10, 20, 30 ignores extras", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
store a, b = 10, 20, 30

scene start
  & host_record(a)
  & host_record(b)
  done
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });
});

describe("multi-target padding and truncation", () => {
  test("multi-target with single-value RHS pads remaining with nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a, b = 42
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42, null]);
  });

  test("multi-target with fewer-return RHS pads remaining with nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function pair()
return 1, 2
end

function run()
local a, b, c, d = pair()
host_record(a)
host_record(b)
host_record(c)
host_record(d)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, null, null]);
  });

  test("multi-target with more-return RHS drops extras", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function quad()
return 10, 20, 30, 40
end

function run()
local a, b = quad()
host_record(a)
host_record(b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });
});
