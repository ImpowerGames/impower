import { describe, expect, test } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { diagnoseFilesDetailed, type DetailedDiagnostic } from "../luau-conformance/diagnosticTestHarness";
import { NOT_SYNTAX } from "./luauSyntaxReadings";
import { inPositionOrder, officialErrorList } from "./officialSyntax";
import { coded } from "../reportText";

interface Form {
  text: string;
  laterErrors?: string[];
}

const diagnose = (text: string, file = "main.sd") => diagnoseFilesDetailed({ [file]: text });

const placed = ({ range, message }: DetailedDiagnostic) =>
  `${range!.start.line}:${range!.start.character}-${range!.end.line}:${range!.end.character} ${message}`;

const isError = (d: DetailedDiagnostic) => d.severity === DiagnosticSeverity.Error;

const isSyntax = (d: DetailedDiagnostic) => isError(d) && !NOT_SYNTAX.some((pattern) => pattern.test(d.message));

const syntaxErrors = (text: string, file?: string) => inPositionOrder(diagnose(text, file).filter(isSyntax).map(placed));

const warnings = (text: string) => diagnose(text).filter((d) => !isError(d)).map((d) => `${d.code} ${d.message}`);

function luauOf(text: string): string {
  const lines = text.split("\n");
  const sceneEnd = lines[0]!.startsWith("scene ") ? lines.lastIndexOf("end") : -1;
  return lines
    .map((line, i) => ((i === 0 && sceneEnd > 0) || i === sceneEnd || /^\s*[A-Z][a-z]*\.$/.test(line) ? "" : line.replace(/^(\s*)&/, "$1 ")))
    .join("\n");
}

function expectOfficial({ text, laterErrors = [] }: Form): void {
  const official = officialErrorList(luauOf(text));
  expect(official.length, "the official parser reports the form").toBeGreaterThan(laterErrors.length);
  expect(official.slice(official.length - laterErrors.length), "the errors the form leaves out are Luau's last").toEqual(laterErrors);
  expect(syntaxErrors(text)).toEqual(official.slice(0, official.length - laterErrors.length));
}

const inFunction = (body: string, parameters = "") => `function f(${parameters})\n  ${body}\nend\n`;
const inScene = (body: string) => `scene main\n  ${body}\n  Hi.\nend\n`;

const FORMS: Record<string, Form[]> = {
  "a method colon with no name after it (I-772)": [
    { text: inFunction("local t = {}\n  t.a: = 2") },
    { text: inFunction("local t = {}\n  t: = 2") },
    { text: inFunction("local t = {}\n  t.a.b: = 2") },
    { text: inFunction("local t = {}\n  local y = t.a: ;") },
    { text: inFunction("local t = {}\n  t.a:, t.b = 1, 2") },
    { text: inScene("local t = {}\n  & t.a: = 2") },
  ],
  "a call left open before the function's end (I-1281)": [
    { text: "function f()\n  print(1\nend\nAfter.\n" },
    { text: inFunction("f(1") },
    { text: inFunction("local x = f(1, 2") },
    { text: inFunction("return f(1") },
  ],
  "`...` in a function that takes none (I-851)": [
    { text: inFunction("local function h()\n    local u = ...\n  end", "...") },
    { text: inFunction("local g = function()\n    return ...\n  end", "...") },
    { text: inFunction("return ...") },
  ],
  "a trailing comma in a local name list (I-915)": [
    { text: inFunction("local used, spare, = 1, 2\n  return used") },
    { text: inFunction("local a, = 1") },
  ],
  "`;` between numeric for bounds (I-1207)": [
    { text: inFunction("local total = 0\n  for i = 1; 3 do total += i end\n  return total") },
    {
      text: inScene("& local total = 0\n  & for i = 1; 3 do total += i end"),
      laterErrors: ["2:34-5:0 Expected 'end' (to close ';' at line 3), got <eof>"],
    },
    { text: "scene main\n  for i = 1; 3 do\n  end\nend\n", laterErrors: ["2:5-4:0 Expected 'end' (to close ';' at line 2), got <eof>"] },
    { text: "for i = 1; 3 do\n  Hi.\nend\n", laterErrors: ["2:3-3:0 Expected 'end' (to close ';' at line 1), got <eof>"] },
  ],
  "a generic for written with `of` (I-1323)": [
    { text: inFunction("for k, v of pairs({1,2}) do\n  end") },
    { text: inFunction("local t = {}\n  for k of t do\n  end") },
    { text: "scene main\n  for k of t do\n    Hi.\n  end\nend\n" },
    {
      text: inScene("& for k, v of pairs({1,2}) do end"),
      laterErrors: ["1:35-4:0 Expected 'end' (to close identifier at line 2), got <eof>"],
    },
    { text: "for k, v of pairs({1,2}) do\n  Hi.\nend\n", laterErrors: ["2:3-3:0 Expected 'end' (to close identifier at line 1), got <eof>"] },
  ],
  "a `local` with no name (I-1359)": [
    { text: inFunction("local x\n  print(x)\n  local = 1") },
    { text: inFunction("local x\n  local 1") },
    { text: inFunction("local x\n  local =") },
  ],
  "a `repeat` closed by the function's end, below story lines (I-1340)": [
    { text: "Hello.\nAgain.\nfunction run()\n  repeat\n  x = 1\nend\nAfter.\n" },
    { text: "function run()\n  repeat\n  x = 1\nend\nAfter.\n" },
  ],
  "an `until` that no `repeat` takes (I-1301)": [
    { text: "scene main\n  until true\n  Hi.\nend\n" },
    { text: "scene main\n  Hi.\n  until\n  Ho.\nend\n" },
    { text: "scene main\n  local a = 1\n  until a\n  Hi.\n  & a = 2\nend\n" },
    { text: "scene main\n  repeat\n    Hi.\n  until true\n  until true\nend\n" },
    { text: "until true\nHi.\n" },
    { text: "Hi.\nuntil true\nHo.\n" },
  ],
  "an `else` or `elseif` that no `if` takes": [
    { text: "scene main\n  else\n  Hi.\nend\n" },
    { text: "scene main\n  elseif true then\n  Hi.\nend\n" },
    { text: "else\n" },
  ],
};

describe("each form's syntax errors are the official parser's (I-1638)", () => {
  for (const [name, forms] of Object.entries(FORMS)) {
    describe(name, () => {
      for (const form of forms) test(JSON.stringify(form.text), () => expectOfficial(form));
    });
  }

  test("the `repeat` is named by its line in the document (I-1340)", () => {
    expect(syntaxErrors("Hello.\nAgain.\nfunction run()\n  repeat\n  x = 1\nend\nAfter.\n")).toEqual([
      "5:0-5:3 Expected 'until' (to close 'repeat' at line 4), got 'end'",
    ]);
  });

  test("an `until` in a branch is reported (I-1301)", () => {
    expect(syntaxErrors("scene main\n  Hi.\n  branch side\n    until true\n    Ho.\n  end\nend\n")).toEqual(["3:4-3:9 Expected <eof>, got 'until'"]);
  });

  test("an `until` that a `repeat` takes reports nothing (I-1301)", () => {
    expect(syntaxErrors("scene main\n  repeat\n    Hi.\n  until true\nend\n")).toEqual([]);
  });
});

describe("an `&` loop left open on its line keeps Luau's errors in its header", () => {
  test.each([
    ["& for k, v of pairs({1,2}) do\n  & end", ["1:13-1:15 Expected 'in' when parsing for loop, got 'of'", "1:16-1:21 Expected 'do' when parsing for loop, got 'pairs'"]],
    ["& for i = 1; 3 do", ["1:13-1:14 Expected ',' when parsing index range, got ';'", "1:15-1:16 Expected identifier when parsing expression, got '3'"]],
  ])("%j", (line, header) => {
    const text = inScene(line);
    expect(officialErrorList(luauOf(text)).slice(0, 2)).toEqual(header);
    const errors = diagnose(text).filter(isError).map(placed);
    for (const error of header) expect(errors).toContain(error);
    expect(errors.filter((error) => error.includes("is missing its closing `end` keyword on this `&` line")).length).toBe(1);
  });

  test("a well-formed header reports only the missing `end`", () => {
    const errors = diagnose(inScene("& for k, v in pairs({1,2}) do")).filter(isError).map(placed);
    expect(errors).toEqual([
      "1:4-1:31 This `for` loop is missing its closing `end` keyword on this `&` line. The following line remains story text.",
    ]);
  });
});

describe("the warnings beside a form's syntax errors", () => {
  test("a trailing comma's recovery name is not reported as unused (I-915)", () => {
    expect(warnings(inFunction("local used, spare, = 1, 2\n  return used"))).toEqual([
      "LocalUnused Variable 'spare' is never used; prefix with '_' to silence",
    ]);
  });

  test("`...` outside a vararg function names no missing variable (I-851)", () => {
    expect(warnings(inFunction("return ..."))).toEqual([]);
  });

  test("`of` is still read as a name no declaration makes (I-1323)", () => {
    expect(warnings(inFunction("for k, v of pairs({1,2}) do\n  end"))).toEqual([`unresolved-variable ${coded("unresolved-variable", { name: "of" })}`]);
  });

  test("`local = 1` leaves a function the lints any other syntax error leaves it (I-1359)", () => {
    const source = (line: string) => `function f()\n  local spare\n  local x\n  print(x)\n  ${line}\nend\nfunction g()\n  local y\n  print(y)\nend\n`;
    const found = warnings(source("local = 1"));
    expect(found).toEqual(warnings(source("x = = 1")));
    expect(found).toContain("LocalUnused Variable 'spare' is never used; prefix with '_' to silence");
    expect(found).toContain("UninitializedLocal Variable 'y' defined at line 8 is never initialized or assigned; initialize with 'nil' to silence");
  });
});

describe("an if expression in another's then arm needs no parentheses (I-899)", () => {
  const VALID = [
    "local a, b = true, false\nlocal x = if a then if b then false else false else false\nprint(x)\n",
    "local a, b = true, false\nwhile if a then if b then a else b else b do\nend\n",
    "local a, b = true, false\nwhile if a then (if b then false else false) else false do\nend\n",
  ];
  test.each(VALID)("%j", (snippet) => {
    const wrapped = `function f()\n${snippet}end\n`;
    expect(officialErrorList(snippet, { luauFile: true })).toEqual([]);
    expect(officialErrorList(wrapped)).toEqual([]);
    expect(syntaxErrors(snippet, "snippet.luau")).toEqual([]);
    expect(syntaxErrors(wrapped)).toEqual([]);
  });

  test("an else left out of the outer expression is reported", () => {
    const text = inFunction("local x = if a then if b then 1 else 2");
    expectOfficial({ text });
  });
});
