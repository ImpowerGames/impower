// @vitest-environment node
import { parseSource } from "@impower/sparkdown/test/compiler/grammarSnapshot";
import { describe, expect, it } from "vitest";
import { typeNamesInScope } from "../../src/utils/providers/typeNamesInScope";
import { labelsAt } from "./completionHarness";

const ALIASES = 'type Mood = "calm" | "angry"\nexport type Pair<T> = { T }\n\n';
const BUILTINS = ["any", "boolean", "buffer", "never", "nil", "number", "string", "thread", "unknown", "vector"];
const TYPES = [...BUILTINS, "Mood", "Pair"].sort();

const inHero = (body: string) => labelsAt(`${ALIASES}define hero {\n${body}\n}\n`);
const typesIn = (body: string) => [...inHero(body)].sort();

describe("type names complete after `:` in a definition (I-411)", () => {
  it.each([
    ["right after the colon", "  mood:@1"],
    ["after a space", "  mood: @1"],
    ["with part of a name typed", "  mood: Mo@1"],
    ["before a value already written", '  mood: @1 = "calm"'],
    ["inside an annotation with its value", '  mood: Mo@1 = "calm"'],
    ["above other properties", '  mood: st@1\n  hp: number = 3\n  name = "Hero"'],
    ["after another field on the line", "  hp = 3, mood: @1"],
    ["in a union", "  mood: nil | @1"],
    ["in a table type's value", "  mood: { hp: @1"],
    ["in a list type", "  mood: { @1"],
    ["in a type argument", "  mood: Pair<@1"],
    ["in a function's result", "  mood: (number) -> @1"],
    ["after `declare`", "  declare mood: @1"],
    ["after a keyword modifier", "  store mood: @1"],
    ["after a bracket key", '  ["mood"]: @1'],
    ["after an open mark", "  stats {\n    ...: @1\n  }"],
    ["in a block on one line", "  stats { hp: @1 }"],
    ["in a nested block", "  stats {\n    hp: @1\n  }"],
    ["after an escaped quote", '  mood: "\\"" | @1'],
    ["after a comment", "  mood: --[[how]] @1"],
    ["after a comment that holds a quote", '  mood --[["]]: @1'],
    ["after a type in brackets that holds a quote", `  mood: { "it's" } | @1`],
  ])("%s", (_, body) => {
    expect(typesIn(body)).toEqual(TYPES);
  });

  it.each(["animation.fade", "theme.dark", "character.ann"])("in `define %s`", (header) => {
    expect(labelsAt(`${ALIASES}define ${header} {\n  mood: @1\n}\n`).sort()).toEqual(TYPES);
  });

  it.each([
    ["where a type is finished", "  mood: Mood @1"],
    ["at a table type's next key", "  mood: { hp: number, @1"],
    ["after the `=`", "  mood: Mood = @1"],
    ["in the value's table", "  mood = { hp: @1"],
    ["in the value's table on a later line", "  mood = {\n    hp: @1\n  }"],
    ["in parentheses on a later line", "  hp = (\n    obj:@1\n  )"],
    ["in a call on a later line", "  hp = compute(\n    obj:@1\n  )"],
    ["in an `if` value on a later line", "  hp = if true then\n    obj:@1\n  else 1"],
    ["in an item's call on a later line", "  stats {\n    compute(\n      obj:@1\n    )\n  }"],
    ["in a quoted type", '  mood: "ca@1"'],
    ["in a comment", "  -- mood: @1"],
    ["after a cast", "  mood = hp :: @1"],
    ["after two colons", "  mood:: @1"],
    ["in a comment after the colon", "  mood: -- @1"],
    ["in a block comment still open", "  mood: --[[ @1"],
    ["in a method", "  function greet(name: @1)\n  end"],
  ])("not %s", (_, body) => {
    expect(inHero(body)).not.toContain("Mood");
  });

  it("in a definition inside a function", () => {
    expect(labelsAt(`${ALIASES}function make()\n  define hero {\n    mood: @1\n  }\nend\n`).sort()).toEqual(TYPES);
  });

  it.each(["override hero.ann", "replace hero.ann", "override hero"])("in `%s`", (header) => {
    expect(labelsAt(`${ALIASES}define hero.ann {\n  mood = 1\n}\n${header} {\n  mood: @1\n}\n`).sort()).toEqual(TYPES);
  });

  it("not in a style, where a type does nothing", () => {
    expect(labelsAt(`${ALIASES}define style.big {\n  color: @1\n}\n`)).toEqual([]);
  });

  it("an alias declared in a scene is in scope in that scene alone", () => {
    const source = `${ALIASES}scene a\n  & type Inner = number\n  Hello.\nend\n\nscene b\n  Bye.\nend\n`;
    const tree = parseSource(source);
    const aliasesAt = (text: string) =>
      typeNamesInScope(tree, source.indexOf(text) + 1, (from, to) => source.slice(from, to)).aliases;
    expect(aliasesAt("Hello.")).toEqual(["Inner", "Mood", "Pair"]);
    expect(aliasesAt("Bye.")).toEqual(["Mood", "Pair"]);
    expect(aliasesAt("type Mood")).toEqual(["Mood", "Pair"]);
  });
});
