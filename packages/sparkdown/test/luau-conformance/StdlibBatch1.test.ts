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

describe("table.foreach", () => {
  test("calls fn(k, v) for every entry in insertion order", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { a = 1, b = 2, c = 3 }
table.foreach(t, function(k, v)
host_record(k)
host_record(v)
end)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", 1, "b", 2, "c", 3]);
  });

  test("non-nil return breaks the loop and is returned", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { 1, 2, 3, 4, 5 }
local found = table.foreach(t, function(k, v)
if v == 3 then return v end
end)
host_record(found)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });
});

describe("table.foreachi", () => {
  test("walks the array portion only, calls fn(i, v)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = { "a", "b", "c", name = "ignored" }
table.foreachi(t, function(i, v)
host_record(i)
host_record(v)
end)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, "a", 2, "b", 3, "c"]);
  });

  test("stops at first gap in the array portion", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = {}
t[1] = "a"
t[2] = "b"
-- gap: t[3] missing
t[4] = "d"
table.foreachi(t, function(i, v) host_record(v) end)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b"]);
  });
});

describe("utf8.codes", () => {
  test("yields (byte_position, codepoint) for ASCII", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
for p, c in utf8.codes("abc") do
host_record(p)
host_record(c)
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 97, 2, 98, 3, 99]);
  });

  test("byte positions account for multi-byte UTF-8", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
for p, c in utf8.codes("\\xC3\\xA9B€") do
host_record(p)
host_record(c)
end
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 233, 3, 66, 4, 8364]);
  });

  test("empty string yields nothing", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
for p, c in utf8.codes("") do
host_record(p)
end
host_record("done")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["done"]);
  });
});
