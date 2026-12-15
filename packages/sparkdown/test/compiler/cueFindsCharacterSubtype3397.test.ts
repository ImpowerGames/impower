import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { characterNames, cueCharacter } from "../../src/compiler/utils/cueCharacter";

const URI = "file:///main.sd";

function compile(text: string, extraFiles: object[] = []) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...extraFiles],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

function messagesOf(program: ReturnType<typeof compile>) {
  return (program.diagnostics?.[URI] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value));
}

const DEFS = `define companion as character with
  trust = 1
end

define hero as companion with
  name = "HERO"
  aliases = { "STRANGER" }
end

define veteran as companion with
  trust = 5
end

define sergeant as veteran with
  name = "SARGE"
end
`;

const scene = (cues: string) => `${DEFS}
scene start
${cues}end
`;

function position(text: string, offset: number) {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
}

function messagesAfterEdit(base: string, find: string, insert: string) {
  const from = base.indexOf(find);
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: base, version: 1, languageId: "sparkdown" }],
  } as any);
  const before = messagesOf(compiler.compile({ textDocument: { uri: URI } }).program);
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [
      { range: { start: position(base, from), end: position(base, from + find.length) }, text: insert },
    ],
  });
  const after = messagesOf(compiler.compile({ textDocument: { uri: URI } }).program);
  return { before, after };
}

const ANCESTRY = (root: string) => `define widget with
  size = 1
end

define companion as ${root} with
  trust = 1
end

define hero as companion with
  name = "HERO"
end

scene start
  HERO:
    Hi.
end
`;

describe("an edit that changes whether a define descends from character (#3397)", () => {
  test("reparenting its parent onto character clears the cue warning on the next compile", () => {
    expect(messagesAfterEdit(ANCESTRY("widget"), "companion as widget", "companion as character")).toEqual({
      before: ["Cannot find character named `HERO`"],
      after: [],
    });
  });

  test("reparenting its parent away from character brings the cue warning back on the next compile", () => {
    expect(messagesAfterEdit(ANCESTRY("character"), "companion as character", "companion as widget")).toEqual({
      before: [],
      after: ["Cannot find character named `HERO`"],
    });
  });

  test("fixing an unsupported construct elsewhere, without touching the defines, lets the next compile find the cue", () => {
    const { before, after } = messagesAfterEdit(
      ANCESTRY("character").replace("    Hi.\n", "    Hi.\n  * Go left\n"),
      "  * Go left\n",
      "",
    );
    expect(before.length).toBeGreaterThan(0);
    expect(after).toEqual([]);
  });

  test("renaming the subtype define's shown name is followed by the cue lookup", () => {
    expect(messagesAfterEdit(ANCESTRY("character"), `name = "HERO"`, `name = "HERA"`)).toEqual({
      before: [],
      after: ["Cannot find character named `HERO`"],
    });
  });
});

describe("a define whose parent type descends from character (#3397)", () => {
  test("a cue finds it by name, by alias and by key, with no warning", () => {
    const program = compile(scene(`  HERO:\n    Hi.\n  STRANGER:\n    Who?\n  hero:\n    Me.\n  SARGE:\n    Fall in.\n`));
    expect(messagesOf(program)).toEqual([]);
  });

  test("the compiled context registers it under every ancestor and carries the fields it inherits", () => {
    const context = compile(scene(`  HERO:\n    Hi.\n`)).context as any;
    expect(context.character.hero).toMatchObject({ $type: "companion", $name: "hero", name: "HERO", trust: 1 });
    expect(context.companion.hero).toMatchObject({ name: "HERO", trust: 1 });
    expect(context.character.sergeant).toMatchObject({ $type: "veteran", name: "SARGE", trust: 5 });
    expect(context.companion.sergeant).toMatchObject({ name: "SARGE", trust: 5 });
    expect(context.veteran.sergeant).toMatchObject({ name: "SARGE", trust: 5 });
  });

  test("the runtime cue lookup resolves the cue to the subtype define", () => {
    const context = compile(scene(`  HERO:\n    Hi.\n`)).context as any;
    const names = characterNames(context);
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "HERO" }] })).toBe("hero");
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "STRANGER" }] })).toBe("hero");
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "SARGE" }] })).toBe("sergeant");
  });

  test("two defines that name each other as parent compile, stay out of character, and leave a valid subtype found", () => {
    const program = compile(`define companion as character with
  trust = 1
end

define cycle_a as cycle_b with
  name = "CYCLE"
end

define cycle_b as cycle_a with
  trust = 2
end

define ok as companion with
  name = "OK"
end

scene start
  cycle_a:
    Round and round.
  OK:
    Fine.
end
`);
    expect(messagesOf(program)).toEqual(["Cannot find character named `cycle_a`"]);
    const context = program.context as any;
    expect(Object.hasOwn(context.character, "cycle_a")).toBe(false);
    expect(Object.hasOwn(context.character, "cycle_b")).toBe(false);
    expect(context.cycle_a.cycle_b).toMatchObject({ trust: 2 });
    expect(context.cycle_b.cycle_a).toMatchObject({ name: "CYCLE" });
    expect(context.character.ok).toMatchObject({ name: "OK", trust: 1 });
  });

  test("the parent is the declared one even when an asset, a structural declaration or a builtin shares its name", () => {
    const program = compile(
      `define companion as character with
  trust = 1
end

define hero as companion with
  name = "HERO"
end

style card {
}

define card as character with
  trust = 2
end

define orion as card with
  name = "ORION"
end

define rose as character with
  trust = 3
end

define thorn as rose with
  name = "THORN"
end

define stray as portrait with
  name = "STRAY"
end

scene start
  HERO:
    Hi.
  ORION:
    Hey.
  THORN:
    Ouch.
end
`,
      ["companion", "portrait"].map((name) => ({
        uri: `file:///${name}.png`,
        type: "image",
        name,
        ext: "png",
        src: `https://example.com/${name}.png`,
      })),
    );
    expect(messagesOf(program)).toEqual(["Cannot find type named `portrait`"]);
    const context = program.context as any;
    expect(context.character.hero).toMatchObject({ name: "HERO", trust: 1 });
    expect(context.companion.hero).toMatchObject({ name: "HERO", trust: 1 });
    expect(context.character.orion).toMatchObject({ name: "ORION", trust: 2 });
    expect(context.character.thorn).toMatchObject({ name: "THORN", trust: 3 });
    const elsewhere: [string, string][] = [
      ["image", "hero"],
      ["style", "orion"],
      ["color", "thorn"],
      ["image", "stray"],
    ];
    for (const [table, name] of elsewhere) {
      expect(Object.hasOwn(context[table], name)).toBe(false);
    }
  });

  test("a subtype define in an intermediate table carries the root type's defaults", () => {
    const context = compile(`define character with
  voice = "warm"
end

define companion as character with
  trust = 1
end

define hero as companion with
  name = "HERO"
end
`).context as any;
    expect(context.companion.hero).toMatchObject({ name: "HERO", trust: 1, voice: "warm" });
    expect(context.character.hero).toMatchObject({ name: "HERO", trust: 1, voice: "warm" });
  });

  test("a direct character keeps its place when a subtype define shares its name", () => {
    const program = compile(`define companion as character with
  trust = 1
end

define hero as character with
  name = "DIRECT"
end

define hero as companion with
  name = "SUB"
end

scene start
  DIRECT:
    Me.
end
`);
    const context = program.context as any;
    expect(context.character.hero).toMatchObject({ $type: "character", name: "DIRECT" });
    expect(context.companion.hero).toMatchObject({ $type: "companion", name: "SUB", trust: 1 });
    expect(messagesOf(program)).toEqual([]);
  });

  test("a define whose type does not descend from character is still not a character", () => {
    const program = compile(`define widget with
  size = 1
end

define dial as widget with
  name = "DIAL"
end

scene start
  DIAL:
    Click.
end
`);
    expect(messagesOf(program)).toEqual(["Cannot find character named `DIAL`"]);
  });
});
