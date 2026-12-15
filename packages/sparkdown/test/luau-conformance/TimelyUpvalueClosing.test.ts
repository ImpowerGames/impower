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

describe("timely upvalue closing across loop iterations", () => {
  test("numeric for: each closure keeps its iteration's loop var", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
for i = 1, 5 do
    res[#res+1] = (function() return i end)
end
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("generic for: each closure keeps its iteration's control var", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
for i in ipairs({1,2,3,4,5}) do
    res[#res+1] = (function() return i end)
end
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("while body local: fresh cell per iteration", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
local i = 0
while i <= 5 do
    local j = i
    res[#res+1] = (function() return j end)
    i = i + 1
end
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("repeat body local: fresh cell per iteration", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
local i = 0
repeat
    local j = i
    res[#res+1] = (function() return j end)
    i = i + 1
until i > 5
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("break inside an if-arm unwinds the arm's scope", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
for i in ipairs({1,2,3,4,5,6,7,8,9,10}) do
    res[#res+1] = (function() return i end)
    if i == 5 then
        break
    end
end
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
host_record(#res)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15, 5]);
  });

  test("do-block local closes when the block exits", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local f = nil
do local a = 1 f = function() return a end end
host_record(f())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1]);
  });

  test("intra-iteration mutation stays visible (cell shared until redeclare)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local res = {}
for i = 1, 3 do
    local x = i
    res[#res+1] = (function() return x end)
    x = i * 10
end
local sum = 0
for i, f in pairs(res) do sum = sum + f() end
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([60]);
  });

  test("reassigning counter upvalues still shares one cell", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local n = 0
local function bump() n = n + 1 end
bump()
bump()
host_record(n)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2]);
  });
});
