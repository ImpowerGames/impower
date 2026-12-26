import { beforeAll, describe, expect, test } from "vitest";
import { runRecordedSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

const NBSP = String.fromCharCode(0xa0);
const EM_SPACE = String.fromCharCode(0x2003);

const REPORT = `function report(ok, e)
  print(tostring(ok) .. " " .. (string.gsub(tostring(e), "^[^:]+:%d+: ", "")))
end`;

const F = `function f() return 7 end`;

const rebinding = (body: string): string => `${F}
function run()
  print("before " .. f())
  ${body}
  print("after " .. f())
end`;

const COUNTED = `function bump()
  calls = calls * 10 + 1
  return 2
end
function other()
  calls = calls * 10 + 2
  return 3
end
store calls = 0`;

const READ_X = `function read_x()
  return tostring(x)
end
function read_x_and_more()
  return tostring(x), "more"
end`;

const scripts: [title: string, script: string][] = [
  [
    "I-853 string.sub with a nil start raises",
    `${REPORT}
function run()
  local ok, e = pcall(function() return string.sub("abc", nil) end)
  report(ok, e)
end`,
  ],
  [
    "I-853 a string's sub method with a nil start raises, its argument number aside (I-3368)",
    `${REPORT}
function run()
  local ok, e = pcall(function() return ("abc"):sub(nil) end)
  report(ok, (string.gsub(tostring(e), "#%d", "#N")))
end`,
  ],
  [
    "I-856 byte as a string method",
    `function run()
  local a, b = ("abc"):byte(1, 2)
  print(a .. " " .. b)
end`,
  ],
  [
    "I-856 format as a string method",
    `function run()
  print(("%d-%s"):format(5, "x"))
end`,
  ],
  [
    "I-856 gmatch as a string method",
    `function run()
  for word in ("one two"):gmatch("%a+") do
    print(word)
  end
end`,
  ],
  [
    "I-856 pack as a string method",
    `function run()
  local a, b, c, d = string.byte(("<i4"):pack(258), 1, 4)
  print(a .. " " .. b .. " " .. c .. " " .. d)
end`,
  ],
  [
    "I-856 unpack as a string method",
    `function run()
  local value, next_position = ("<i4"):unpack("abcd")
  print(value .. " " .. next_position)
end`,
  ],
  [
    "I-856 packsize as a string method",
    `function run()
  print(tostring(("i4"):packsize()))
end`,
  ],
  ["I-1091 a field store through _G changes what a call runs", rebinding(`_G.f = function() return 2 end`)],
  ["I-1091 a string-key store through _G changes what a call runs", rebinding(`_G["f"] = function() return 2 end`)],
  [
    "I-1394 a store through _G with a key held in a local changes what a call runs",
    rebinding(`local k = "f"
  _G[k] = function() return 2 end`),
  ],
  [
    "I-1394 a store through _G with a key a call returns changes what a call runs",
    rebinding(`local function key() return "f" end
  _G[key()] = function() return 2 end`),
  ],
  [
    "I-1485 a store through a local that holds _G changes what a call runs",
    rebinding(`local G = _G
  G.f = function() return 2 end`),
  ],
  [
    "I-1485 a store through a parameter that holds _G changes what a call runs",
    rebinding(`local function swap(t) t.f = function() return 2 end end
  swap(_G)`),
  ],
  [
    "I-1396 the z escape skips ASCII whitespace and keeps a no-break space",
    `function run()
  print("a\\z \t${NBSP} b")
end`,
  ],
  [
    "I-1396 the z escape keeps an em space",
    `function run()
  print("a\\z${EM_SPACE}b")
end`,
  ],
  [
    "I-1333 a store of one name evaluates its later values in order",
    `${COUNTED}
store x = 1, bump(), other()
function run()
  print("x " .. x .. ", calls " .. calls)
end`,
  ],
  [
    "I-1333 a store of two names evaluates its later values in order",
    `${COUNTED}
store x, y = 1, 5, bump(), other()
function run()
  print("x " .. x .. ", y " .. y .. ", calls " .. calls)
end`,
  ],
  [
    "I-1409 a store's later value reads an earlier name before it is bound",
    `${READ_X}
store x, y = 1, read_x()
function run()
  print("x " .. x .. ", y " .. y)
end`,
  ],
  [
    "I-1409 a store's last call reads an earlier name before it is bound and fills the names after it",
    `${READ_X}
store x, y, z = 1, read_x_and_more()
function run()
  print("x " .. x .. ", y " .. y .. ", z " .. z)
end`,
  ],
];

const played = (script: string): string => `${script}

scene start
  & run()
  done
end
`;

const inLuau = (script: string): string => `${script.replace(/^store /gm, "")}\nrun()\n`;

describe("a script of a closed ticket prints what Luau prints", () => {
  test.for(scripts)("%s", ([, script], context) => {
    const luau = vm(inLuau(script));
    expect(luau).toMatchObject({ status: "ok", error: null });
    expect(luau.prints).not.toEqual([]);
    const ours = runRecordedSource(played(script), context, inLuau(script).startsWith(script) ? "luau" : "story");
    expect(ours.errorMessages).toEqual([]);
    expect(ours.printed).toEqual(luau.prints);
  });
});
