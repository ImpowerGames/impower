import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";
import { inFunction, messageOf } from "./luauSnippets";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

type Snippet = [title: string, snippet: string, luauPrints: string];

const checks = (snippets: Snippet[]) => {
  test.for(snippets)("%s", ([, snippet, luauPrints], context) => {
    const luau = vm(snippet);
    expect(luau).toMatchObject({ status: "ok", error: null });
    expect(luau.prints).toEqual([luauPrints]);
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
};

describe("a string outside ASCII, by its bytes", () => {
  checks([
    ["the length of an accented letter is its bytes", `print(#"é")`, "2"],
    ["string.sub cuts between two bytes of one letter", `print(string.byte(string.sub("né", 3)))`, "169"],
    ["string.byte gives the first byte of a letter", `print((string.byte("é")))`, "195"],
    ["string.char makes a letter of its bytes", `print(string.char(195, 169) == "é")`, "true"],
    ["string.reverse turns the bytes of a letter round", `print(string.byte(string.reverse("é")))`, "169"],
    ["string.find gives the places of bytes", `print((string.find("né!", "!")))`, "4"],
    ["a dot in a pattern matches one byte", `print((select(2, string.gsub("né", ".", ""))))`, "3"],
    ["a width of string.format counts bytes", `print(string.format("%3s|", "é"))`, " é|"],
    ["two strings compare by their bytes", `print("～" < "😀")`, "true"],
  ]);
});

describe("a string library function given a string for a number", () => {
  checks([
    [
      "find with a start that is no number raises Luau's error",
      messageOf(inFunction(`return ("abc"):find("b", "x")`)),
      "invalid argument #3 to 'find' (number expected, got string)",
    ],
    [
      "byte with a place that is no number raises Luau's error",
      messageOf(inFunction(`return ("abc"):byte("x")`)),
      "invalid argument #2 to 'byte' (number expected, got string)",
    ],
    [
      "string.rep with a count that is no number raises Luau's error",
      messageOf(inFunction(`return string.rep("abc", "x")`)),
      "invalid argument #2 to 'rep' (number expected, got string)",
    ],
    [
      "format of a string as a number raises Luau's error",
      messageOf(inFunction(`return ("%d"):format("x")`)),
      "invalid argument #2 to 'format' (number expected, got string)",
    ],
  ]);
});

describe("a third argument of rep", () => {
  checks([
    ["string.rep ignores a third argument", `print(string.rep("a", 3, "-"))`, "aaa"],
    ["rep called on a string ignores a third argument", `print(("a"):rep(3, "-"))`, "aaa"],
  ]);
});

describe("the case of a letter outside ASCII", () => {
  checks([
    ["upper leaves a letter outside ASCII as it is", `print(("é"):upper() .. string.upper("aé"))`, "éAé"],
    ["lower leaves a letter outside ASCII as it is", `print(("É"):lower() .. string.lower("AÉ"))`, "ÉaÉ"],
  ]);
});

describe("the methods of a string", () => {
  checks([
    [
      "every string has the metatable that leads to the string library",
      `local ok, got = pcall(function() return getmetatable("").__index == string end)
print(tostring(ok and got))`,
      "true",
    ],
    [
      "a method call of a number by a string method's name indexes the number",
      messageOf(inFunction(`return (5):upper()`)),
      "attempt to index number with 'upper'",
    ],
    [
      "a method call of a table by a string method's name names the missing method",
      messageOf(inFunction(`return ({}):upper()`)),
      "attempt to call missing method 'upper' of table",
    ],
  ]);
});

describe("a pattern", () => {
  checks([
    [
      "a pattern that nests too deep raises Luau's error",
      messageOf(inFunction(`return string.find(string.rep("a", 300), string.rep("a?", 300))`)),
      "pattern too complex",
    ],
    [
      "a function that gmatch gave takes no state",
      `print(string.gmatch("one two", "%a+")({ __gmatch_input = "x", __gmatch_pattern = "(" }, 0))`,
      "one",
    ],
    [
      "a caret in a gmatch pattern stands for itself",
      `local found = "none"
for each in string.gmatch("a^a", "^a") do found = each end
print(found)`,
      "^a",
    ],
    [
      "gmatch goes through every match of a pattern",
      `local all = ""
for key, value in string.gmatch("from=here, to=there, who=we", "(%a+)=(%a+)") do all = all .. key .. ">" .. value .. ";" end
for word in string.gmatch("one  two   three", "%S+") do all = all .. word .. ";" end
for number in string.gmatch("1,2,3,4,5", "%d+") do all = all .. number end
for digit in string.gmatch("no digits here", "%d+") do all = all .. digit end
print(all)`,
      "from>here;to>there;who>we;one;two;three;12345",
    ],
  ]);
});

describe("a replacement of gsub", () => {
  checks([
    [
      "a replacement that gives a table raises Luau's error",
      messageOf(`string.gsub, "a", "a", function() return {} end`),
      "invalid replacement value (a table)",
    ],
    [
      "a replacement table is asked through its metatable",
      `local t = setmetatable({}, { __index = function(_, key) return key .. key end })
print((string.gsub("abc", "[ac]", t)))`,
      "aabcc",
    ],
    [
      "a replacement table is asked for the first capture",
      `print((string.gsub("hi $name and $who! $x", "%$(%a+)", { name = "Anonymous", who = 5 })))`,
      "hi Anonymous and 5! $x",
    ],
  ]);
});

describe("string.format", () => {
  checks([
    [
      "format rounds a half to the even digit",
      `print(string.format("%.0f %.0f %.1f", 0.5, 2.5, 0.25))`,
      "0 2 0.2",
    ],
    ["format writes the digits a number has", `print(string.format("%.20f", 0.1))`, "0.10000000000000000555"],
    [
      "format puts a sign and zeros where the flags ask for them",
      `print(string.format("%#06x|%-+5d|%+.3e", 255, 7, 1234.5))`,
      "0x00ff|+7   |+1.234e+03",
    ],
    [
      "format of a value whose tostring is no function raises an error with no position",
      `local t = setmetatable({}, { __tostring = 5 })
local ok, e = pcall(function() return string.format("%*", t) end)
print(e)`,
      "attempt to call a number value",
    ],
    ["format cuts a string to its precision", `print(string.format("%5.2s|%.0s|", "abc", "abc"))`, "   ab||"],
  ]);
});

describe("string.char", () => {
  checks([
    [
      "string.char of a number past a byte raises Luau's error",
      messageOf(`string.char, 256`),
      "invalid argument #1 to 'char' (invalid value)",
    ],
  ]);
});
