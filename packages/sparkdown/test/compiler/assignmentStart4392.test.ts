import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { collectDiagnostics, makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { luauKind, statementExtentProblems } from "./luauStatementExtents";
import { parseOfficialSyntax } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const luau = await loadOfficialLuauVm();

const NUMBERS = ["a", "b", "c", "d", "s", "n"];
const T = '{ 1, 2, k = { 1, 2, 3 }, x = 9 }';
const J = "{ 1, 2, 3, 4 }";
const ALPHA = "function alpha(v: any) s = v return t end";
const SELF = "function t:m(v: any) return self end";
const LOCALS = `local ${NUMBERS.join(", ")} = 1, 2, 3, 4, 0, 0 local t: any = ${T} local j: any = ${J} local ${ALPHA} ${SELF}`;
const RESET = `  ${NUMBERS.join(", ")} = 1, 2, 3, 4, 0, 0\n  t = ${T}\n  j = ${J}\n  ${SELF}`;
const STORES = `${[...NUMBERS, "t", "j"].map((name) => `store ${name}: any = 0`).join("\n")}\n${ALPHA}\nfunction reset()\n${RESET}\nend`;
const RESULT = `return ${NUMBERS.join(", ")}, t[1], t[2], t.x, j[1]`;
const JOIN = 'function join(...)\n  local r = table.pack(...)\n  for i = 1, r.n do r[i] = type(r[i]) == "table" and "table" or tostring(r[i]) end\n  return table.concat(r, " ")\nend\n';

function luauValues(body: string): string {
  const run = luau(`${JOIN}local function f()\n${LOCALS}\n${body}\n${RESULT}\nend\nreturn join(f())`);
  expect(run.error, body).toBeNull();
  return run.returned.replace(/^"|"$/g, "");
}

function play(text: string, context: RecordingContext): string[] {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  expect(errorMessages).toEqual([]);
  return story.ContinueMaximally().trim().split("\n");
}

function functionsPlayAsLuau(bodies: readonly string[], context: RecordingContext, place: (body: string) => string = (body) => body) {
  const functions = bodies.map((body, i) => `function f${i}()\n${LOCALS}\n${place(body)}\n${RESULT}\nend\n`).join("");
  const output = play(`${JOIN}${functions}scene start\n${bodies.map((_, i) => `  {join(f${i}())}`).join("\n")}\nend\n`, context);
  expect(output.map((line, i) => `${bodies[i]} | ${line}`)).toEqual(bodies.map((body) => `${body} | ${luauValues(body)}`));
}

function linesPlayAsLuau(lines: readonly string[], context: RecordingContext) {
  const scene = lines.map((line) => `  & reset()\n  & ${line}\n  {join(result())}`).join("\n");
  const output = play(`${JOIN}${STORES}\nfunction result()\n${RESULT}\nend\nscene start\n${scene}\nend\n`, context);
  expect(output.map((line, i) => `${lines[i]} | ${line}`)).toEqual(lines.map((line) => `${line} | ${luauValues(line)}`));
}

function assignmentsIn(text: string): string[] {
  const found: string[] = [];
  parseSource(text).iterate({
    enter: (node) => void (luauKind(node.name) === "Reassignment" && found.push(text.slice(node.from, node.to).trim())),
  });
  return found;
}

function extentProblems(text: string, code = text, from = 0): string[] {
  const { root, errors } = parseOfficialSyntax(code);
  expect(errors, `Luau accepts ${code}`).toBe(0);
  return statementExtentProblems(parseSource(text), text, { luau: code, root, from, to: from + code.length, documentOffset: (at) => at + from });
}

const inFunction = (body: string) => `function f()\n${body}\nend\n`;
const LINE_HEAD = "scene start\n  & ";
const onLine = (body: string) => `${LINE_HEAD}${body}\nend\n`;

function expectAssignments(body: string, wanted: string[], places: ("function" | "line")[] = ["function", "line"]) {
  for (const place of places) {
    const text = place === "line" ? onLine(body) : inFunction(body);
    expect(assignmentsIn(text), `${place}: ${body}`).toEqual(wanted);
    expect(place === "line" ? extentProblems(text, body, LINE_HEAD.length) : extentProblems(text), `${place}: ${body}`).toEqual([]);
  }
}

const inArm = (body: string) => `match 0\n  | 0 =>\n    ${body}\n  | other => a = 90\nend`;
const inOneLineArm = (body: string) => `match 0 | 0 => ${body} | other => a = 90 end`;

describe("an assignment after another statement on an `&` line (I-4361)", () => {
  const LINES: [string, string[]][] = [
    ["s = 5 n = 7", ["s = 5", "n = 7"]],
    ["s = 5; n = 7", ["s = 5", "n = 7"]],
    ["s = 5;n = 7", ["s = 5", "n = 7"]],
    ["s = 5; n = 7; s = 9", ["s = 5", "n = 7", "s = 9"]],
    ["s = 5 n += 7", ["s = 5", "n += 7"]],
    ["s = 5; n += 7", ["s = 5", "n += 7"]],
    ["s += 1; n = 2", ["s += 1", "n = 2"]],
    ["t.x = 1; n = 2", ["t.x = 1", "n = 2"]],
    ["s = 'x'; n = 2", ["s = 'x'", "n = 2"]],
    ["s, n = 1, 2 s = 8", ["s, n = 1, 2", "s = 8"]],
    ["t[1] = 5 n = t[1]", ["t[1] = 5", "n = t[1]"]],
    ["s = alpha(5).x n = 7", ["s = alpha(5).x", "n = 7"]],
    ["alpha(1) s = 3 n = 4", ["s = 3", "n = 4"]],
    ["alpha(1); s = 3; n = 4", ["s = 3", "n = 4"]],
    ["s = 5 if s == 5 then n = 1 end s = 6", ["s = 5", "n = 1", "s = 6"]],
    ["s, n = 1 , if true then 2 else 3 a = 9", ["s, n = 1 , if true then 2 else 3", "a = 9"]],
  ];
  const CONTROLS: [string, string[]][] = [
    ["local q = 5 s = q n = 3", ["s = q", "n = 3"]],
    ["s = 5; alpha(1)", ["s = 5"]],
    ["alpha(1) s = 3", ["s = 3"]],
    ["do s = 1; n = 2 end", ["s = 1", "n = 2"]],
    ["if s == 0 then s = 1 n = 2 end", ["s = 1", "n = 2"]],
  ];

  test.each([...LINES, ...CONTROLS])("%s", (line, wanted) => {
    expectAssignments(line, wanted);
  });

  test("with Luau's values", (context) => {
    linesPlayAsLuau([...LINES, ...CONTROLS].map(([line]) => line), context);
  });

  test("under an option", () => {
    const head = "scene start\n  * Go.\n    & ";
    for (const [line, wanted] of LINES) {
      const text = `${head}${line}\nend\n`;
      expect(assignmentsIn(text), line).toEqual(wanted);
      expect(extentProblems(text, line, head.length), line).toEqual([]);
    }
  });

  test("while the next `&` and an arrow after the value stay outside it", (context) => {
    expect(play("store a: any = 0\nstore b: any = 0\nscene start\n  & a = 1 & b = 2 -> other\n  Not here.\nend\nscene other\n  Got {a} {b}.\nend\n", context)).toEqual(["Got 1 2."]);
    const text = onLine("a = 1 & b = 2 -> other");
    expect(assignmentsIn(text)).toEqual(["a = 1", "b = 2"]);
  });

  test.each(["a =", "a = 1 b =", "a = 1; b ="])("with one error for the assignment that has no value in `& %s`", (line) => {
    const { errorMessages } = collectDiagnostics(`store a: any = 0\nstore b: any = 0\n${onLine(line)}`);
    expect(errorMessages).toEqual([expect.stringContaining("Expected identifier when parsing expression")]);
  });
});

describe("a call whose long string holds a `]` is no assignment (I-4373)", () => {
  const CALLS = ["alpha[=[a]b]=]", "alpha[=[text]=]", "alpha[[a]b]]", "alpha[=[a]]b]=]", "alpha[==[a]b]==]", "alpha[[=]]"];

  test.each(CALLS)("%s", (call) => {
    expectAssignments(call, []);
    expectAssignments(`n = 2 ${call}`, ["n = 2"]);
    expectAssignments(`${call} n = 2`, ["n = 2"]);
    expectAssignments(`n = ${call}.x`, [`n = ${call}.x`]);
  });

  test("with Luau's values", (context) => {
    const bodies = CALLS.flatMap((call) => [call, `n = 2 ${call} b = 7`, `n = ${call}.x`]);
    functionsPlayAsLuau(bodies, context);
    functionsPlayAsLuau(bodies, context, inArm);
    linesPlayAsLuau(["alpha[=[a]b]=]", "n = 2 alpha[=[a]b]=]"], context);
  });

  test.each(CALLS)("after an assignment on a story line: %s", (call) => {
    const text = `store n: any = 0\nfunction alpha(v: any) return { x = v } end\nscene start\n  n = 2 ${call}\nend\n`;
    expect(assignmentsIn(text)).toEqual(["n = 2"]);
    expect(collectDiagnostics(text).errorMessages).toEqual([]);
  });
});

const INDEXES = ["[[x]]", "[=[x]=]", "[[a]b]]", "[==[ ]] ]=] ]==]", "t.k[1]", "t.k[ j[1] ]", "t.k[ j[ j[ j[ j[1] ] ] ] ]", "(alpha(j))[1]", "--[[c]] 1", "--[[it's [ ]] 1", "--[=[ ]] ]=] 1", "#[[a]]", "j[--[[c]] 1]", "({ [1] = 1 })[1]", "3 - 2", "']'"];

describe("an assignment to an index that holds brackets, a long string or a comment (I-4404)", () => {
  const TARGETS = [...INDEXES.map((index) => `t[ ${index} ]`), "j[1]", "j[j[1]]", "alpha(alpha(alpha(1))).x", "alpha(--[[)]] 1).x", "alpha([[)]]).x"];

  test.each(TARGETS)("%s", (target) => {
    for (const operator of ["=", "+="]) expectAssignments(`${target} ${operator} 4`, [`${target} ${operator} 4`]);
    expectAssignments(`n = 1 ${target} = 4 s = 2`, ["n = 1", `${target} = 4`, "s = 2"]);
    expectAssignments(`${target}, b = 4, 5`, [`${target}, b = 4, 5`]);
    expectAssignments(`b, ${target} = 4, 5`, [`b, ${target} = 4, 5`]);
  });

  const BODIES = TARGETS.flatMap((target) => [`${target} = 4`, `n = 1 ${target} = 4 s = 2`, `${target}, b = 4, 5`, `b, ${target} = 4, 5`]);

  test("with Luau's values in a function's body", (context) => {
    functionsPlayAsLuau(BODIES, context);
  });

  test("with Luau's values in an alternator's arm", (context) => {
    functionsPlayAsLuau(BODIES, context, inArm);
  });

  test("with Luau's values in an arm on one line", (context) => {
    functionsPlayAsLuau(BODIES, context, inOneLineArm);
  });
});

describe("an assignment with a comment in its target (I-4504)", () => {
  const COMMENTS = ["--[[c]]", "--[==[c]==]", "--[====[ ]==] ]====]", "--[[c]] --[[d]]"];
  const targetsWith = (comment: string) => [
    `b ${comment} `,
    `b${comment}`,
    `t.x ${comment} `,
    `t[1] ${comment} `,
    `t ${comment} .x `,
    `t${comment}.x `,
    `t ${comment} [1] `,
    `t${comment}[1] `,
    `alpha ${comment} (1).x `,
    `t:m ${comment} ().x `,
    `t ${comment} :m().x `,
  ];
  const listsWith = (comment: string) => [`b ${comment}, d `, `b, ${comment} d `, `t[1] ${comment} , ${comment} t ${comment} .x `];

  test.each(COMMENTS.flatMap(targetsWith))("%s", (target) => {
    for (const operator of ["=", "+="]) {
      expectAssignments(`${target}${operator} 2`, [`${target}${operator} 2`]);
      for (const before of ["a = 1", "s = (true)", "s = b"]) expectAssignments(`${before} ${target}${operator} 2`, [before, `${target}${operator} 2`]);
      for (const before of ["local q = 1", "alpha(1)"]) expectAssignments(`${before} ${target}${operator} 2`, [`${target}${operator} 2`], ["function"]);
    }
  });

  test.each(COMMENTS.flatMap(listsWith))("%s", (targets) => {
    expectAssignments(`${targets}= 2, 3`, [`${targets}= 2, 3`]);
    expectAssignments(`a = 1 ${targets}= 2, 3`, ["a = 1", `${targets}= 2, 3`]);
    expectAssignments(`local q = 1 ${targets}= 2, 3`, [`${targets}= 2, 3`], ["function"]);
  });

  test.each(["t:m() ..= 'x'", "t:m() = 2", "t:m():m() ..= 'x'"])("and a method's call is no target in `%s`", (line) => {
    for (const text of [inFunction(line), onLine(line)]) expect(assignmentsIn(text)).toEqual([]);
  });

  const PLAYED = COMMENTS.slice(0, 2);
  const BODIES = [...PLAYED.flatMap(targetsWith).map((target) => `${target}= 2`), ...PLAYED.flatMap(listsWith).map((targets) => `${targets}= 2, 3`)].flatMap((statement) => [statement, `a = 7 ${statement}`, `local q = 1 ${statement}`]);

  test("with Luau's values in a function's body", (context) => {
    functionsPlayAsLuau(BODIES, context);
  });

  test("with Luau's values in an alternator's arm", (context) => {
    functionsPlayAsLuau(BODIES, context, inArm);
  });
});

describe("a value list that goes on over a line break opens no assignment", () => {
  const LISTS: [string, number][] = [
    ["a, b = s,\nb, --[[c]] 1", 1],
    ["a, b, c = s,\nb, --[[c]] 1", 1],
    ["a, b, c = s,\n  b, --[[c]] 1", 1],
    ["a, b, c = s,\nb, --[[c]]\n1", 1],
    ["a, b, c = s,\nb,\n1", 1],
    ["a, b, c = s,\nb, -- c\n1", 1],
    ["a, b, c, d = s,\nb, --[[c]] 1,\n2", 1],
    ["a, b, c = s,\nt.k[1], --[[c]] 1", 1],
    ["a, b, c = s,\nt[--[[c]] 1],\n1", 1],
    ["local p, q, r = s,\nb, --[[c]] 1", 0],
    ["a[t[--[[c]] 1]], b = 1, 2", 1],
    ["a, --[[c\n]] b = 1, 2", 1],
    ["a, b, -- c\n  c = 1, 2, 3", 1],
  ];

  test.each(LISTS)("%j", (body, count) => {
    const text = inFunction(body);
    expect(assignmentsIn(text)).toHaveLength(count);
    expect(extentProblems(text)).toEqual([]);
  });

  test("with Luau's values", (context) => {
    functionsPlayAsLuau(LISTS.map(([body]) => body).filter((body) => !body.startsWith("a[")), context);
  });
});

const STORY = `${inFunction("  s = 5 n --[[c]] = 7\n  t[ [[x]] ], b = 1, 2\n  a = 1 t --[[d]] .x = 2\n  alpha[=[a]b]=]\n  a, b = s,\nb, --[[c]] 1")}scene start\n  & s = 5 n += 7; t[ j[ j[1] ] ], s = s, n\n  & a = 1 & b = 2\nend\n`;

test("both engines read these forms alike", async () => {
  const { divergences } = await compareEnginesFull(STORY);
  expect(divergences.length, formatDivergences(STORY, divergences.slice(0, 5))).toBe(0);
});

test("an edit gives the tree and the annotations of a cold parse", () => {
  const editor = new Editor(openRegistry(URI, STORY), URI, STORY);
  for (const match of STORY.matchAll(/--\[\[|\]\]|[[\],;&]|\+?=/g)) {
    editor.replace(match.index, match.index + match[0].length, "");
    expectParity(editor.registry, URI, editor.text, `without ${match[0]} at ${match.index}`);
    editor.replace(match.index, match.index, match[0]);
    expectParity(editor.registry, URI, STORY, `with ${match[0]} at ${match.index} again`);
  }
});
