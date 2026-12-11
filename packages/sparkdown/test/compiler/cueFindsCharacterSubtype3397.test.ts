import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { characterNames, cueCharacter } from "../../src/compiler/utils/cueCharacter";

const URI = "file:///main.sd";

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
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
    expect(cueCharacter(context, names, "HERO")).toBe("hero");
    expect(cueCharacter(context, names, "STRANGER")).toBe("hero");
    expect(cueCharacter(context, names, "SARGE")).toBe("sergeant");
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
