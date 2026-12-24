import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";

const URI = "file:///project/main.sd";

function compilerFor(source: string, extraFiles: File[] = []) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
      ...extraFiles,
    ],
  });
  return compiler;
}

function diagnosticsFrom(compiler: SparkdownCompiler): string[] {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {}).flatMap((diagnostics) =>
    diagnostics.map((diagnostic: any) =>
      typeof diagnostic.message === "string"
        ? diagnostic.message
        : diagnostic.message?.value,
    ),
  );
}

function diagnosticsFor(source: string, extraFiles: File[] = []): string[] {
  return diagnosticsFrom(compilerFor(source, extraFiles));
}

const missingParent = (diagnostics: string[], kind: string, parent: string) =>
  diagnostics.some(
    (message) =>
      message.startsWith(`\`${parent}\` is not a kind of \`${kind}\``) || message.startsWith(`No ${kind} is named \`${parent}\``),
  );

const notAKind = (diagnostics: string[], kind: string) =>
  diagnostics.some((message) => message.startsWith(`\`${kind}\` is not a builtin kind`));

describe("define parent type validity", () => {
  test("accepts a user-defined parent type declared in the same program", () => {
    const diagnostics = diagnosticsFor(`define character.companion {
  store trust = 0
}

define character.O as companion {
  name = "Orion"
}

scene only
  Hello.
end
`);

    expect(missingParent(diagnostics, "character", "companion")).toBe(false);
  });

  test("accepts a user-defined parent type declared later in the program", () => {
    const diagnostics = diagnosticsFor(`define character.O as companion {
  name = "Orion"
}

define character.companion {
  store trust = 0
}
`);

    expect(missingParent(diagnostics, "character", "companion")).toBe(false);
  });

  test("refuses an unknown kind", () => {
    const diagnostics = diagnosticsFor(`define nosuchtype.O {
  name = "Orion"
}
`);

    expect(notAKind(diagnostics, "nosuchtype")).toBe(true);
  });

  test("does not accept an asset name as an undeclared parent", () => {
    const diagnostics = diagnosticsFor(
      'define typewriter.O as skyline {\n  name = "Orion"\n}\n',
      [{
        uri: "file:///project/skyline.png",
        type: "image",
        name: "skyline",
        ext: "png",
        src: "/skyline.png",
      }],
    );
    expect(missingParent(diagnostics, "typewriter", "skyline")).toBe(true);
  });

  test.each([
    ["color", "red", false],
    ["ease", "linear", false],
    ["character", "loading", true],
  ] as const)(
    "takes the as parent %s.%s only from the instances of its kind",
    (kind, parent, refused) => {
      const diagnostics = diagnosticsFor(`define ${kind}.O as ${parent} {\n  name = "Orion"\n}\n`);
      expect(missingParent(diagnostics, kind, parent)).toBe(refused);
    },
  );

  test.each(["style", "screen", "component", "animation", "theme", "morph", "layout"])(
    "does not accept a structural %s instance as an OOP parent",
    (keyword) => {
      const headers: Record<string, string> = { screen: "screen card", component: "component card", layout: "layout card" };
      const diagnostics = diagnosticsFor(
        `${headers[keyword] ?? `define ${keyword}.card`} {\n}\ndefine character.O as card {\n  name = "Orion"\n}\n`,
      );
      expect(missingParent(diagnostics, "character", "card")).toBe(true);
    },
  );

  test("accepts an actual define even when a structural instance shares its name", () => {
    const diagnostics = diagnosticsFor(
      'define style.card {\n}\ndefine character.card {\n  store trust = 0\n}\ndefine character.O as card {\n  name = "Orion"\n}\n',
    );
    expect(missingParent(diagnostics, "character", "card")).toBe(false);
  });

  test.each([true, false])("only accepts a parent from a participating script (in the project's folder: %s)", (included) => {
    const diagnostics = diagnosticsFor(
      `define character.O as companion {\n  name = "Orion"\n}\n`,
      [{
        uri: included ? "file:///project/parents.sd" : "file:///elsewhere/parents.sd",
        type: "script",
        name: "parents",
        ext: "sd",
        text: "define character.companion {\n  store trust = 0\n}\n",
        version: 1,
        languageId: "sparkdown",
      }],
    );
    expect(missingParent(diagnostics, "character", "companion")).toBe(!included);
  });

  test("refreshes parent validity after a declaration is renamed and restored", () => {
    const compiler = compilerFor(
      'define character.companion {\n  store trust = 0\n}\ndefine character.O as companion {\n  name = "Orion"\n}\n',
    );
    expect(missingParent(diagnosticsFrom(compiler), "character", "companion")).toBe(false);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{
        range: { start: { line: 0, character: 17 }, end: { line: 0, character: 26 } },
        text: "friend",
      }],
    });
    expect(missingParent(diagnosticsFrom(compiler), "character", "companion")).toBe(true);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{
        range: { start: { line: 0, character: 17 }, end: { line: 0, character: 23 } },
        text: "companion",
      }],
    });
    expect(missingParent(diagnosticsFrom(compiler), "character", "companion")).toBe(false);
  });
});
