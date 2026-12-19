import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///main.sd";

const errorsOf = (text: string): string[] => {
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
    .filter((d) => d.severity === 1)
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
};

const undeclared = (kind: string, parent: string) =>
  `No ${kind} is named \`${parent}\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`;

const ownParent = (kind: string, name: string) =>
  `\`${kind}.${name}\` is never its own parent. Remove \`as ${name}\`: \`define ${kind}.${name} { … }\` already extends an earlier \`${kind}.${name}\`.`;

const KINDS = ["style", "animation", "theme", "framing", "stream", "texteffect"];

describe("a define whose `as` parent is its own name", () => {
  test.each(KINDS)("a %s refuses an undeclared parent", (kind) => {
    expect(errorsOf(`define ${kind}.card as nothing { }\n`)).toEqual([undeclared(kind, "nothing")]);
  });

  test.each(KINDS)("a %s is not a parent of itself", (kind) => {
    expect(errorsOf(`define ${kind}.card as card { }\n`)).toEqual([ownParent(kind, "card")]);
  });

  test("a style is not its own parent when an earlier style has its name", () => {
    expect(errorsOf(`define style.card { }\n\ndefine style.card as card { }\n`)).toEqual([ownParent("style", "card")]);
  });

  test("an animation is not its own parent when a builtin animation has its name", () => {
    expect(errorsOf(`define animation.show as show { }\n`)).toEqual([ownParent("animation", "show")]);
  });

  test("an animation re-defining a builtin animation without `as` compiles", () => {
    expect(errorsOf(`define animation.show { }\n`)).toEqual([]);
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
    expect(errorsOf(`define animation.character { }\n\ndefine character.show { }\n\ndefine animation.show as show { }\n`)).toEqual([]);
  });
});
