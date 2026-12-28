import { afterAll, describe, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { DECLARATION_PLACEMENT_CODES } from "../../src/compiler/syntax/declarationPlacement";
import { compareWithPreSlice, luauCorpusCompile } from "../compiler/luauSyntaxParity";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { check, compilerOf, edit, lines, MAIN, missing, place, textOf, undeclaredIn } from "./undeclaredPropertyReports";
import { reportText } from "../reportText";

const LIMIT = 240_000;

const DEFINITIONS = lines(
  "define character.hero {",
  '  name = "Hero"',
  '  declare mood = "calm"',
  "}",
  "define item {",
  "  sharpness = 1",
  "}",
);

afterAll(disposeAnalyses);

const inHero = missing("sharpness", "hero");
const typo = missing("sharpnes", "item", "`sharpness`");
const typoInHero = missing("sharpnes", "hero");

const indented = (body: readonly string[]) => body.map((line) => `  ${line}`);

const ALTERNATORS = {
  queue: ["queue", "|", "|"],
  cycle: ["cycle", "|", "|"],
  chain: ["chain", "|", "|"],
  shuffle: ["shuffle", "|", "|"],
  "shuffle queue": ["shuffle queue", "|", "|"],
  match: ["match 1", "| 1 =>", "| other =>"],
  plural: ["plural 1", "| one =>", "| other =>"],
} as const;
const ALWAYS_RUN: readonly string[] = ["cycle", "chain", "shuffle", "match"];
type Kind = keyof typeof ALTERNATORS;

const arms = (kind: Kind, first: readonly string[], second: readonly string[] = ["Other."]): string[] => {
  const [head, one, other] = ALTERNATORS[kind];
  return [head, `  ${one}`, ...indented(indented(first)), `  ${other}`, ...indented(indented(second)), "end"];
};

const branches = (first: readonly string[], second?: readonly string[]): string[] => [
  "if true then",
  ...indented(first),
  ...(second ? ["else", ...indented(second)] : []),
  "end",
];

const scene = (...body: string[]) => check(DEFINITIONS + lines("scene start", "  & local x = character.hero", ...indented(body), "end"));

const assign = "& x = new item()";
const reads = (key: string) => [`& print(x.${key})`, `{x.${key}}`];

describe.each(Object.keys(ALTERNATORS) as Kind[])("a local assigned in an arm of a `%s`", { timeout: LIMIT }, (kind) => {
  test("holds the new value in the rest of the arm", async () => {
    expect(await scene(...arms(kind, [assign, ...reads("sharpness")]))).toEqual([]);
    expect(await scene(...arms(kind, [assign, ...reads("sharpnes")]))).toEqual([typo, typo]);
  });

  test("holds either value after the block when one arm assigns it", async () => {
    expect(await scene(...arms(kind, [assign]), ...reads("sharpness"), ...reads("sharpnes"))).toEqual([]);
  });

  test("holds the new value after the block when every arm assigns it and one always runs", async () => {
    expect(await scene(...arms(kind, [assign], [assign]), ...reads("sharpness"))).toEqual([]);
    expect(await scene(...arms(kind, [assign], [assign]), ...reads("sharpnes"))).toEqual(ALWAYS_RUN.includes(kind) ? [typo, typo] : []);
  });

  test("holds the old value above the assignment and in another arm", async () => {
    expect(await scene(...arms(kind, [...reads("sharpness"), assign]))).toEqual([inHero, inHero]);
    expect(await scene(...arms(kind, [assign], reads("sharpness")))).toEqual([inHero, inHero]);
    expect(await scene("for i = 1, 2 do", ...indented(arms(kind, [...reads("sharpness"), assign])), "end")).toEqual([inHero, inHero]);
  });

  test("keeps its warnings when no arm assigns it", async () => {
    expect(await scene(...arms(kind, reads("sharpness")), ...reads("sharpness"))).toEqual([inHero, inHero, inHero, inHero]);
    expect(await scene("& local y = character.hero", ...arms(kind, ["& y = new item()", ...reads("sharpness")]), ...reads("sharpness"))).toEqual([inHero, inHero, inHero, inHero]);
  });
});

describe("an arm reads as a branch of an `if` does", { timeout: LIMIT }, () => {
  const cases: [name: string, first: string[], second: string[] | undefined, after: string[]][] = [
    ["an `if` in the arm", ["if 1 then", `  ${assign}`, "  {x.sharpnes}", "else", "  {x.sharpness}", "end", ...reads("sharpnes")], undefined, reads("sharpnes")],
    ["an alternator in the arm", [...arms("cycle", [assign, "{x.sharpnes}"], reads("sharpness")), ...reads("sharpnes")], undefined, reads("sharpnes")],
    ["a choice in the arm", ["choose", "  * One", `    ${assign}`, "    {x.sharpnes}", "  * Two", "    {x.sharpness}", "end", "{x.sharpness}"], ["{x.sharpness}"], ["{x.sharpness}"]],
    ["a compound assignment", ["& local y = 1", "& y = y + 1", "& y += 1", ...reads("sharpness")], undefined, reads("sharpness")],
    ["a local of the arm", ["& local z = new item()", "& print(z.sharpnes)", "{z.sharpnes}"], undefined, ["{z.sharpnes}"]],
    ["a local of the arm with the name", ["& local x = new item()", ...reads("sharpness"), "& x = {}"], undefined, reads("sharpness")],
  ];
  test.each(cases)("with %s", async (_, first, second, after) => {
    const inIf = await scene(...branches(first, second), ...after);
    for (const kind of ["queue", "cycle"] as const) expect([kind, await scene(...arms(kind, first, second), ...after)]).toEqual([kind, inIf]);
  });

  test("inside an `if`, a choice and a branch", async () => {
    expect(await scene("if true then", ...indented(arms("queue", [assign, "{x.sharpnes}"])), "  {x.sharpness}", "end", "{x.sharpness}")).toEqual([typo]);
    expect(await scene("choose", "  * One", ...indented(indented(arms("queue", [assign, "{x.sharpnes}"], ["{x.sharpness}"]))), "  * Two {x.sharpness}", "end", "{x.sharpness}")).toEqual([typo, inHero]);
    const branch = ["branch inner", "  & local y = character.hero", ...indented(arms("queue", ["& y = new item()", "{y.sharpnes}"])), "  {y.sharpness}", "end"];
    expect(await scene("Hello.", ...branch)).toEqual([typo]);
  });

  test("when the scene has no other code", async () => {
    expect(await check(DEFINITIONS + lines("scene start", ...indented(arms("queue", ["& local z = new item()", "{z.sharpnes}"])), "end"))).toEqual([typo]);
  });

  test("when the alternator stands in script code", async () => {
    const marked = (kind: string, second: string) => `& ${kind} | x = new item() | ${second} end`;
    expect(await scene(marked("queue", "print(x.sharpness)"), ...reads("sharpness"))).toEqual([inHero]);
    expect(await scene(marked("cycle", "x = new item()"), ...reads("sharpnes"))).toEqual([typo, typo]);
    expect(await scene("choose", "  * One", `    ${marked("queue", "print(1)")}`, "  * Two {x.sharpness}", "end")).toEqual([]);
    expect(await scene(...arms("queue", [marked("queue", "print(1)"), "{x.sharpness}"]), ...reads("sharpness"))).toEqual([]);
    const inFunction = (...body: string[]) => check(DEFINITIONS + lines("function probe()", "  local x = character.hero", ...indented(body), "end"));
    const first = ["x = new item()", "print(x.sharpness)", "print(x.sharpnes)"];
    expect(await inFunction(...arms("queue", first, ["print(x.sharpness)"]), "print(x.sharpness)")).toEqual([typo, inHero]);
    expect(await inFunction(...arms("cycle", ["x = new item()"], ["x = new item()"]), "print(x.sharpnes)")).toEqual([typo]);
    expect(await inFunction(...arms("queue", ["print(x.sharpnes)"]), "print(x.sharpnes)")).toEqual([typoInHero, typoInHero]);
  });
});

test.each([
  "queue | print(x.name) | print(x.sharpnes) end",
  "queue | cycle | print(x.sharpnes) | print(1) end | print(2) end",
])("%s warns in a scene, where no arm assigns, as it does in a function", { timeout: LIMIT }, async (alternator) => {
  expect(await check(DEFINITIONS + lines("function probe()", "  local x = character.hero", `  ${alternator}`, "end"))).toEqual([typoInHero]);
  expect(await scene(`& ${alternator}`)).toEqual([typoInHero]);
  expect(await scene(`& ${alternator}`, ...arms("queue", ["& local y = 1"]))).toEqual([typoInHero]);
  expect(await scene("Hello.", "branch inner", "  & local x = character.hero", `  & ${alternator}`, "end")).toEqual([typoInHero]);
});

describe("an alternator that is not written in full", { timeout: LIMIT }, () => {
  const strict = async (...body: string[]) => {
    const script = lines("---", "typecheck: strict", "---") + DEFINITIONS + lines("scene start", "  & local x = character.hero", ...indented(body), "end");
    const { program } = await compileTyped(compilerOf({ [MAIN]: script }), MAIN);
    return (program.diagnostics?.[MAIN] ?? []).flatMap(({ origin, code, range }) => (origin === "types" ? [`${script.split("\n")[range.start.line]!.trim()}: ${String(code)}`] : [])).sort();
  };
  const unchanged = ["& print(x.sharpness): undeclared-key", "{x.sharpness}: undeclared-key"];
  const cases: [name: string, block: string[]][] = [
    ["no arm yet", ["queue", `  ${assign}`, "end"]],
    ["no arm yet, in an `if`", ["if true then", "  queue", `    ${assign}`, "  end", "end"]],
    ["no arm yet, in another's arm", ["queue", "  |", "    queue", `      ${assign}`, "    end", "  |", "    Other.", "end"]],
    ["a statement before its first arm", ["queue", `  ${assign}`, "  |", "    & print(1)", "end"]],
    ["empty arms", ["queue", "  |", "  |", "end"]],
  ];
  test.each(cases)("with %s keeps the warnings after it", async (_, block) => {
    expect(await strict(...block, ...reads("sharpness"))).toEqual(unchanged);
  });

  test("with a statement where script code takes a value gives a scene the warnings of a function", async () => {
    const nested = "queue | queue | x = new item() | print(1) end | print(2) end";
    expect(await check(DEFINITIONS + lines("function probe()", "  local x = character.hero", `  ${nested}`, "  print(x.sharpness)", "end"))).toEqual([]);
    expect(await scene(`& ${nested}`, ...reads("sharpness"))).toEqual([]);
    expect(await scene(...arms("queue", [`& ${nested}`]), ...reads("sharpness"))).toEqual([]);
  });
});

const BROKEN = "local s = `a {} b`";
const TYPED_DEFINE = ["if true then", "  define foo {", "    a: number = 1", "  }", "end"];

const MALFORMED = "Malformed interpolated string, expected expression inside '{}'";

test.each<[where: string, line: number, body: string[], message?: string]>([
  ["in an arm", 3, ["cycle", "  |", `    ${BROKEN}`, "  |", "    Hi.", "end"]],
  ["in an arm of an alternator in script code", 1, ["local s = cycle | `a {} b` | 'c' end", "Hello."]],
  ["below an arm that holds code", 7, ["cycle", "  |", "    & local a = 1", "  |", "    Hi.", "end", `& ${BROKEN}`]],
  ["that names a line, below an arm that holds code", 8, ["cycle", "  |", "    & local a = 1", "  |", "    Hi.", "end", "if (true", "then", "  print(1)", "end"], "Expected ')' (to close '(' at line 8), got 'then'"],
  ["in an arm below a definition with types", 8, [...TYPED_DEFINE, "cycle", "  |", `    ${BROKEN}`, "  |", "    Hi.", "end"]],
  ["below an arm and a definition with types", 12, [...TYPED_DEFINE, "cycle", "  |", "    & local a = 1", "  |", "    Hi.", "end", `& ${BROKEN}`]],
])("a syntax error %s is reported once, at line %i, as the parity check expects", { timeout: LIMIT }, async (_, line, body, message = MALFORMED) => {
  const script = lines("scene start", ...indented(body), "end");
  expect(compareWithPreSlice(luauCorpusCompile("arm", script)).mismatch).toBeUndefined();
  const { program } = await compileTyped(compilerOf({ [MAIN]: script }), MAIN);
  const reported = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => !DECLARATION_PLACEMENT_CODES.includes(String(code)));
  expect(reported.map(({ code, data, range, message }) => `${range.start.line} ${reportText({ code, message, data })}`)).toEqual([`${line} ${message}`]);
});

describe("the other type warnings", { timeout: LIMIT }, () => {
  const types = async (...text: string[]) => {
    const script = lines("---", "typecheck: strict", "---", ...text);
    const { program } = await compileTyped(compilerOf({ [MAIN]: script }), MAIN);
    return (program.diagnostics?.[MAIN] ?? []).filter(({ origin }) => origin === "types").map(({ code, range }) => `${range.start.line - 3} ${String(code)}`);
  };

  test("are given inside an arm, and follow its assignments after it", async () => {
    const wrong = ["& local w: number = \"a\"", '& n = "a"'];
    const inScene = (block: string[]) => types("scene start", "  & local n = 1", ...indented(block), "  & local s: string = n", "end");
    expect(await inScene(arms("queue", wrong))).toEqual(["4 TypeMismatch", "9 TypeMismatch"]);
    expect(await inScene(arms("cycle", wrong, wrong))).toEqual(["4 TypeMismatch", "7 TypeMismatch"]);
    expect(await inScene(arms("cycle", ["Hi."]))).toEqual(["8 TypeMismatch"]);
  });

  test("know what the arms of a function return", async () => {
    const make = ["function make()", ...indented(arms("cycle", ["return 1"], ["return 2"])), "end"];
    expect(await types(...make, "scene start", "  & local n: number = make()", "end")).toEqual([]);
    expect(await types(...make, "scene start", "  & local s: string = make()", "end")).toEqual(["9 TypeMismatch"]);
    const matched = ["function f(x: number)", "  match x", "  | 1 =>", "    return 1", "  | other =>", "    return 2", "  end", "end"];
    expect(await types(...matched, "function g(): number", "  local n: number = f(1)", "  return n", "end")).toEqual([]);
  });
});

test("an edit in an arm gives the warnings a cold compile gives", { timeout: LIMIT }, async () => {
  const compiler = compilerOf({ [MAIN]: DEFINITIONS + lines("scene start", "  & local x = character.hero", ...indented(arms("queue", ["One.", "{x.sharpness}"])), "  {x.sharpness}", "end") });
  const checks = newTypeChecks();
  const steps: [find: string, replacement: string, expected: string[]][] = [
    ["One.", "One, two.", [inHero, inHero]],
    ["One, two.", assign, []],
    ["{x.sharpness}", "{x.sharpnes}", [typo]],
    ["Other.", "Other {x.sharpness}.", [typo, inHero]],
    ["queue", "cycle", [typo, inHero]],
    [assign, "& x = character.hero", [typoInHero, inHero, inHero]],
    ["& x = character.hero", "One.\n\n      More.", [typoInHero, inHero, inHero]],
  ];
  for (const [find, replacement, expected] of steps) {
    edit(compiler, MAIN, find, replacement);
    const { program } = await compileTyped(compiler, MAIN, checks);
    const text = textOf(compiler, MAIN);
    const found = undeclaredIn(program);
    expect(found.map((diagnostic) => place(text, diagnostic))).toEqual(expected);
    const cold = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    expect(found).toEqual(undeclaredIn(cold.program));
  }
});
