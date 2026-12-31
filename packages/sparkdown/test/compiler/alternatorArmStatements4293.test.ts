import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownTypechecker } from "../../src/compiler/typecheck/bridge/SparkdownTypechecker";
import { modeFromName } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";
import { withTypes } from "../typecheck/compiledTypes";
import { wordedCode } from "../../src/compiler/diagnostics/wordedDiagnostics";

const KINDS = ["queue", "cycle", "chain", "shuffle", "match", "plural"] as const;
type Kind = (typeof KINDS)[number];

const indented = (text: string, by = "  ") => text.replace(/^(?=.)/gm, by);
const inFunction = (body: string) => `function f(x)\n${indented(body)}\nend\n\nscene start\n  Got {f(1)}.\nend\n`;
const inScene = (body: string) => `scene start\n  First.\n  & local f = function(x)\n${indented(body, "    ")}\n  end\n  Got {f(1)}.\nend\n`;

function inArm(kind: Kind, body: string): string {
  const [head, first, second] = kind === "match" || kind === "plural" ? [`${kind} x`, "| 1 =>", "| 2 =>"] : [kind, "|", "|"];
  return `${head}\n${first}\n${indented(body)}\n${second}\n  display(2)\nend`;
}

const line = ({ range, code, message }: ReturnType<typeof diagnoseDetailed>[number]) =>
  `${range!.start.line}:${range!.start.character}-${range!.end.character} ${code}: ${message}`;

const reported = (script: string, ...codes: string[]) =>
  diagnoseDetailed(script).filter(({ code }) => codes.length === 0 || codes.includes(String(code))).map(line);

const SEMICOLON = "A new statement is on the same line; add semi-colon on previous statement to silence";
const MULTI_LINE = "Statement spans multiple lines; use indentation to silence";
const UNBALANCED = "Assigning 1 values to 2 variables initializes extra variables with nil; add 'nil' to value list to silence";
const implicit = (at: string, returned: number) =>
  `${at} ImplicitReturn: Function 'f' can implicitly return no values even though there's an explicit return at line ${returned}; add explicit return to silence`;
const unused = (at: string, name: string) => `${at} LocalUnused: Variable '${name}' is never used; prefix with '_' to silence`;

type Statement = [code: string, body: string, line: number, columns: string, outside: string, inArm: string];

const STATEMENTS: Statement[] = [
  ["UnbalancedAssignment", "local a, b = 1\ndisplay(a, b)", 0, "0-14", UNBALANCED, UNBALANCED],
  ["DuplicateLocal", "local a, a = 1, 2\ndisplay(a)", 0, "9-10", "Variable 'a' already defined on column $", "Variable 'a' already defined on column $"],
  ["UnreachableCode", "if x then return 1 else return 2 end\ndisplay(1)", 1, "0-10", "Unreachable code (previous statement always returns)", "Unreachable code (previous statement always returns)"],
  ["SameLineStatement", "display(1) display(2)", 0, "11-21", SEMICOLON, SEMICOLON],
  ["MultiLineStatement", "  display(\n1\n)", 1, "0-1", MULTI_LINE, MULTI_LINE],
  ["DuplicateFunction", "local function g() end\nlocal function g() end", 1, "15-16", "Duplicate function definition: 'g' also defined on line $", "Duplicate function definition: 'g' also defined on line $"],
];

describe("a statement in an arm is linted as one outside it", () => {
  const expected = (at: { line: number; indent: number }, [code, , offset, columns, outside, inside]: Statement, arm: boolean) => {
    const [from, to] = columns.split("-").map((column) => Number(column) + at.indent);
    const place = code === "DuplicateLocal" ? at.indent + 7 : at.line + 1;
    return [`${at.line + offset}:${from}-${to} ${code}: ${(arm ? inside : outside).replace("$", String(place))}`];
  };

  test.each(STATEMENTS)("%s outside an arm", (...row) => {
    expect(reported(inFunction(row[1]), row[0])).toEqual(expected({ line: 1, indent: 2 }, row, false));
  });

  describe.each(KINDS)("in a %s", (kind) => {
    test.each(STATEMENTS)("%s", (...row) => {
      expect(reported(inFunction(inArm(kind, row[1])), row[0])).toEqual(expected({ line: 3, indent: 4 }, row, true));
    });
  });

  test.each(STATEMENTS)("%s in a function of a scene, at the arm's own line", (...row) => {
    expect(reported(inScene(inArm("queue", row[1])), row[0])).toEqual(expected({ line: 5, indent: 6 }, row, true));
  });

  test.each(STATEMENTS)("%s in an arm of an alternator that is an arm's value", (...row) => {
    expect(reported(inFunction(inArm("cycle", inArm("queue", row[1]))), row[0])).toEqual(expected({ line: 5, indent: 6 }, row, true));
  });

  test.each(STATEMENTS)("%s in a function in an arm", (...row) => {
    const body = `local g = function(x)\n${indented(row[1])}\nend\ng(1)`;
    expect(reported(inFunction(inArm("queue", body)), row[0])).toEqual(expected({ line: 4, indent: 6 }, row, false));
  });

  test("in the arms of an alternator that is a value", () => {
    expect(reported(inFunction("local r = cycle | local a, b = 1 a | 2 end\nreturn r"), "UnbalancedAssignment")).toEqual([`1:20-34 UnbalancedAssignment: ${UNBALANCED}`]);
  });
});

test("an assignment on a line with a syntax error is left alone, in an arm as outside one", () => {
  const broken = "local k = 1, m = 2\ndisplay(k)";
  expect(reported(inFunction(broken), "UnbalancedAssignment")).toEqual([]);
  expect(reported(inFunction(inArm("queue", broken)), "UnbalancedAssignment")).toEqual([]);
});

test("a line that a definition ignores gets no lint, in its arms either", () => {
  const body = 'define box.b {\n  color "red" queue | local a, b = 1 display(a, b) | 2 end\n}\nreturn box.b';
  expect(diagnoseDetailed(`define box { x = 1 }\n${inFunction(body)}`).map(({ code }) => code)).toEqual(["ignored-statement"]);
});

describe("an arm is a block of its own", () => {
  test("a local or a function of one arm is no duplicate of another arm's or of the function's", () => {
    expect(reported(inFunction("queue\n|\n  local a = 1\n  display(a)\n|\n  local a = 2\n  display(a)\nend"))).toEqual([]);
    expect(reported(inFunction("queue\n|\n  local function g() end\n  g()\n|\n  local function g() end\n  g()\nend"))).toEqual([]);
    expect(reported(inFunction("local function g() end\ng()\nqueue\n|\n  local function g() end\n  g()\n| 2\nend"), "DuplicateFunction", "DuplicateLocal")).toEqual([]);
  });

  test("the first statement of an arm is not on the line of a statement before it", () => {
    expect(reported(inFunction("queue | display(1) | display(2) end"))).toEqual([]);
    expect(reported(inFunction("queue | display(1) display(2) | display(3) end"))).toEqual([`1:21-31 SameLineStatement: ${SEMICOLON}`]);
    expect(reported(inFunction("queue | display(1); display(2) | display(3) end"))).toEqual([]);
    expect(reported(inFunction("queue | local a = 1; display(a); a = 2; display(a) | display(3) end"))).toEqual([]);
  });

  test("a value after a statement is no statement", () => {
    expect(reported(inFunction("return cycle | local a = 1 a | 2 end"))).toEqual([]);
  });

  test("a constant declared twice in an arm", () => {
    expect(reported(inFunction("queue\n|\n  const a, a = 1, 2\n  display(a)\n| 2\nend"), "DuplicateLocal")).toEqual(["3:13-14 DuplicateLocal: Variable 'a' already defined on column 11"]);
  });
});

describe("unreachable code around an alternator", () => {
  const unreachable = (at: string, reason: string) => `${at} UnreachableCode: Unreachable code (previous statement always ${reason})`;

  test("an arm that returns leaves the code after an alternator that may run no such arm reachable", () => {
    for (const body of ["queue\n| return 1\n| return 2\nend", "match x\n| 1 => return 1\n| 2 => return 2\nend", "cycle\n| return 1\n| display(2)\nend"]) {
      expect(reported(inFunction(`${body}\ndisplay(3)`), "UnreachableCode")).toEqual([]);
    }
  });

  test("code after an alternator whose every run returns", () => {
    expect(reported(inFunction("match x\n| 1 => return 1\n| other => return 2\nend\ndisplay(3)"))).toEqual([unreachable("5:2-12", "returns")]);
    expect(reported(inFunction("cycle\n| return 1\n| return 2\nend\ndisplay(3)"))).toEqual([unreachable("5:2-12", "returns")]);
  });

  test("code after a `break` or a `continue` in an arm", () => {
    const loop = (exit: string) => `while x do\n  queue\n  |\n    ${exit}\n    display(1)\n  | 2\n  end\n  display(2)\nend`;
    expect(reported(inFunction(loop("if x then break else break end")))).toEqual([unreachable("5:6-16", "breaks")]);
    expect(reported(inFunction(loop("if x then continue else continue end")))).toEqual([unreachable("5:6-16", "continues")]);
  });
});

const RETURNS = {
  "a match with an other arm": "match x\n| 1 => return 1\n| other => return 2\nend",
  "a cycle": "cycle\n| return 1\n| return 2\nend",
  "a chain": "chain\n| return 1\n| return 2\nend",
  "a shuffle": "shuffle\n| return 1\n| return 2\nend",
  "a shuffle cycle": "shuffle cycle\n| return 1\n| return 2\nend",
  "a shuffle chain": "shuffle chain\n| return 1\n| return 2\nend",
  "a plural of two arms with no name": "plural(x)\n| return 1\n| return 2\nend",
};

const FALLS = {
  "a match with no other arm": "match x\n| 1 => return 1\n| 2 => return 2\nend",
  "a match with a quoted other": 'match x\n| 1 => return 1\n| "other" => return 2\nend',
  "a queue": "queue\n| return 1\n| return 2\nend",
  "a shuffle queue": "shuffle queue\n| return 1\n| return 2\nend",
  "a plural with an other arm": "plural(x)\n| one => return 1\n| other => return 2\nend",
};

describe("a function that ends in an alternator", () => {
  test.each(Object.entries(RETURNS))("%s whose arms all return does not fall through", (_name, body) => {
    expect(reported(inFunction(body))).toEqual([]);
    expect(reported(inFunction(`if x == 3 then return 0 end\n${body}`))).toEqual([]);
  });

  test.each(Object.entries(FALLS))("%s whose arms all return falls through", (_name, body) => {
    const found = diagnoseDetailed(inFunction(`if x == 3 then return 0 end\n${body}`));
    expect(found.map(({ code, message, range }) => ({ code, message, range }))).toEqual([{
      code: "ImplicitReturn",
      message: implicit("", 2).replace(/^ ImplicitReturn: /, ""),
      range: { start: { line: 5, character: 2 }, end: { line: 5, character: 5 } },
    }]);
    expect(reported(inFunction(body), "ImplicitReturn")).toEqual([implicit("4:2-5", 3)]);
  });

  test("an alternator on one line that falls through is reported whole", () => {
    expect(reported(inFunction("queue | return 1 | return 2 end"))).toEqual([implicit("1:2-33", 2)]);
  });

  test("an arm that raises an error leaves", () => {
    expect(reported(inFunction('match x\n| 1 => return 1\n| other => error("no")\nend'))).toEqual([]);
  });

  test("an arm that does not return falls through", () => {
    expect(reported(inFunction("match x\n| 1 => return 1\n| other => display(2)\nend"))).toEqual([implicit("4:2-5", 3)]);
  });

  test("an arm's `break` leaves the loop around the alternator", () => {
    const loop = (arm: string) => `while true do\n  match x\n  | 1 =>\n    ${arm}\n  | other => return 1\n  end\nend`;
    expect(reported(inFunction(loop("break")))).toEqual([implicit("7:2-5", 6)]);
    expect(reported(inFunction(loop("display(1)")))).toEqual([]);
  });

  test("a syntax error in an arm silences the warning", () => {
    expect(reported(inFunction("match x\n| 1 => return 1\n| 2 => display(+)\nend"), "ImplicitReturn")).toEqual([]);
  });
});

describe("the type checker's return paths", () => {
  const URI = "inmemory:///main.sd";
  const checked = async (body: string) => {
    const text = `---\ntypecheck: strict\n---\n\nfunction f(x: number): number\n${indented(body)}\nend\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    const compiled = compiler.compile({ textDocument: { uri: URI } }).program;
    const { program } = await withTypes(compiler, compiled);
    const native = (program.diagnostics?.[URI] ?? []).filter(({ code }) => code === "FunctionExitsWithoutReturning" || code === "ImplicitReturn").map(({ code }) => code);
    const checker = new SparkdownTypechecker();
    checker.beginCompile([], []);
    const ported = checker.checkDocument(URI, text, compiler.documents.tree(URI)!, modeFromName("strict")!).map((found) => wordedCode(found));
    return { native, ported };
  };

  test.each(Object.entries(RETURNS))("%s whose arms all return", async (_name, body) => {
    expect(await checked(body)).toEqual({ native: [], ported: [] });
  });

  test.each(Object.entries(FALLS))("%s whose arms all return can fall through", async (_name, body) => {
    expect(await checked(body)).toEqual({ native: ["ImplicitReturn", "FunctionExitsWithoutReturning"], ported: ["FunctionExitsWithoutReturning"] });
  });

  test("a `break` in an arm leaves its loop", async () => {
    const loop = (arm: string) => `while true do\n  match x\n  | 1 =>\n    ${arm}\n  | other => return 1\n  end\nend`;
    expect((await checked(loop("break"))).native).toContain("FunctionExitsWithoutReturning");
    expect((await checked(loop("display(1)"))).native).toEqual([]);
  });
});

describe("a function declared in an arm is linted as one declared in the function", () => {
  const NAMED = "local function g()\n  local U = 1\n  return 2\nend";
  const VALUE = "local g = function()\n  local U = 1\n  return 2\nend";
  const LOCALS = "local function g()\n  local V\n  local W = 1\n  local W = 2\n  return W\nend\ng()";
  const functionUnused = (at: string) => `${at} FunctionUnused: Function 'g' is never used; prefix with '_' to silence`;

  test.each([
    ["a local function", NAMED, 17, 18, functionUnused],
    ["a local that holds a function", VALUE, 8, 9, (at: string) => unused(at, "g")],
  ])("%s, called or not", (_name, declared, from, to, uncalled) => {
    expect(reported(inFunction(`${declared}\ng()`))).toEqual([unused("2:10-11", "U")]);
    expect(reported(inFunction(declared))).toEqual([uncalled(`1:${from}-${to}`), unused("2:10-11", "U")].sort());
    for (const kind of KINDS) {
      expect(reported(inFunction(inArm(kind, `${declared}\ng()`)))).toEqual([unused("4:12-13", "U")]);
      expect(reported(inFunction(inArm(kind, declared))).sort()).toEqual([uncalled(`3:${from + 2}-${to + 2}`), unused("4:12-13", "U")].sort());
    }
  });

  test("on one line", () => {
    expect(reported(inFunction("cycle | local function g() local U = 1; return 2 end | display(1) end"))).toEqual([functionUnused("1:25-26"), unused("1:35-36", "U")]);
  });

  test("its locals and shadows", () => {
    const shadow = (at: string, line: number) => `${at} LocalShadow: Variable 'W' shadows previous declaration at line ${line}`;
    expect(reported(inFunction(LOCALS))).toEqual([unused("2:10-11", "V"), unused("3:10-11", "W"), shadow("4:10-11", 4)]);
    expect(reported(inFunction(inArm("cycle", LOCALS)))).toEqual([unused("4:12-13", "V"), unused("5:12-13", "W"), shadow("6:12-13", 6)]);
  });

  test("its expressions", () => {
    const body = "local function g(a)\n  for i = 3, 1 do display(i) end\n  return { b = a, b = 2 }\nend\ng(1)";
    expect(reported(inFunction(inArm("cycle", body)))).toEqual([
      "4:14-18 ForRange: For loop should iterate backwards; did you forget to specify -1 as step?",
      "5:22-23 TableLiteral: Table field 'b' is a duplicate; previously defined at line 6",
    ]);
  });

  test("a global function declared in an arm is known to the script", () => {
    expect(reported(inFunction(inArm("queue", "function g() return 1 end\ndisplay(g())")), "FunctionUnused", "UnknownGlobal")).toEqual([]);
  });

  test("a method named with `function` in a definition reads the function's local", () => {
    const script = "function outer(v)\n  local a = v\n  define thing {\n    function get()\n      return a\n    end\n  }\n  return thing.get()\nend\n\nscene start\n  Got {outer(7)}.\nend\n";
    expect(reported(script)).toEqual([]);
  });

  test("a function in a property of a definition in a function is linted once", () => {
    const script = inFunction("define item.b {\n  sharpness = queue | function() local U = 1; return 1 end | 2 end\n}\nreturn item.b");
    expect(reported(`define item { sharpness = 1 }\n${script}`, "LocalUnused")).toEqual([unused("3:41-42", "U")]);
  });
});
