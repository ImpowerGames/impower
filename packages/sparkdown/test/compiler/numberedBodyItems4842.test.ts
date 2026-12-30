import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { nilReport, refusedPath } from "../missingNames";
import { compileScript, errorsOf, programSession, warningsOf } from "../program/programHarness";

vi.setConfig({ testTimeout: 240_000 });

type Fields = Record<string, unknown>;
type Tables = Record<string, Record<string, Fields | undefined> | undefined>;

const block = (head: string, ...lines: string[]) => `${head} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const SCENE = "scene start\n  A coin.\nend\n";

const KIND = block("define weapon", "[1] = 10", "[2] = 20", "power = 1");
const axe = (...lines: string[]) => KIND + block("define weapon.axe", ...lines);
const changed = (...lines: string[]) => axe("[1] = 11") + block("override weapon.axe", ...lines);
const GEAR = block("define gear", "x = 1") + block("define gear.sword", "x = 2");
const SWORD = { $type: "gear", $name: "sword" };

const written = (fields: Fields | undefined) =>
  fields && Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith("$")));

const heldBy = (program: SparkProgram, type: string, name: string) => {
  const story = buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Tables;
  return { context: written((program.context as Tables)[type]?.[name]), story: written(story[type]?.[name]) };
};

const both = (fields: Fields) => ({ context: fields, story: fields });

const compiled = (text: string) => compileScript(text + SCENE, { seedBuiltinsIntoStory: true }).program;

const messagesOf = (program: SparkProgram) => [...errorsOf(program), ...warningsOf(program)].map(([, message]) => message);

const quietly = (text: string) => {
  const program = compiled(text);
  expect(messagesOf(program)).toEqual([]);
  return program;
};

describe("the numbered items of a definition's own body (I-4842)", () => {
  test("are held by its kind and by the definition, beside the ones that it inherits", () => {
    const program = quietly(axe("[1] = 11"));
    expect(heldBy(program, "weapon", "$default")).toEqual(both({ "1": 10, "2": 20, power: 1 }));
    expect(heldBy(program, "weapon", "axe")).toEqual(both({ "1": 11, "2": 20, power: 1 }));
    expect(program.chunks!.tables!.structDefinitions!["weapon"]!["axe"]).toMatchObject({ "1": 11 });
  });

  test("keep their numbers where the body has no name", () => {
    const program = quietly(block("define weapon", "[1] = 10", "[2] = 20") + block("define weapon.axe", "[1] = 11"));
    expect(heldBy(program, "weapon", "$default")).toEqual(both({ "1": 10, "2": 20 }));
    expect(heldBy(program, "weapon", "axe")).toEqual(both({ "1": 11, "2": 20 }));
  });

  test.each<[string, string, Fields]>([
    ["with a gap", axe("[5] = 50"), { "1": 10, "2": 20, "5": 50 }],
    ["with one number twice", axe("[1] = 11", "[1] = 12"), { "1": 12, "2": 20 }],
    ["with a number in quotes after the number", axe("[1] = 11", '["1"] = 12'), { "1": 12, "2": 20 }],
    ["with the number after a number in quotes", axe('["1"] = 12', "[1] = 11"), { "1": 11, "2": 20 }],
    ["that are nil", axe("[1] = nil"), { "1": 10, "2": 20 }],
    ["that are nil after a value", axe("[1] = 11", "[1] = nil"), { "1": 11, "2": 20 }],
    ["that are nil before a value", axe("[1] = nil", "[1] = 11"), { "1": 11, "2": 20 }],
    ["with 0, a negative number and a fraction", axe("[-0] = 1", "[-1] = 2", "[1.5] = 3"), { "0": 1, "-1": 2, "1": 10, "1.5": 3, "2": 20 }],
    ["as a sum and in parentheses", axe("[0 + 1] = 11", "[(2)] = 22"), { "1": 11, "2": 22 }],
    ["that are tables and lists", axe("[1] = { a = 1, b = { 5, 6 } }", "[2] = { 7, 8 }"), { "1": { a: 1, b: [5, 6] }, "2": [7, 8] }],
    ["that are definitions", GEAR + axe("[1] = gear.sword"), { "1": SWORD, "2": 20 }],
    ["that are a store and a constant", "store n = 5\nconst m = 6\n" + axe("[1] = n", "[2] = m"), { "1": 5, "2": 6 }],
    ["that are functions", axe("[1] = function() return 1 end"), { "1": 10, "2": 20 }],
    ["that are stored", axe("store [1] = 11"), { "1": 11, "2": 20 }],
  ])("are held as the story holds them: %s", (_, text, items) => {
    expect(heldBy(quietly(text), "weapon", "axe")).toEqual(both({ ...items, power: 1 }));
  });

  test("have the later value in a kind, and none after nil", () => {
    const program = quietly(block("define weapon", "[1] = 10", "[1] = 12", "[2] = 20", "[2] = nil"));
    expect(heldBy(program, "weapon", "$default")).toEqual(both({ "1": 12 }));
  });

  test("are laid over a block that their kind gives", () => {
    const over = (value: string) => heldBy(quietly(block("define weapon", "[1] { a = 1, b = 2 }") + block("define weapon.axe", value)), "weapon", "axe");
    expect(over("[1] { a = 3 }")).toEqual(both({ "1": { a: 3, b: 2 } }));
    expect(over("[1] = { a = 3 }")).toEqual(both({ "1": { a: 3, b: 2 } }));
    expect(over("[1] = { 4, 5 }")).toEqual(both({ "1": [4, 5] }));
  });

  test("are inherited from a parent", () => {
    const program = quietly(axe("[1] = 11", "[3] = 33") + block("define weapon.big as axe", "[2] = 22"));
    expect(heldBy(program, "weapon", "big")).toEqual(both({ "1": 11, "2": 22, "3": 33, power: 1 }));
  });

  test("are held in a built-in kind", () => {
    const { context, story } = heldBy(quietly(block("define shadow.probe", "[1] = 10", "[3] { a = 1 }")), "shadow", "probe");
    expect(context).toMatchObject({ "1": 10, "3": { a: 1 } });
    expect(context).toEqual(story);
  });

  test("are left to the story, with no message, where it works out their value when it starts", () => {
    const text = "store n = 5\n" + block("define weapon", "[1] = n + 1", '[2] = "a{n}"', "[3] = 7") + block("define weapon.axe", "[3] = n + 3");
    const program = quietly(text);
    expect(heldBy(program, "weapon", "$default")).toEqual({ context: { "3": 7 }, story: { "1": 6, "2": "a5", "3": 7 } });
    expect(heldBy(program, "weapon", "axe")).toEqual({ context: { "3": 7 }, story: { "1": 6, "2": "a5", "3": 8 } });
    expect(program.runtimeLines!["weapon"]!["axe"]).toEqual({ "1": "[1] = n + 1", "2": '[2] = "a{n}"', "3": "[3] = n + 3" });
    const named = compiled("function eight()\n  return 8\nend\n" + block("define weapon", "size = 7") + block("define weapon.axe", "size = eight()"));
    expect(heldBy(named, "weapon", "axe")).toEqual({ context: { size: 7 }, story: { size: 8 } });
  });
});

describe("an amendment of the numbered items of a definition's own body (I-4842)", () => {
  test.each<[string, string, Fields]>([
    ["an override", changed("[1] = 99", "[4] = 44"), { "1": 99, "2": 20, "4": 44 }],
    ["an override with nil", changed("[1] = nil"), { "1": 10, "2": 20 }],
    ["an override with nil after a value", changed("[1] = 5", "[1] = nil"), { "1": 10, "2": 20 }],
    ["an override with nil before a value", changed("[1] = nil", "[1] = 5"), { "1": 5, "2": 20 }],
    ["an override with nil before a store", "store n = 5\n" + changed("[1] = nil", "[1] = n"), { "1": 5, "2": 20 }],
    ["an override after one with nil", changed("[1] = nil") + block("override weapon.axe", "[1] = 6"), { "1": 6, "2": 20 }],
    ["an override of a block", axe("[1] { a = 1, b = 2 }") + block("override weapon.axe", "[1] { b = 3 }"), { "1": { a: 1, b: 3 }, "2": 20 }],
    ["an override of a block with nil", axe("[1] { a = 1, b = 2 }") + block("override weapon.axe", "[1] { b = nil }"), { "1": { a: 1 }, "2": 20 }],
    ["an override of a block with nil before a table", axe("[1] { a = 0, b = 2 }") + block("override weapon.axe", "[1] = nil", "[1] = { a = 1 }"), { "1": { a: 1, b: 2 }, "2": 20 }],
    ["an override of a list", axe("[1] = { 1, 2, 3 }") + block("override weapon.axe", "[1] = { 9 }"), { "1": [9], "2": 20 }],
    ["an override of the kind", axe("[1] = 11") + block("override weapon", "[1] = 98", "[2] = 99"), { "1": 11, "2": 99 }],
    ["an override of the kind with nil", axe("[1] = 11") + block("override weapon", "[2] = nil"), { "1": 11 }],
    ["a replacement", axe("[1] = 11", "[3] = 33") + block("replace weapon.axe", "[2] = 77"), { "1": 10, "2": 77 }],
  ])("gives what the story holds: %s", (_, text, items) => {
    expect(heldBy(quietly(text), "weapon", "axe")).toEqual(both({ ...items, power: 1 }));
  });

  test("gives what the story holds where a nested block has nil before a value", () => {
    const text = block("define weapon", "items { [3] = 3 }") + block("define weapon.axe", "items { [3] = 4 }") + block("override weapon.axe", "items { [3] = nil, [3] = 5 }");
    const program = compiled(text);
    expect(errorsOf(program)).toEqual([]);
    expect(heldBy(program, "weapon", "axe")).toEqual(both({ items: { "3": 5 } }));
  });
});

describe("the messages about a definition with numbered items in its own body (I-4842)", () => {
  test("name a property that a definition reads from it and that nothing gives", () => {
    const text = axe("[1] = 11") + block("define weapon.bow", "power = weapon.axe.nope");
    expect(messagesOf(compiled(text))).toEqual([refusedPath("weapon.axe.nope")]);
  });

  test("have none for a number in quotes, which is the kind's own item", () => {
    quietly(axe('["1"] = 11'));
  });

  const namedNil = (property: string) => [nilReport("nil-changes-nothing", "weapon `axe`", property, { kind: "weapon" })];
  test.each<[string, string[], string, string[]]>([
    ["a name that only the kind gives", ["[1] = 11"], "power = nil", namedNil("power")],
    ["a name that the definition gives", ["[1] = 11", "power = 2"], "power = nil", []],
    ["a number in quotes that the definition gives", ["[1] = 11"], '["1"] = nil', []],
    ["a number in quotes that the definition gives before a nil", ["[1] = 11", "[1] = nil"], '["1"] = nil', []],
    ["a number in quotes that only the kind gives", ["[1] = 11"], '["2"] = nil', namedNil('["2"]')],
    ["a name, where the numbers do not run from 1", ["[3] = 11"], "power = nil", namedNil("power")],
    ["a name beside a number known at the start", ["[math.pi] = 11"], "power = nil", []],
  ])("say whether nil in an override changes %s", (_, lines, change, messages) => {
    expect(messagesOf(compiled(axe(...lines) + block("override weapon.axe", change)))).toEqual(messages);
  });
});

describe("nil in an override, over a number that has a value and then nil (I-4842)", () => {
  const TWICE = ["[1] = 11", "[1] = nil"];

  test("removes the value that a replacement gives", () => {
    const base = axe("power = 2") + block("replace weapon.axe", ...TWICE);
    expect(heldBy(quietly(base), "weapon", "axe")).toEqual(both({ "1": 11, "2": 20, power: 1 }));
    expect(heldBy(quietly(base + block("override weapon.axe", '["1"] = nil')), "weapon", "axe")).toEqual(both({ "1": 10, "2": 20, power: 1 }));
  });

  test("names the parent whose value stays", () => {
    const text = axe(...TWICE) + block("define weapon.big as axe") + block("override weapon.big", '["1"] = nil');
    expect(messagesOf(compiled(text))).toEqual([nilReport("nil-changes-nothing", "weapon `big`", '["1"]', { source: "weapon `axe`" })]);
  });
});

test("an edit of the numbered items of a definition's own body gives what a fresh compile gives (I-4842)", () => {
  const base = changed("[2] = 21") + SCENE;
  const session = programSession(base);
  let text = base;
  const steps: [before: string, after: string, held: Fields][] = [
    ["[1] = 11", "[3] = 11", { "1": 10, "2": 21, "3": 11, power: 1 }],
    ["[2] = 21", "[2] = nil", { "1": 10, "2": 20, "3": 11, power: 1 }],
    ["[1] = 10", "[4] = 10", { "2": 20, "3": 11, "4": 10, power: 1 }],
    ["[3] = 11", "", { "2": 20, "4": 10, power: 1 }],
  ];
  for (const [before, after, held] of steps) {
    text = text.replace(before, after);
    session.edit(before, after);
    expect(heldBy(session.program, "weapon", "axe")).toEqual(both(held));
    expect(heldBy(compileScript(text).program, "weapon", "axe")).toEqual(both(held));
  }
});
