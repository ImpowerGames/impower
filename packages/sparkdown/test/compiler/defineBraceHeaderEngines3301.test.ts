import vm from "node:vm";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { parseSource } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const BOB = 'define character.bob {\n  name = "Bob"\n}\n';

describe("both engines read a define's header and body the same way", () => {
  test.each([
    'define character.alice --[[ starts with a hat ]] {\n  name = "Alice"\n}\n' + BOB,
    'define character.alice -- compatible with v2\n{\n  name = "Alice"\n}\n' + BOB,
    'define character.hero as "play with fire" {\n  name = "Hero"\n}\n' + BOB,
    'define character.hero as [[play with fire]] {\n  name = "Hero"\n}\n' + BOB,
    'define hero as "--" with\n  name = "Hero"\nend\n' + BOB,
    "define Lamp with --[[c]] data = { 1, 2 }\n  lit = false\nend\n" + BOB,
    'define hero as true with a = { 1 }\n  name = "Hero"\nend\n' + BOB,
    "define as tone with a = { 1 }\n  pitch = 1\nend\n" + BOB,
    'define as companion\n  name = "Hero"\n' + BOB,
    'define as\n{\n  name = "Hero"\n}\n' + BOB,
    "define 123\n{\n  x = 1\n}\n" + BOB,
    'define as --[[c]] {\n  name = "Hero"\n}\n' + BOB,
    'define as companion --[[c]] extra\n  name = "Hero"\n' + BOB,
    'define "hello\\\n  world"\n' + BOB,
    "define `hello {1\n}\n" + BOB,
    "define with! {\n  envelope {\n    attack = 0.1\n  }\n}\n" + BOB,
    'define character.hero as true -- note\n  name = "Hero"\n' + BOB,
    "define X as with f() return 1 end end\n",
    "define X typewriter with f() return 1 end end\n",
    "define Meter with,      read()\n  return 1\nend\n",
    "define Lamp { toggle()\nself.lit = not self.lit\nend }\n" + BOB,
    "define Lamp { toggle()\n  self.lit = not self.lit\n  end }\n" + BOB,
    "define Lamp with\n  --[[ { ]]print(1)\n  lit = false\nend\n" + BOB,
    "define Lamp {\n  --[[ { ]]print(1)\n  lit = false\n}\n" + BOB,
    "scene start\n  if true then define a{ a end\n  Hi.\nend\n",
    "scene start\n  if true then define {{ end\n  Hi.\nend\n",
    "scene start\n  if true then\n    define as companion\n  end\n  Hi.\nend\n",
    "scene start\n  if true then\n    define as --[[c]] {\n      x = 1\n    }\n  end\n  Hi.\nend\n",
  ])("%j", async (source) => {
    const { divergences } = await compareEnginesFull(source);
    expect(divergences, formatDivergences(source, divergences)).toEqual([]);
  });
});

describe("a brace header with text it cannot read still opens its body at the `{`", () => {
  test.each([
    "define with! {\n  envelope {\n    attack = 0.1\n  }\n}\n",
    "define with --[[c]] ! {\n  envelope {\n    attack = 0.1\n  }\n}\n",
    "define character.hero as true --[[c]] {\n  envelope {\n    attack = 0.1\n  }\n}\n",
    "define as --[[c]] {\n  x = 1\n}\n",
  ])("%j", (source) => {
    const names: string[] = [];
    parseSource(source).iterate({ enter: (node) => void names.push(node.name) });
    expect(names).toContain("LuauDefineBody");
    expect(names).not.toContain("LuauTable");
  });
});

describe("a define header's strings are read without backtracking", () => {
  test.each([
    `define ${'"a" '.repeat(12)}with`,
    `define character.hero as ${'"a" '.repeat(12)}"unclosed with`,
    `define ${'"'.repeat(30)} with`,
    `define character.hero ${"as b ".repeat(22)}{`,
    `define character.hero ${"as   ".repeat(22)}{`,
    `define character.hero ${"as b ".repeat(22)}"x`,
  ])("%j", (line) => {
    const matched = vm.runInNewContext(
      'new RegExp(begin, "muy").exec(line)?.[0]',
      { begin: grammar.repository.LuauDefine.begin, line },
      { timeout: 1000 },
    );
    expect(typeof matched).toBe("string");
  });

  test("a closed string before an unclosed block comment leaves the comment its later lines", () => {
    const source = 'define character.hero as "foo" --[[unclosed\ndefine character.bob {\n  name = "Bob"\n}\n]]\n';
    const defines: number[] = [];
    parseSource(source).iterate({ enter: (node) => void (node.name === "LuauDefine" && defines.push(node.from)) });
    expect(defines).toEqual([0]);
  });
});

describe("a closer in a brace header's unread text is read whole", () => {
  test.each(["as end", "end", "as else", "as elseif", "as until"])("`define character.hero %s {`", async (text) => {
    const source = `define character.hero ${text} {\n  name = "Hero"\n}\n`;
    const skipped: string[] = [];
    parseSource(source).iterate({ enter: (node) => void (node.type.isError && skipped.push(source.slice(node.from, node.to))) });
    expect(skipped).toEqual([]);
    const { divergences } = await compareEnginesFull(source);
    expect(divergences, formatDivergences(source, divergences)).toEqual([]);
  });
});
