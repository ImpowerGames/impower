import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { characterNames, cueCharacter } from "../../src/compiler/syntax/dialogue";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

function compile(text: string, extraFiles: object[] = []) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...extraFiles],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

function messagesOf(program: ReturnType<typeof compile>) {
  return (program.diagnostics?.[URI] ?? []).map((d) => (reportText(d)));
}

const DEFS = `define character.companion {
  declare trust = 1
}

define character.hero as companion {
  name = "HERO"
  aliases = { "STRANGER" }
}

define character.veteran as companion {
  trust = 5
}

define character.sergeant as veteran {
  name = "SARGE"
}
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

const ANCESTRY = (root: string) => `define widget {
  size = 1
  name = ""
}

define ${root}.companion {
  declare trust = 1
}

define ${root}.hero as companion {
  name = "HERO"
}

scene start
  HERO:
    Hi.
end
`;

describe("an edit that changes whether a define descends from character (#3397)", () => {
  test("reparenting its parent onto character clears the cue warning on the next compile", () => {
    expect(messagesAfterEdit(ANCESTRY("widget"), "widget.companion {\n  declare trust = 1\n}\n\ndefine widget.hero", "character.companion {\n  declare trust = 1\n}\n\ndefine character.hero")).toEqual({
      before: [coded("unresolved-name", { type: "character", name: "HERO" })],
      after: [],
    });
  });

  test("reparenting its parent away from character brings the cue warning back on the next compile", () => {
    expect(messagesAfterEdit(ANCESTRY("character"), "character.companion {\n  declare trust = 1\n}\n\ndefine character.hero", "widget.companion {\n  declare trust = 1\n}\n\ndefine widget.hero")).toEqual({
      before: [],
      after: [coded("unresolved-name", { type: "character", name: "HERO" })],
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
      after: [coded("unresolved-name", { type: "character", name: "HERO" })],
    });
  });
});

describe("a define whose parent type descends from character (#3397)", () => {
  test("a cue finds it by name, by alias and by key, with no warning", () => {
    const program = compile(scene(`  HERO:\n    Hi.\n  STRANGER:\n    Who?\n  hero:\n    Me.\n  SARGE:\n    Fall in.\n`));
    expect(messagesOf(program)).toEqual([]);
  });

  test("the compiled context files it under its kind and carries the fields it inherits", () => {
    const context = compile(scene(`  HERO:\n    Hi.\n`)).context as any;
    expect(context.character.hero).toMatchObject({ $type: "character", $extends: "companion", $name: "hero", name: "HERO", trust: 1 });
    expect(context.character.sergeant).toMatchObject({ $type: "character", $extends: "veteran", name: "SARGE", trust: 5 });
    expect(context.companion).toBeUndefined();
    expect(context.veteran).toBeUndefined();
  });

  test("the runtime cue lookup resolves the cue to the subtype define", () => {
    const context = compile(scene(`  HERO:\n    Hi.\n`)).context as any;
    const names = characterNames(context);
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "HERO" }] })).toBe("hero");
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "STRANGER" }] })).toBe("hero");
    expect(cueCharacter(context, names, { name: [{ kind: "text", text: "SARGE" }] })).toBe("sergeant");
  });

  test("two defines that name each other as parent compile, stay out of character, and leave a valid subtype found", () => {
    const program = compile(`define character.companion {
  declare trust = 1
}

define cycle {
}

define cycle.cycle_a as cycle_b {
  declare name = "CYCLE"
}

define cycle.cycle_b as cycle_a {
  declare trust = 2
}

define character.ok as companion {
  name = "OK"
}

scene start
  cycle_a:
    Round and round.
  OK:
    Fine.
end
`);
    expect(messagesOf(program)).toEqual([coded("unresolved-name", { type: "character", name: "cycle_a" })]);
    const context = program.context as any;
    expect(Object.hasOwn(context.character, "cycle_a")).toBe(false);
    expect(Object.hasOwn(context.character, "cycle_b")).toBe(false);
    expect(context.cycle.cycle_b).toMatchObject({ trust: 2 });
    expect(context.cycle.cycle_a).toMatchObject({ name: "CYCLE" });
    expect(context.character.ok).toMatchObject({ name: "OK", trust: 1 });
  });

  test("the parent is the declared one even when an asset, a structural declaration or a builtin shares its name", () => {
    const program = compile(
      `define character.companion {
  declare trust = 1
}

define character.hero as companion {
  name = "HERO"
}

override style.card {
}

define character.card {
  declare trust = 2
}

define character.orion as card {
  name = "ORION"
}

define character.rose {
  declare trust = 3
}

define character.thorn as rose {
  name = "THORN"
}

define typewriter.stray as skyline {
  declare name = "STRAY"
}

scene start
  HERO:
    Hi.
  ORION:
    Hey.
  THORN:
    Ouch.
end
`,
      ["companion", "skyline"].map((name) => ({
        uri: `file:///${name}.png`,
        type: "image",
        name,
        ext: "png",
        src: `https://example.com/${name}.png`,
      })),
    );
    expect(messagesOf(program)).toEqual([
      coded("define-parent-of-other-kind", { parent: "skyline", kind: "typewriter" }),
    ]);
    const context = program.context as any;
    expect(context.character.hero).toMatchObject({ name: "HERO", trust: 1 });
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
    const context = compile(`override character {
  declare voice = "warm"
}

define character.companion {
  declare trust = 1
}

define character.hero as companion {
  name = "HERO"
}
`).context as any;
    expect(context.character.hero).toMatchObject({ name: "HERO", trust: 1, voice: "warm" });
  });

  test("a second define of the same KIND.NAME is a duplicate", () => {
    const program = compile(`define character.companion {
  declare trust = 1
}

define character.hero {
  name = "DIRECT"
}

define character.hero as companion {
  name = "SUB"
}

scene start
  DIRECT:
    Me.
end
`);
    expect(messagesOf(program)).toContain(
      coded("redefinition-with-parent", { definition: "character `hero`", line: 5, form: "override character.hero { … }", parent: "companion" }),
    );
  });

  test("a define whose type does not descend from character is still not a character", () => {
    const program = compile(`define widget {
  size = 1
}

define widget.dial {
  declare name = "DIAL"
}

scene start
  DIAL:
    Click.
end
`);
    expect(messagesOf(program)).toEqual([coded("unresolved-name", { type: "character", name: "DIAL" })]);
  });
});
