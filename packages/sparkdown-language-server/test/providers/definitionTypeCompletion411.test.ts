// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { parseSource } from "@impower/sparkdown/test/compiler/grammarSnapshot";
import { compileTyped } from "@impower/sparkdown/test/typecheck/compiledTypes";
import { describe, expect, it, vi } from "vitest";
import { typeNamesInScope } from "../../src/utils/providers/typeNamesInScope";
import { compileProject, complete, labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "inmemory:///main.sd";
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
    ["after a `/* */` comment", "  mood: /* how */ @1"],
    ["after two comments", "  mood: /* how */ --[[how]] /* how */ @1"],
    ["after a comment that holds a quote", '  mood --[["]]: @1'],
    ["after a `typeof`", "  mood: typeof(hp) | @1"],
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
    ["in a method call's arguments", "  stats {\n    obj:make(@1)\n  }"],
    ["in a method call's later argument", "  stats {\n    obj:make(1, @1)\n  }"],
    ["in a method call's table", "  stats {\n    obj:make{ @1 }\n  }"],
    ["in the value after a type left open", "  mood: { hp: number = @1"],
    ["in the value's table after a type left open", "  mood: { hp: number = { @1 }"],
    ["in a `typeof`", "  mood: typeof(@1)"],
    ["in a call in a `typeof`", "  mood: typeof(compute(@1))"],
    ["in a quoted type", '  mood: "ca@1"'],
    ["in a comment", "  -- mood: @1"],
    ["after a cast", "  mood = hp :: @1"],
    ["after two colons", "  mood:: @1"],
    ["in a comment after the colon", "  mood: -- @1"],
    ["in a block comment still open", "  mood: --[[ @1"],
    ["in a `/*` comment still open", "  mood: /* @1"],
    ["in a method", "  function greet(name: @1)\n  end"],
    ["at a method call in a method's body", "  function wave()\n    obj:wa@1\n  end"],
    ["at a method call's colon in a method's body", "  function wave()\n    obj:@1\n  end"],
    ["at a method call in a method on one line", "  function wave() obj:wa@1 end"],
    ["at a method call in a function value", "  wave = function()\n    obj:wa@1\n  end"],
    ["at a method call in a nested block's method", "  stats {\n    function wave()\n      obj:wa@1\n    end\n  }"],
    ["at a method call in a nested block's function value", "  stats {\n    wave = function()\n      obj:wa@1\n    end\n  }"],
  ])("not %s", (_, body) => {
    expect(inHero(body)).not.toContain("Mood");
  });

  it("in a definition inside a function", () => {
    expect(labelsAt(`${ALIASES}function make()\n  define hero {\n    mood: @1\n  }\nend\n`).sort()).toEqual(TYPES);
  });

  it.each([
    ["the function's own, before and after it", "function make()\n  type Rank = number\n  @\n  type Late = string\nend\n", ["Late", "Rank"]],
    ["the function's generic", "function make<Item>(item: Item)\n  @\nend\n", ["Item"]],
    [
      "an outer function's, and no other function's",
      "function other()\n  type Elsewhere = number\nend\nfunction make<Item>()\n  type Rank = number\n  function inner()\n    @\n  end\nend\n",
      ["Item", "Rank"],
    ],
    [
      "an `else` branch's, and not its `if`'s",
      "function make(x)\n  if x then\n    type Then = number\n  else\n    type Else = number\n    @\n  end\n  type Rank = number\nend\n",
      ["Else", "Rank"],
    ],
    ["a loop's, and not one of a block beside it", "function make(x)\n  do\n    type Beside = number\n  end\n  while x do\n    type Loop = number\n    @\n  end\nend\n", ["Loop"]],
    [
      "a scene's, in its local function",
      "scene a\n  & type Rate = number\n  local function pay()\n    type Rank = number\n    @\n  end\nend\n",
      ["Rank", "Rate"],
    ],
    [
      "a branch's, and not its scene's",
      "scene a\n  & type Outer = number\n  branch b\n    & type Inner = number\n    & local function pay()\n      @\n    end\n  end\nend\n",
      ["Inner"],
    ],
    ["none of a function before it", "function make()\n  type Rank = number\nend\n@\n", []],
  ])("with the types in scope: %s", async (_, source, names) => {
    const define = "define foe { rank: @1 }";
    expect(labelsAt(ALIASES + source.replace("@", define)).sort()).toEqual([...TYPES, ...names].sort());
    const reports = async (type: string) => {
      const compiler = new SparkdownCompiler();
      const text = ALIASES + source.replace("@", define.replace("@1", `${type} = nil :: any`));
      compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
      return JSON.stringify((await compileTyped(compiler, MAIN)).program.diagnostics?.[MAIN] ?? []);
    };
    const declared = [...source.matchAll(/type (\w+)|<(\w+)>/g)].map(([, alias, generic]) => alias ?? generic!);
    const known: string[] = [];
    for (const name of declared) if (!(await reports(name)).includes(`Unknown type '${name}'`)) known.push(name);
    expect(known.sort()).toEqual(names);
  });

  it.each(["override hero.ann", "replace hero.ann", "override hero"])("in `%s`", (header) => {
    expect(labelsAt(`${ALIASES}define hero.ann {\n  mood = 1\n}\n${header} {\n  mood: @1\n}\n`).sort()).toEqual(TYPES);
  });

  it("not in a style, where a type does nothing", () => {
    expect(labelsAt(`${ALIASES}define style.box {\n  color: @1\n}\n`)).toEqual([]);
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

describe("a typed property leaves the places around it to the fields and values (I-411)", () => {
  const SPELL = "define character.hero {\n  name = \"Hero\"\n}\n\ndefine spell {\n  power = 1\n  steps = 2\n  look = character.hero\n  aim { spread = 1 }\n}\n\n";
  const FIELDS = ["power", "steps", "look", "aim"];
  const spellProgram = compileProject(SPELL, []);
  const inSpell = (body: string) => complete(`${SPELL}define spell.mine {\n${body}\n}\n`, { program: spellProgram }).labels;

  it.each([
    ["on the line after a property with a type and a value", "  power: number = 3\n  @1"],
    ["after a comma that ends one", "  power: number = 3, @1"],
    ["on the line after a type with no value yet", "  power: number\n  @1"],
    ["for a name begun on the line after a type with no value yet", "  power: number\n  st@1"],
    ["on the line after a type and a comment", "  power: number -- how strong\n  @1"],
    ["on the line after a type and an `=` with no value yet", "  look: any =\n  @1"],
    ["on the line before a typed property", "  @1\n  power: number = 3"],
  ])("fields are offered %s", (_, body) => {
    const labels = inSpell(body);
    expect(labels).toEqual(expect.arrayContaining(FIELDS));
    expect(labels).not.toContain("number");
  });

  it.each([
    ["in a typed property's table", "  aim: { spread: number } = { @1 }"],
    ["in a block, after a typed property", "  aim {\n    width: number = 1\n    @1\n  }"],
  ])("a block's own fields are offered %s", (_, body) => {
    const labels = inSpell(body);
    expect(labels).toContain("spread");
    expect(labels).not.toContain("number");
  });

  it.each(["  look: any = @1", "  look: any = he@1", "  look = @1"])("a value is offered at `%s`", (body) => {
    const labels = inSpell(body);
    expect(labels).toContain("hero");
    expect(labels).not.toContain("number");
  });

  it.each(["  power: @1", "  power: nu@1", "  power: nu@1 = 3", "  aim {\n    spread: @1\n  }"])("types alone are offered at `%s`", (body) => {
    const labels = inSpell(body);
    expect(labels).toContain("number");
    for (const other of [...FIELDS, "spread", "hero"]) expect(labels).not.toContain(other);
  });

  it.each(["  power: number = 3 @1", "  power: number @1"])("nothing is offered at `%s`, where a separator or an `=` is due", (body) => {
    expect(inSpell(body)).toEqual([]);
  });
});
