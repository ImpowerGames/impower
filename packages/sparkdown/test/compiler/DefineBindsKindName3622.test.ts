import { describe, expect, test } from "vitest";
import { declarationKind } from "../../src/compiler/utils/synthDeclarationAt";
import { testCompiler } from "../engineUnderTest";

type Diagnostic = { message: string; severity: number; line: number };

function compile(source: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  const diagnostics: Diagnostic[] = [];
  for (const ds of Object.values(result.program.diagnostics ?? {})) {
    for (const d of ds as any[]) {
      const message = typeof d.message === "string" ? d.message : String(d.message?.value);
      diagnostics.push({ message, severity: d.severity, line: d.range?.start?.line ?? -1 });
    }
  }
  return { program: result.program, diagnostics };
}

const run = (body: string) => `
scene start
  & run()
  done
end

function run()
${body}
end
`;

const COMPANION = `external host_record(v)

define character.companion {
  store trust = 0
}

define character.O as companion {
  name = "Orion"
}
`;

describe("a define is filed only under the kind its header names (#3622)", () => {
  test("a define whose kind is an instance is refused", () => {
    const { diagnostics } = compile(`define character.companion { }\n\ndefine companion.O { }\n${run("")}`);
    expect(diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([
      [2, 1, "`companion` is not a builtin kind or a type declared with `define companion { … }`."],
    ]);
  });

  test("a define whose kind is a declared type compiles", () => {
    const { diagnostics } = compile(`define animal { }\n\ndefine animal.mammal { }\n\ndefine animal.dog as mammal { }\n${run("")}`);
    expect(diagnostics).toEqual([]);
  });

  test("a define whose as parent is an instance of its kind compiles", () => {
    const { diagnostics } = compile(`define character.companion { }\n\ndefine character.O as companion { }\n${run("")}`);
    expect(diagnostics).toEqual([]);
  });

  test("an as parent that is not an instance of the kind is refused", () => {
    const { diagnostics } = compile(`define animal { }\n\ndefine character.companion { }\n\ndefine animal.dog as companion { }\n${run("")}`);
    expect(diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([
      [
        4,
        1,
        "`companion` is not a kind of `animal`. A define's `as` parent is of the kind before its name: `define animal.NAME as PARENT { … }`.",
      ],
    ]);
  });

  test("the define is reached only through its kind", () => {
    const { diagnostics } = compile(`${COMPANION}${run(`
host_record(character.O.name)
host_record(companion.O.name)
host_record(character.companion.O)
`)}`);
    expect(diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([
      [18, 2, "Cannot find item or path named `companion.O.name`"],
    ]);
  });

  test("the kind itself as the as parent is refused as a define the kind does not hold", () => {
    const { diagnostics } = compile(`define character.Q as character { }\n${run("")}`);
    expect(diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([
      [
        0,
        1,
        "No character is named `character`. The `as` parent of `define character.NAME as PARENT { … }` is declared as `define character.PARENT { … }`.",
      ],
    ]);
  });

  test("a KIND.NAME as parent gets only the header's own error", () => {
    const { diagnostics } = compile(`define character.companion { }\n\ndefine character.Q as character.companion { }\n${run("")}`);
    expect(diagnostics.map((d) => [d.line, d.severity])).toEqual([[2, 1]]);
    expect(diagnostics[0]!.message).toMatch(/^This define header cannot be read past `define character\.Q as character`\./);
  });

  test("new with a bare instance name finds no such name", () => {
    const { diagnostics } = compile(`${COMPANION}${run(`
host_record(new companion())
`)}`);
    expect(diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([
      [17, 2, "Cannot find variable named `companion`"],
    ]);
  });

  test("a second define of one KIND.NAME is a duplicate named as KIND.NAME", () => {
    const { diagnostics } = compile(`define character.hero { }\n\ndefine character.hero { }\n${run("")}`);
    const duplicates = diagnostics.map((d) => [d.line, d.severity, d.message.split(" already exists")[0]]);
    expect(duplicates).toContainEqual([2, 1, "Duplicate identifier `character.hero`. A define named `character.hero`"]);
    expect(duplicates.every(([line, , message]) => line === 2 && !String(message).includes("$"))).toBe(true);
  });

  test("new KIND.NAME() makes the kind a type name and leaves the define's name free", () => {
    const shadow = (source: string) =>
      compile(source).diagnostics.filter((d) => d.message.includes("bare name now refers to this variable"));
    const make = `define character.left { }\n\nfunction f()\n  return new character.left()\nend\n`;
    expect(shadow(`${make}store left = 1\n${run("")}`)).toEqual([]);
    expect(shadow(`define pet { }\n\ndefine pet.cat { }\n\nfunction f()\n  return new pet.cat()\nend\nstore pet = 1\n${run("")}`)).toHaveLength(1);
  });

  test("a synth whose as parent names only another kind's define is a synth with a missing parent", () => {
    const bell = {
      uri: "inmemory:///main.sd",
      version: 1,
      name: "bell",
      kind: "synth",
      parent: "river",
      range: { start: { line: 2, character: 0 }, end: { line: 3, character: 1 } },
    };
    const inCharacter = compile(`define character.river { }\n\ndefine synth.bell as river {\n}\n${run("")}`).program;
    expect(declarationKind(bell, inCharacter)).toBe("missing");
    const inSynth = compile(`define synth.river { }\n\ndefine synth.bell as river {\n}\n${run("")}`).program;
    expect(declarationKind(bell, inSynth)).toBe("synth");
  });

  test("new takes KIND.NAME for a kinded define", () => {
    const { diagnostics } = compile(`${COMPANION}${run(`
local pal = new character.companion()
host_record(pal.trust)
`)}`);
    expect(diagnostics).toEqual([]);
  });

  test("the context files the define under its kind with its as parent's fields", () => {
    const { program } = compile(`define animal {\n  legs = 4\n}\n\ndefine animal.mammal {\n  fur = true\n}\n\ndefine animal.dog as mammal {\n  bark = 1\n}\n${run("")}`);
    expect(program.context?.["animal"]?.["dog"]).toMatchObject({
      $type: "animal",
      $name: "dog",
      $extends: "mammal",
      legs: 4,
      fur: true,
      bark: 1,
    });
    expect(program.context?.["mammal"]).toBeUndefined();
  });

  test("a parent's own field wins over the kind's default", () => {
    const { program } = compile(`define animal {\n  legs = 4\n}\n\ndefine animal.bird {\n  legs = 2\n}\n\ndefine animal.robin as bird { }\n${run("")}`);
    expect(program.context?.["animal"]?.["robin"]?.["legs"]).toBe(2);
  });
});
