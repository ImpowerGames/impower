import { compileTyped } from "@impower/sparkdown/test/typecheck/compiledTypes";
import { compilerOf } from "@impower/sparkdown/test/typecheck/undeclaredPropertyReports";
import { describe, expect, test } from "vitest";
import { CompletionItemKind } from "vscode-languageserver";
import { LUAU_FILE, SCRIPT, typedDocument } from "./typedCompletionHarness";

const DEFINITIONS = `type Mode = "slow" | "fast"

define item {
  sharpness = 3
  owner: character = character.BOB
}

define item.sword {
  sharpness = 8
}

define character.BOB {
  name = "Bob"
}

scene hero
  Hi.
end

type Box<T> = { held: T }
`;

const inMain = (line: string) => `${DEFINITIONS}\nfunction main()\n  ${line}\nend\n`;

const POSITIONS: [string, string][] = [
  ["a local in a function", inMain("local x: @1")],
  ["a local with its first letters", inMain("local x: it@1")],
  ["a local whose value is written", inMain("local x: @1 = item.sword")],
  ["a local whose first letters and value are written", inMain("local x: it@1 = item.sword")],
  ["a local in a scene", `${DEFINITIONS}\nscene two\n  & local x: @1\n  Hi.\nend\n`],
  ["a local in a choice", `${DEFINITIONS}\nscene two\n  choose\n    * Go.\n      & local x: @1\n      Hi.\n  end\nend\n`],
  ["a store", `${DEFINITIONS}\nstore y: @1\n`],
  ["a store whose value is written", `${DEFINITIONS}\nstore y: it@1 = item.sword\n`],
  ["a parameter", `${DEFINITIONS}\nfunction f(x: @1)\nend\n`],
  ["a parameter whose list is open", `${DEFINITIONS}\nfunction f(x: @1\n`],
  ["a second parameter", `${DEFINITIONS}\nfunction f(a: number, x: it@1)\nend\n`],
  ["the rest parameter", `${DEFINITIONS}\nfunction f(...: @1)\nend\n`],
  ["a parameter of a function value", inMain("local f = function(x: @1) end")],
  ["a return type", `${DEFINITIONS}\nfunction f(): @1\nend\n`],
  ["a cast", inMain("local z = q :: @1")],
  ["an alias", `${DEFINITIONS}\ntype T = @1\n`],
  ["an alias with its first letters", `${DEFINITIONS}\ntype T = it@1\n`],
  ["a definition's property", `${DEFINITIONS}\ndefine item.axe {\n  leader: @1\n}\n`],
  ["a definition's property whose value is written", `${DEFINITIONS}\ndefine item.axe {\n  leader: it@1 = item.sword\n}\n`],
  ["a union in a definition's property", `${DEFINITIONS}\ndefine item.axe {\n  leader: character | @1\n}\n`],
  ["an open mark", `${DEFINITIONS}\ndefine item.axe {\n  ...: @1\n}\n`],
  ["a union", inMain("local x: character | @1")],
  ["an intersection", inMain("local x: character & @1")],
  ["an optional", inMain("local x: it@1?")],
  ["a field of a table type", inMain("local x: { a: @1 }")],
  ["the items of a table type", inMain("local x: { it@1 }")],
  ["the values of a table type", inMain("local x: { [string]: @1 }")],
  ["a parameter of a function type", inMain("local x: (it@1) -> ()")],
  ["a named parameter of a function type", inMain("local x: (a: @1) -> ()")],
  ["the result of a function type", inMain("local x: (number) -> @1")],
  ["a generic argument", inMain("local x: Box<@1>")],
];

const labelsIn = async (text: string) => (await (await typedDocument(text)).at("1")).labels;

describe("completion where a type is written offers the kinds (I-4521)", () => {
  test.each(POSITIONS)("%s", async (_, text) => {
    const labels = await labelsIn(text);
    expect(labels).toEqual(expect.arrayContaining(["item", "character", "Mode", "number"]));
    expect(labels).not.toContain("hero");
    expect(labels).not.toContain("layout");
    expect(new Set(labels).size).toBe(labels.length);
  });

  test("a `.luau` file that a script runs", async () => {
    const { at } = await typedDocument("local x: @1\n", LUAU_FILE, { [SCRIPT]: `run "main"\n\n${DEFINITIONS}` });
    expect((await at("1")).labels).toEqual(expect.arrayContaining(["item", "character", "number"]));
  });

  test("a `.luau` file on its own has the built-in kinds", async () => {
    const { labels } = await (await typedDocument("local x: @1\n", LUAU_FILE)).at("1");
    expect(labels).toEqual(expect.arrayContaining(["character", "number"]));
    expect(labels).not.toContain("item");
  });

  test("in `strict`", async () => {
    expect(await labelsIn(`---\ntypecheck: strict\n---\n${inMain("local x: @1")}`)).toEqual(expect.arrayContaining(["item", "character"]));
  });

  test("a kind is shown as a type, in the order of the names, and takes the place of the letters", async () => {
    const list = await (await typedDocument(inMain("local x: it@1 = item.sword"))).at("1");
    expect(list.item("item")).toMatchObject({ kind: CompletionItemKind.TypeParameter, labelDetails: { description: "type" } });
    expect(list.accept("item")).toBe("local x: item¦ = item.sword");
    expect(list.labels).toEqual([...list.labels].sort());
  });
});

describe("a name that is no kind there is not offered (I-4521)", () => {
  test.each([
    ["a function", "function item()\nend\n"],
    ["a scene", "scene item\n  Hi.\nend\n"],
    ["an assigned global", "function set()\n  item = 5\nend\n"],
  ])("a kind whose name %s has", async (_, shadow) => {
    expect(await labelsIn(`${inMain("local x: @1")}\n${shadow}`)).not.toContain("item");
    expect(await labelsIn(`${DEFINITIONS}\n${shadow}\ndefine item.axe {\n  leader: @1\n}\n`)).not.toContain("item");
  });

  test.each([
    ["an alias", `type item = number\n${inMain("local x: @1")}`],
    ["a type parameter", `${DEFINITIONS}\nfunction f<item>(x: @1)\nend\n`],
    ["an alias, in a definition's property", `type item = number\n${DEFINITIONS}\ndefine item.axe {\n  leader: @1\n}\n`],
  ])("a kind whose name %s has is listed once", async (_, text) => {
    expect((await labelsIn(text)).filter((label) => label === "item")).toEqual(["item"]);
  });

  test.each([
    ["a value", inMain("local x = @1")],
    ["a statement", inMain("@1")],
    ["the name of an alias", `${DEFINITIONS}\ntype @1\n`],
    ["the name of a type parameter", `${DEFINITIONS}\nfunction f<@1>()\nend\n`],
    ["a type of a file", inMain("local x: tools.@1")],
    ["a type function", `${DEFINITIONS}\ntype function F(t: @1)\n  return t\nend\n`],
  ])("in the place of %s", async (_, text) => {
    expect(await labelsIn(text)).not.toContain("character");
  });
});

test("the checker takes every offered name as a type, in both modes (I-4521)", async () => {
  const { program } = await compileTyped(compilerOf({ [SCRIPT]: DEFINITIONS }), SCRIPT);
  const kinds = program.typeNames!;
  expect(kinds).toEqual(expect.arrayContaining(["item", "character"]));
  const uses = [
    "scene start\n  Hi.\nend",
    `type Kinds = { ${kinds.map((kind) => `${kind}_field: ${kind}`).join(", ")} }`,
    ...kinds.flatMap((kind) => [`store ${kind}_store: ${kind}? = nil`, `function take_${kind}(value: ${kind}): ${kind}`, `  local held: ${kind} = value`, "  return held", "end"]),
    `define holder {\n${kinds.map((kind) => `  ${kind}_property: ${kind}? = nil`).join("\n")}\n}`,
  ].join("\n");
  for (const front of ["", "---\ntypecheck: strict\n---\n"]) {
    const { program: checked } = await compileTyped(compilerOf({ [SCRIPT]: `${front}${DEFINITIONS}${uses}\n` }), SCRIPT);
    expect((checked.diagnostics?.[SCRIPT] ?? []).filter(({ code }) => !/Unused$/.test(String(code))).map(({ code, message }) => [code, message])).toEqual([]);
  }
});
