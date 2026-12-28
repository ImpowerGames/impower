import { afterAll, describe, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;

afterAll(disposeAnalyses);

const FILE = lines("function half(n: number): number", "  return n / 2", "end", "store coins = 1", "store open = true");

const ALTERNATORS = {
  queue: ["queue", "|", "|"],
  cycle: ["cycle", "|", "|"],
  chain: ["chain", "|", "|"],
  shuffle: ["shuffle", "|", "|"],
  "shuffle queue": ["shuffle queue", "|", "|"],
  match: ["match 1", "| 1 =>", "| other =>"],
  plural: ["plural 1", "| one =>", "| other =>"],
} as const;
type Kind = keyof typeof ALTERNATORS;
const KINDS = Object.keys(ALTERNATORS) as Kind[];

const indented = (body: readonly string[]) => body.map((line) => `  ${line}`);

const arms = (kind: Kind, first: readonly string[], second: readonly string[]): string[] => {
  const [head, one, other] = ALTERNATORS[kind];
  return [head, `  ${one}`, ...indented(indented(first)), `  ${other}`, ...indented(indented(second)), "end"];
};
const branches = (first: readonly string[], second: readonly string[]): string[] => ["if open then", ...indented(first), "else", ...indented(second), "end"];

const unknown = (name: string) => `${name}: Unknown global '${name}'; consider assigning to it first`;
const mismatch = (value: string) => wrong(value, "number", "string");

interface Case {
  first: string[];
  second?: string[];
  strict: string[];
  nonstrict?: string[];
}

const inBranch = (block: string[]) => inScene("Hello.", "-> inner", "branch inner", "  & local y = 1", ...indented(block), "end");
const underLocal = (block: string[]) => inScene("& local y = 1", ...block);

const STORY: Record<string, Case> = {
  "a local of the other arm, in script": { first: ["& local a = 1"], second: ["& print(a)"], strict: [unknown("a")], nonstrict: [unknown("a")] },
  "a local of the other arm, in text": { first: ["& local a = 1"], second: ["{a}"], strict: [unknown("a")], nonstrict: [unknown("a")] },
  "a typed local": { first: ['& local n: number = "ten"'], strict: [mismatch('"ten"')] },
  "an argument, in script and in text": { first: ['& print(half("x"))', 'A {half("y")} b.'], second: ['{half("z")}'], strict: [mismatch('"x"'), mismatch('"y"'), mismatch('"z"')] },
  "text in an arm without script": { first: ["BOB", '  A {half("x")} b.'], strict: [mismatch('"x"')] },
  "the options of a choice": {
    first: ["choose", '  * One {half("w")}', "    & local q = 1", '    & print(half("x"))', '    {half("y")} {half(q)}', '  * Two {half("z")}', "end"],
    strict: [mismatch('"w"'), mismatch('"x"'), mismatch('"y"'), mismatch('"z"')],
  },
  "a loop, an `if` and another alternator": {
    first: ["for i = 1, 2 do", '  {half(i)} {half("w")}', "end", "if coins then", '  {half("x")}', "end", "queue", "  |", '    {half("y")}', '    & print(half("z"))', "end"],
    strict: [mismatch('"w"'), mismatch('"x"'), mismatch('"y"'), mismatch('"z"')],
  },
  "a local that the arm assigns": { first: ["& y = 2", "{half(y)}", '& local z = "s"', "{half(z)}"], second: ["{half(y)}"], strict: [mismatch("z")] },
  "a store": { first: ['& coins = "a"'], second: ["& coins = 2"], strict: [mismatch('"a"')] },
  "nothing wrong": { first: ["& local a = half(2)", "{a} {half(a)}", "& y = 3"], second: ["& y = half(3)", "{y} {half(y)}"], strict: [] },
};

const inFunction = (block: string[]) => lines("function f(): number", "  local y = 1", ...indented(block), "  return y", "end") + SCENE;
const inDefinition = (block: string[]) => lines("define tool {", "  use = function(y: number)", ...indented(indented(block)), "  end", "}") + SCENE;
const inMethod = (block: string[]) => lines("define tool {", "  function use(y: number)", ...indented(indented(block)), "  end", "}") + SCENE;

const SCRIPT: Record<string, Case> = {
  "a local of the other arm": { first: ["local a = 1"], second: ["print(a)"], strict: [unknown("a")], nonstrict: [unknown("a")] },
  "a typed local and an argument": { first: ['local n: number = "ten"', 'print(half("x"))'], second: ['half("y")'], strict: [mismatch('"ten"'), mismatch('"x"'), mismatch('"y"')] },
  "a loop with a wrong argument": { first: ["for i = 1, 2 do", '  print(half("x"), half(i))', "end"], strict: [mismatch('"x"')] },
  "nothing wrong": { first: ["local a = half(2)", "print(a)", "y = 3"], second: ["y = half(3)"], strict: [] },
};

const messages = async (strict: boolean, text: string) => (await reports((strict ? STRICT : "") + FILE + text)).sort();

const expectAsInIf = async (place: (block: string[]) => string, { first, second = [], strict, nonstrict = [] }: Case, fill: string, kinds: readonly Kind[]) => {
  const other = second.length > 0 ? second : [fill];
  for (const [isStrict, expected] of [
    [true, strict],
    [false, nonstrict],
  ] as const) {
    const inIf = await messages(isStrict, place(branches(first, other)));
    expect(inIf).toEqual([...expected].sort());
    for (const kind of kinds) expect([kind, await messages(isStrict, place(arms(kind, first, other)))]).toEqual([kind, inIf]);
  }
};

describe("an arm of an alternator gets the messages of an `if` body (I-4428)", { timeout: LIMIT }, () => {
  test.each(Object.entries(STORY))("in a scene: %s", async (_, given) => {
    await expectAsInIf(underLocal, given, "Hi.", KINDS);
  });

  test.each(Object.entries(STORY))("in a branch: %s", async (_, given) => {
    await expectAsInIf(inBranch, given, "Hi.", ["queue", "match"]);
  });

  test.each(Object.entries(SCRIPT))("in a function: %s", async (_, given) => {
    await expectAsInIf(inFunction, given, "print(1)", KINDS);
  });

  const { "a local of the other arm": otherArm, ...reportedByTypes } = SCRIPT;

  test.each(Object.entries(reportedByTypes))("in a definition's function: %s", async (_, given) => {
    await expectAsInIf(inDefinition, given, "print(1)", ["queue", "plural"]);
    await expectAsInIf(inMethod, given, "print(1)", ["cycle"]);
  });

  test("in a definition's function: a local of the other arm, once, where the resolver reports it", async () => {
    const { first, second } = otherArm!;
    for (const place of [inDefinition, inMethod]) expect(await messages(true, place(arms("queue", first, second!)))).toEqual([`a: ${coded("unresolved-variable", { name: "a" })}`]);
  });

  test("in blocks of one line, in story and in script", async () => {
    const strict = (line: string) => messages(true, inScene(line));
    expect(await strict('queue\n  | queue | A {half("x")} | B end\nend')).toEqual([mismatch('"x"')]);
    expect(await strict('queue\n  | match 1 | 1 => A {half("x")} | other => B end\nend')).toEqual([mismatch('"x"')]);
    expect(await strict('& queue | print(half("x")) | half("y") end')).toEqual([mismatch('"x"'), mismatch('"y"')]);
  });

  test("and none for the alternator's own words, an empty arm or a name that is reported already", async () => {
    for (const kind of KINDS) expect([kind, await messages(true, inScene(...arms(kind, [], ["& local a = 1"])))]).toEqual([kind, []]);
    const missing = `nope: ${coded("unresolved-variable", { name: "nope" })}`;
    expect(await messages(true, inScene(...arms("queue", ["& print(nope)", "& nope()"], ["{nope}"])))).toEqual([missing, missing, missing]);
  });
});

test("an edit in an arm gives the messages a new checker gives", { timeout: LIMIT }, async () => {
  const text = STRICT + FILE + inDefinition(arms("queue", ["print(half(1))"], ["print(2)"])).replace(SCENE, "") + inScene(...arms("queue", ["& local a = 1", "{half(a)}"], ["Hi."]), "Bye.");
  const session = livingSession({ [MAIN]: text });
  const steps: [from: string, to: string, expected: string[]][] = [
    ["Bye.", "Goodbye.", []],
    ["& local a = 1", '& local a = "s"', [mismatch("a")]],
    ["Hi.", "Hi {a}.", [mismatch("a"), unknown("a")]],
    ["half(1)", 'half("x")', [mismatch('"x"'), mismatch("a"), unknown("a")]],
    ["store coins = 1", "store coins = 1\nstore more = 2", [mismatch('"x"'), mismatch("a"), unknown("a")]],
    ["print(2)", 'print(half("y"))', [mismatch('"x"'), mismatch('"y"'), mismatch("a"), unknown("a")]],
    ["scene start\n  queue", "scene start\n  if open then\n  end\n  cycle", [mismatch('"x"'), mismatch('"y"'), mismatch("a"), unknown("a")]],
    ['& local a = "s"', "One.", [mismatch('"x"'), mismatch('"y"'), `a: ${coded("unresolved-variable", { name: "a" })}`, `a: ${coded("unresolved-variable", { name: "a" })}`]],
    ['half("x")', "half(3)", [mismatch('"y"'), `a: ${coded("unresolved-variable", { name: "a" })}`, `a: ${coded("unresolved-variable", { name: "a" })}`]],
  ];
  expect((await session.step()).found).toEqual([]);
  for (const [from, to, expected] of steps) {
    session.edit(MAIN, from, to);
    expect([to, (await session.step()).found.sort()]).toEqual([to, [...expected].sort()]);
  }
});
