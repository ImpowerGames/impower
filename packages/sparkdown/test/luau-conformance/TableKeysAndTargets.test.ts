import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  const errors: string[] = [];
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("identity-based table keys", () => {
  test("self-referential and chained table keys", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = {}
a[a] = a
host_record(a[a] == a)
host_record(a[a][a][a] == a)
local t1 = {}
local t2 = {}
local m = {}
m[t1] = 1
m[t2] = 2
host_record(m[t1])
host_record(m[t2])
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true, 1, 2]);
  });

  test("stdlib builtins as keys and equality by tag", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function nothing() end

function run()
local a = {}
a[print] = assert
host_record(a[print] == assert)
local f = print
host_record(f == print)
host_record(print == assert)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true, false]);
  });
});

describe("call-rooted assignment targets", () => {
  test("f(a)[k] = v in single and multi-target assignments", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function ident(x) return x end

function run()
local a = {9, 9}
ident(a)[1] = 4
host_record(a[1])
local b, c
a[1], ident(a)[2], b, c = 7, 10, a[1], 5, 99
host_record(a[1])
host_record(a[2])
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([4, 7, 10, 4, 5]);
  });
});

describe("semicolon statement separators", () => {
  test("one-line local; for; return parses as three statements", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local unpack = table.unpack
local f = function (n) local x = {}; for i=1,n do x[i]=i end; return unpack(x) end
local r1, r2, r3 = f(3)
host_record(r1)
host_record(r2)
host_record(r3)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });
});
