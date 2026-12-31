import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

const reportsOf = (text: string, severity: number): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}scene start\n  Hi.\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === severity)
    .map((d) => (reportText(d)));
};

const errorsOf = (text: string): string[] => reportsOf(text, 1);

const redefinedShow = coded("redefined-builtin-with-parent", {
  definition: "animation `show`",
  form: "override animation.show { … }",
  parent: "show",
});

const undeclared = (kind: string, parent: string) =>
  coded("unknown-define-parent", { kind, parent });

const ownParent = (kind: string, name: string) =>
  coded("self-parented-define", { kind, parent: name });

const KINDS = ["style", "animation", "theme", "framing", "texteffect"];

describe("a define whose `as` parent is its own name", () => {
  test.each(KINDS)("a %s refuses an undeclared parent", (kind) => {
    expect(errorsOf(`define ${kind}.card as nothing { }\n`)).toEqual([undeclared(kind, "nothing")]);
  });

  test.each(KINDS)("a %s is not a parent of itself", (kind) => {
    expect(errorsOf(`define ${kind}.card as card { }\n`)).toEqual([ownParent(kind, "card")]);
  });

  test("a style is not its own parent when an earlier style has its name", () => {
    const text = `define style.gadget { }\n\ndefine style.gadget as gadget { }\n`;
    expect(errorsOf(text)).toEqual([ownParent("style", "gadget")]);
    expect(reportsOf(text, 2)).toEqual([
      coded("merged-redefinition-with-parent", { definition: "style `gadget`", form: "override style.gadget { … }", line: 1, parent: "gadget" }),
    ]);
  });

  test("an animation is not its own parent when a builtin animation has its name", () => {
    const text = `define animation.show as show { }\n`;
    expect(errorsOf(text)).toEqual([ownParent("animation", "show")]);
    expect(reportsOf(text, 2)).toEqual([redefinedShow]);
  });

  test("an animation re-defining a builtin animation without `as` compiles", () => {
    expect(errorsOf(`override animation.show { }\n`)).toEqual([]);
  });

  test("a character is not a parent of itself", () => {
    expect(errorsOf(`define character.hero as hero { }\n`)).toEqual([
      ownParent("character", "hero"),
    ]);
  });

  test.each(KINDS)("a %s named like a define of one of its kinds takes that define as its parent", (kind) => {
    expect(errorsOf(`define ${kind}.character { }\n\ndefine character.hero { }\n\ndefine ${kind}.hero as hero { }\n`)).toEqual([]);
  });

  test("an animation named like a builtin animation takes a define of one of its kinds with that name as its parent", () => {
    const text = `define animation.character { }\n\ndefine character.show { }\n\ndefine animation.show as show { }\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(reportsOf(text, 2)).toEqual([redefinedShow]);
  });
});
