import { afterEach, describe, expect, it } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import type { TypedCompletion } from "../../src/typecheck/typeQueries";
import { newCompiler, URI } from "../analysis-backend/analysisSession";
import { atCursor, luauCompletions, sparkdownCompletions } from "./luauCompletions";

const LIMIT = 240_000;
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

const newChecks = () => {
  const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000, queryWaitMs: 60_000, completionWaitMs: 60_000 });
  live.push(checks);
  return checks;
};

interface Answer {
  checkedUnits: number;
  entries: Record<string, TypedCompletion>;
}

async function ask(compiler: SparkdownCompiler, checks: ProgramTypeChecks, version: number, line: number, character: number): Promise<Answer> {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const checked = await checks.check(compiler.validation.typeCheckRequest(program)!);
  if (checked.status !== "checked") throw new Error(JSON.stringify(checked));
  const answer = await checks.completionsAt({ program: URI, textDocument: { uri: URI, version }, position: { line, character } });
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return { checkedUnits: checked.stats!.checkedUnits, entries: Object.fromEntries(answer.entries.map((entry) => [entry.name, entry])) };
}

async function afterEditAbove(before: string, after: string, place: string): Promise<Answer> {
  const { text, line, character } = atCursor(place);
  const compiler = newCompiler({ [URI]: before + text });
  const checks = newChecks();
  const above = (written: string) => written.split("\n").length - 1;
  await ask(compiler, checks, 1, above(before) + line, character);
  const range = { start: { line: 0, character: 0 }, end: { line: above(before), character: 0 } };
  compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ range, text: after }] });
  const edited = await ask(compiler, checks, 2, above(after) + line, character);
  const fresh = await ask(newCompiler({ [URI]: after + text }), newChecks(), 1, above(after) + line, character);
  expect(edited.entries).toEqual(fresh.entries);
  return edited;
}

const VALUE = "scene start(p: item)\n  local sword = new¦ item()\nend\n";
const STATEMENT = "scene start\n  local n = 1\n  & ¦\nend\n";
const BRACES = "scene start(p: item)\n    Then {item¦.sword.sharpness}, {p.sharpness}.\nend\n";
const HOLE = "scene start\n  local n = 1\n  Then {¦n}.\nend\n";
const TYPE = "scene start\n  local n: n¦umber = 1\nend\n";
const PLACES: [string, string][] = [["a value", VALUE], ["a statement", STATEMENT], ["a story line's braces", HOLE]];

describe("the list at a place that the edit did not touch (I-4670)", () => {
  it.each([
    ["store silver} = 5\n", "any"],
    ["store silver: number = 5\n", "number"],
    ["store silver = 5\n", "number"],
  ])("has the store added by %j", async (store, type) => {
    expect((await afterEditAbove("", store, VALUE)).entries["silver"]).toMatchObject({ type });
  }, LIMIT);

  it.each(PLACES)("has what a new checker has, in %s, after a store is added, changed or removed", async (_, place) => {
    expect((await afterEditAbove("", "store silver: number = 5\n", place)).entries["silver"]).toMatchObject({ type: "number" });
    expect((await afterEditAbove("store silver: number = 5\n", 'store silver: string = "a"\n', place)).entries["silver"]).toMatchObject({ type: "string" });
    expect((await afterEditAbove("store silver = 5\n", "", place)).entries).not.toHaveProperty("silver");
    expect((await afterEditAbove("store silver = 5\n", "store gold = 5\n", place)).entries).toHaveProperty("gold");
  }, LIMIT);

  it("has what a new checker has at the end of a name in a story line's braces", async () => {
    await afterEditAbove("", "store goldx: number = 5\n", BRACES);
  }, LIMIT);

  it("has the functions of the current text", async () => {
    const shine = (parameter: string) => `function shine(${parameter}): number\n  return 1\nend\n`;
    expect((await afterEditAbove("", shine("a: string"), VALUE)).entries["shine"]).toMatchObject({ type: "(string) -> number" });
    expect((await afterEditAbove(shine("a: string"), shine("a: boolean"), VALUE)).entries["shine"]).toMatchObject({ type: "(boolean) -> number" });
    expect((await afterEditAbove(shine("a: string"), "", VALUE)).entries).not.toHaveProperty("shine");
  }, LIMIT);

  it("has the type aliases of the current text", async () => {
    expect((await afterEditAbove("", "type Coin = { worth: number }\n", TYPE)).entries["Coin"]).toMatchObject({ kind: "type" });
    expect((await afterEditAbove("type Coin = { worth: number }\n", "", TYPE)).entries).not.toHaveProperty("Coin");
    await afterEditAbove("type Coin = { worth: number }\n", "type Coin = string\n", TYPE);
    await afterEditAbove("type Coin = number\n", "type function Same(t) return t end\ntype Coin = Same<number>\n", TYPE);
  }, LIMIT);

  it("keeps the local that hides a store, and the alias that hides an alias", async () => {
    const local = "scene start\n  local silver = true\n  & ¦\nend\n";
    expect((await afterEditAbove("", "store silver = 5\n", local)).entries["silver"]).toMatchObject({ type: "boolean" });
    const alias = "scene start\n  type Coin = boolean\n  local n: C¦oin = true\nend\n";
    expect((await afterEditAbove("", "type Coin = string\n", alias)).entries["Coin"]).toMatchObject({ type: "boolean" });
  }, LIMIT);

  it("checks no scene again for it", async () => {
    const more = ["one", "two", "three"].map((name) => `scene ${name}\n  local n = 1\n  & print(n)\nend\n`).join("");
    const { checkedUnits, entries } = await afterEditAbove("", "store silver = 5\n", STATEMENT + more);
    expect(entries["silver"]).toMatchObject({ type: "number" });
    expect(checkedUnits).toBe(1);
  }, LIMIT);

  it("leaves the answer of the next check as it was", async () => {
    const compiler = newCompiler({ [URI]: atCursor(STATEMENT).text });
    const checks = newChecks();
    await ask(compiler, checks, 1, 2, 4);
    const insert = (version: number, line: number, text: string) =>
      compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges: [{ range: { start: { line, character: 0 }, end: { line, character: 0 } }, text }] });
    insert(2, 0, "store silver = 5\n");
    const first = await ask(compiler, checks, 2, 3, 4);
    expect((await ask(compiler, checks, 2, 3, 4)).entries).toEqual(first.entries);
    insert(3, 3, "  & silver = silver + 1\n");
    expect((await ask(compiler, checks, 3, 4, 4)).entries["silver"]).toMatchObject({ type: "number" });
  }, LIMIT);
});

const NAMES = Array.from({ length: 12 }, (_, index) => `k${String.fromCharCode(97 + index)}`);
const VALUES = ["1 == 1", "{ a = 1 }", "5"];
const COUNTS = [2, 4, 8];

const declared = (count: number) =>
  Array.from({ length: count }, (_, index) => NAMES.map((name) => `local ${name} = ${index === count - 1 ? '"text"' : VALUES[index % VALUES.length]}`)).flat();

const sparkdown = async (lines: string[]) => (await sparkdownCompletions(["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n"))).entries;
const luau = async (lines: string[]) => (await luauCompletions(["local function f()", ...lines.map((line) => line.replace(/^& /, "")), "end", ""].join("\n"))).entries;
const LANGUAGES = [
  ["a scene", sparkdown],
  ["a `.luau` file", luau],
] as const;

const typesOf = (entries: Record<string, TypedCompletion>, names: string[]) => Object.fromEntries(names.map((name) => [name, entries[name]?.type]));
const all = (names: string[], type: string | undefined) => Object.fromEntries(names.map((name) => [name, type]));

describe.each(LANGUAGES)("a name that several locals of one block share, in %s (I-4671)", (_, entriesOf) => {
  it.each(COUNTS)("has the type of the last of %i declarations", async (count) => {
    const text = declared(count);
    expect(typesOf(await entriesOf([...text, "& ¦"]), NAMES)).toEqual(all(NAMES, "string"));
    expect(typesOf(await entriesOf([...text, "& print(¦)"]), NAMES)).toEqual(all(NAMES, "string"));
  }, LIMIT);

  it.each(COUNTS)("has the type of the last before the cursor when %i come before it and more after", async (count) => {
    const later = NAMES.map((name) => `local ${name} = nil`);
    expect(typesOf(await entriesOf([...declared(count), "& print(¦)", ...later]), NAMES)).toEqual(all(NAMES, "string"));
  }, LIMIT);

  it("fits the expected type by the declaration in scope", async () => {
    const entries = await entriesOf([...declared(4), "& string.len(¦)"]);
    expect(Object.fromEntries(NAMES.map((name) => [name, entries[name]?.typeCorrect]))).toEqual(all(NAMES, "correct"));
  }, LIMIT);

  it("leaves out the name being declared, for the declaration before it", async () => {
    const names = NAMES.join(", ");
    const found = await entriesOf([...declared(4), `local ${names}, other = ¦`]);
    expect(typesOf(found, NAMES)).toEqual(all(NAMES, "string"));
    expect(found).not.toHaveProperty("other");
  }, LIMIT);

  it("has the local of the inner block, however many the outer one has", async () => {
    const inner = NAMES.map((name) => `local ${name} = true`);
    expect(typesOf(await entriesOf([...declared(4), "do", ...inner, "& print(¦)", "end"]), NAMES)).toEqual(all(NAMES, "boolean"));
    expect(typesOf(await entriesOf([...declared(4), "do", ...inner, "end", "& print(¦)"]), NAMES)).toEqual(all(NAMES, "string"));
  }, LIMIT);
});
