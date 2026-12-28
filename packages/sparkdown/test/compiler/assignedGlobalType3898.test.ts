import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { withTypes } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const STRICT = "---\ntypecheck: strict\n---\n";

const scene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const reported = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text, ...others });
  const { program } = await withTypes(compiler, compile().program);
  return (program.diagnostics?.[MAIN_URI] ?? []).map(
    ({ code, data, range: { start, end }, message }) =>
      `${start.line}:${start.character}-${end.line}:${end.character} ${reportText({ code, message, data })}`,
  );
};

describe.each([
  ["nonstrict", ""],
  ["strict", STRICT],
])("a store assigned from its own value in a scene has the store's type (%s)", (_mode, header) => {
  test.each([
    ["a number", "store x = -2\n", ["& x = math.abs(x)"]],
    ["a string", 'store s = "a"\n', ["& s = string.upper(s)"]],
    ["an annotated store", "store x: number = -2\n", ["& x = math.abs(x)"]],
    ["twice", "store x = -2\n", ["& x = math.abs(x)", "& x = math.max(x, 2)"]],
    ["in an if block", "store x = -2\n", ["if x < 0 then", "  & x = math.abs(x)", "end"]],
    ["in both branches of an if block", "store x = -2\n", ["if x < 0 then", "  & x = math.abs(x)", "else", "  & x = math.max(x, 2)", "end"]],
    ["in a loop", "store x = -2\n", ["while x < 4 do", "  & x = math.abs(x) + 1", "end"]],
    ["a store that may be nil, once it is known not to be", "store s: string? = \"a\"\n", ["if s then", "  & s = string.upper(s)", "end"]],
    ["two stores read by each other", "store a = 1\nstore b = 2\n", ["& a = math.abs(b)", "& b = math.abs(a)"]],
  ])("%s", async (_name, stores, lines) => {
    expect(await reported(header + stores + scene(...lines))).toEqual([]);
  });

  test("a store declared after a function that assigns it", async () => {
    const source = "function f()\n  if x < 0 then\n    x = math.abs(x)\n  else\n    x = math.max(x, 2)\n  end\nend\nstore x = -2\n";
    expect(await reported(header + source + scene("& f()"))).toEqual([]);
  });

  test("a store of another script", async () => {
    expect(await reported(header + scene("& x = math.abs(x)"), { [OTHER_URI]: "store x = -2\n" })).toEqual([]);
  });
});

test("a store whose value is no number is still reported as an argument that needs one", async () => {
  expect(await reported(`store s = "a"\n${scene("& s = math.abs(s)")}`)).toEqual([
    "2:17-2:18 the function 'math.abs' expects to get a number as its 1st argument, but is being given a string",
  ]);
});

describe.each([
  ["nonstrict", "", (order: string) => `the function 'math.abs' expects to get a number as its ${order} argument, but is being given a string`],
  ["strict", STRICT, () => "Expected this to be 'number', but got 'string'"],
])("a real mistake in a store assigned from its own value is still reported (I-914, %s)", (mode, header, message) => {
  const NUMBER = "store x = -2\n";
  const STRING = 'store s = "a"\n';
  const first = message("1st");
  const second = message("2nd").replace("math.abs", "math.max");
  const held = (...places: string[]) => (mode === "strict" ? places.map((place) => `${place} Expected this to be 'string', but got 'number'`) : []);

  test.each([
    ["a string given to it", NUMBER, ['& x = math.abs("a")'], [`2:17-2:20 ${first}`]],
    ["a string beside it", NUMBER, ['& x = math.max(x, "a")'], [`2:20-2:23 ${second}`]],
    ["a store that holds a string", STRING, ["& s = math.abs(s)"], [...held("2:8-2:19"), `2:17-2:18 ${first}`]],
    ["in an if block", STRING, ["if s then", "  & s = math.abs(s)", "end"], [...held("3:10-3:21"), `3:19-3:20 ${first}`]],
    ["in a loop", STRING, ["while s do", "  & s = math.abs(s) + 1", "end"], [...held("3:10-3:25"), `3:19-3:20 ${first}`]],
    ["two stores read by each other", 'store a = "a"\nstore b = "b"\n', ["& a = math.abs(b)", "& b = math.abs(a)"], [...held("3:8-3:19"), `3:17-3:18 ${first}`, ...held("4:8-4:19")]],
  ])("%s", async (_name, stores, lines, expected) => {
    const above = header.split("\n").length - 1;
    const shifted = expected.map((text) => text.replace(/^(\d+)(:\d+-)(\d+)/, (_, start, columns, end) => `${Number(start) + above}${columns}${Number(end) + above}`));
    expect(await reported(header + stores + scene(...lines))).toEqual(shifted);
  });

  test("an annotated store that holds a string, whose new value strict also compares with the annotation (I-4178)", async () => {
    const line = header.split("\n").length + 1;
    expect(await reported(`${header}store s: string = "a"\n${scene("& s = math.abs(s)")}`)).toEqual([...held(`${line}:8-${line}:19`), `${line}:17-${line}:18 ${first}`]);
  });

  test("a store that holds a string, in both branches of an if block", async () => {
    const above = header.split("\n").length - 1;
    const lines = ['if s == "b" then', "  & s = math.abs(s)", "else", "  & s = math.max(s, 2)", "end"];
    const places = (await reported(header + STRING + scene(...lines))).map((text) => text.split(" ")[0]);
    const at = (line: number, from: number, to: number) => `${line + above}:${from}-${line + above}:${to}`;
    const assigned = (line: number, to: number) => (mode === "strict" ? [at(line, 10, to)] : []);
    expect(places).toEqual([...assigned(3, 21), at(3, 19, 20), ...assigned(5, 24), at(5, 19, 20)]);
  });
});

test("a value of another type is reported in strict (I-914)", async () => {
  expect(await reported(`${STRICT}store x = -2\n${scene("local n: string = math.abs(x)")}`)).toContain(
    "5:20-5:31 Expected this to be 'string', but got 'number'",
  );
});

test("a name nothing declares, assigned from its own value, is reported once", async () => {
  expect(await reported(scene("& y = math.abs(y)"))).toEqual([`1:17-1:18 ${coded("unresolved-variable", { name: "y" })}`]);
});

test("two names nothing declares, swapped in strict, are not reported again where the second is assigned (I-914)", async () => {
  const messages = await reported(`${STRICT}function f()\n  a, b = b, a\nend\n${scene("& f()")}`);
  expect(messages).toContain(`4:9-4:10 ${coded("unresolved-variable", { name: "b" })}`);
  expect(messages.filter((message) => message.includes("Unknown global 'b'"))).toEqual([]);
});

describe.each([
  ["nonstrict", "", 0],
  ["strict", STRICT, 3],
])("a builtin global assigned a value of another type is only reported as overwritten (%s)", (_mode, header, line) => {
  test.each([
    ["math", "math = {}"],
    ["print", "print = 5"],
  ])("%s", async (name, assignment) => {
    const warning = (at: number, from: number) =>
      `${at}:${from}-${at}:${from + name.length} Built-in global '${name}' is overwritten here; consider using a local or changing the name`;
    expect(await reported(header + scene(`& ${assignment}`))).toEqual([warning(line + 1, 4)]);
    expect(await reported(`${header}function f()\n  ${assignment}\nend\n${scene("& f()")}`)).toEqual([warning(line + 1, 2)]);
  });
});
