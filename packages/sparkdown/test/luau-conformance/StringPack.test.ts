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

describe("string.pack — integers", () => {
  test("packs a single byte", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("B", 42)
host_record(string.len(s))
host_record(string.byte(s, 1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 42]);
  });

  test("packs little-endian uint32 by default", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("I4", 0x01020304)
host_record(string.byte(s, 1))
host_record(string.byte(s, 2))
host_record(string.byte(s, 3))
host_record(string.byte(s, 4))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0x04, 0x03, 0x02, 0x01]);
  });

  test("big-endian via `>` prefix", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack(">I4", 0x01020304)
host_record(string.byte(s, 1))
host_record(string.byte(s, 4))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0x01, 0x04]);
  });

  test("signed byte handles negative", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("b", -1)
host_record(string.byte(s, 1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0xff]);
  });
});

describe("string.unpack — round-trip", () => {
  test("unpacks what pack wrote (uint16)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("H", 0xABCD)
local v, nextpos = string.unpack("H", s)
host_record(v)
host_record(nextpos)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0xabcd, 3]);
  });

  test("unpacks signed int with negative round-trip", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("i4", -42)
local v = string.unpack("i4", s)
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([-42]);
  });

  test("multiple values in one format", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("BHB", 1, 2, 3)
local a, b, c = string.unpack("BHB", s)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });
});

describe("string.pack — strings", () => {
  test("null-terminated `z` string", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("z", "hi")
host_record(string.len(s))
host_record(string.byte(s, 3))
local v = string.unpack("z", s)
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 0, "hi"]);
  });

  test("fixed-size `c4` string pads with zeros", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("c4", "hi")
host_record(string.len(s))
host_record(string.byte(s, 4))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([4, 0]);
  });

  test("length-prefixed `s1` (1-byte length)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("s1", "hello")
host_record(string.byte(s, 1))
local v = string.unpack("s1", s)
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([5, "hello"]);
  });
});

describe("string.pack — floats", () => {
  test("float64 round-trip", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("d", 3.14)
local v = string.unpack("d", s)
host_record(v)
host_record(string.len(s))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3.14, 8]);
  });

  test("float32 has reduced precision", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local s = string.pack("f", 1.5)
local v = string.unpack("f", s)
host_record(v)
host_record(string.len(s))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1.5, 4]);
  });
});

describe("string.packsize", () => {
  test("computes fixed-size format length", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(string.packsize("BHI4d"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("errors on variable-width specs", (context) => {
    const snippet = `local size = string.packsize("s")`;
    expect(vm(snippet)).toMatchObject({
      status: "runtime-error",
      error: "main:1: invalid argument #1 to 'packsize' (variable-length format)",
    });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });
});

describe("string.pack — error paths", () => {
  test("not enough args", (context) => {
    const snippet = `local s = string.pack("BB", 1)`;
    expect(vm(snippet)).toMatchObject({
      status: "runtime-error",
      error: "main:1: invalid argument #3 to 'pack' (number expected, got nil)",
    });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });

  test("unknown format char", (context) => {
    const snippet = `local s = string.pack("Q", 42)`;
    expect(vm(snippet)).toMatchObject({
      status: "runtime-error",
      error: "main:1: invalid format option 'Q'",
    });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });
});
