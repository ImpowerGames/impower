import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { guideExamples } from "./guideExamples";

const NO_END = "Scene is missing its closing";

const STACK_MESSAGE =
  "`stack` should be `top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up\n> e.g. `stack = \"bottom\"`";

function compiled(text: string) {
  const { program } = compileScript(text);
  const lines = text.split("\n");
  const found = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => {
      const { start, end } = d.range;
      return {
        severity: d.severity,
        line: start.line,
        word: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : "",
        message: typeof d.message === "string" ? d.message : d.message.value,
      };
    })
    .filter((d) => !d.message.startsWith(NO_END));
  return { program, found };
}

const PHONE = `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream {
      template.dialogue.bubble { text }
    }
  }
}
`;

const SCENE = "\nscene start\n  [[open phone]]\n  RAFFLES: slight problem\nend\n";

const block = (lines: string) => `${PHONE}\ndefine stream.phone {\n${lines}\n}\n${SCENE}`;

const keywordBlock = (lines: string) => `${PHONE}\nstream phone {\n${lines}\n}\n${SCENE}`;

const WITH_END_PHONE = `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  thread {
    stream {
      template.dialogue.bubble { text }
    }
  }
}
`;

const withEndKeywordBlock = (lines: string) => `${WITH_END_PHONE}\nstream phone {\n${lines}\n}\n${SCENE}`;

describe("the `stack` stream setting (I-3167)", () => {
  test("a stream block accepts `top` and `bottom` and compiles them as written", () => {
    for (const value of ["top", "bottom"]) {
      const { program, found } = compiled(block(`  advance = "auto"\n  stack = "${value}"`));
      expect(found, value).toEqual([]);
      expect(program.context?.["stream"]?.["phone"]).toMatchObject({ stack: value });
    }
  });

  test("the built-in value is `top`", () => {
    const { program, found } = compiled(block('  advance = "auto"'));
    expect(found).toEqual([]);
    expect(program.context?.["stream"]?.["phone"]).toMatchObject({ stack: "top" });
    expect(program.context?.["stream"]?.["$default"]).toMatchObject({ stack: "top" });
    expect(program.context?.["stream"]?.["exchange"]).toMatchObject({ stack: "top" });
  });

  test("any other value gets a warning at the value with the setting's message", () => {
    for (const value of ["middle", "end", "1", "Bottom"]) {
      const source = withEndKeywordBlock(`  stack = ${value}`);
      const line = source.split("\n").findIndex((text) => text.trim().startsWith("stack"));
      const found = compiled(source).found;
      expect(
        found.map(({ line, word, severity, message }) => [line, word, severity, message]),
        `stack = ${value}`,
      ).toEqual([[line, value, 2, STACK_MESSAGE]]);
    }
  });

  test("a setting written with no value is reported at its own name, not at the block's", () => {
    for (const [setting, severity, start] of [
      ["stack", 2, STACK_MESSAGE],
      ["clear", 1, "`clear` should be"],
      ["carry", 1, "`carry` should be"],
    ] as const) {
      const source = keywordBlock(`  ${setting} =`);
      const line = source.split("\n").findIndex((text) => text.trim().startsWith(setting));
      const found = compiled(source).found;
      expect(
        found.map(({ line, word, severity }) => [line, word, severity]),
        `${setting} =`,
      ).toEqual([[line, setting, severity]]);
      expect(found[0]!.message.startsWith(start)).toBe(true);
    }
  });

  test("a value left out after an earlier valid one is reported at the empty setting, not at the earlier value", () => {
    const source = keywordBlock("  stack = bottom\n  stack =");
    const lines = source.split("\n");
    const empty = lines.findIndex((text) => text.trim() === "stack =");
    const found = compiled(source).found;
    expect(found.map(({ line, word, severity }) => [line, word, severity])).toEqual([[empty, "stack", 2]]);
  });

  test("the attributes the engine sets for stacking are not author props, and ordinary data attributes of similar names still are", () => {
    for (const name of ["data-stream-stack", "data-stream-reserved"]) {
      const source = `${PHONE.replace("dialogue.bubble { text }", `dialogue.bubble #${name}=bottom { text }`)}${SCENE}`;
      const found = compiled(source).found;
      expect(
        found.some((d) => d.message.startsWith(`Unrecognized prop \`#${name}\``)),
        name,
      ).toBe(true);
    }
    for (const name of ["data-stack", "data-reserved"]) {
      const source = `${PHONE.replace("dialogue.bubble { text }", `dialogue.bubble #${name}=cards { text }`)}${SCENE}`;
      expect(compiled(source).found, name).toEqual([]);
    }
  });

  test("a colon in place of `=` is reported at the colon", () => {
    const source = block('  stack: "bottom"');
    const line = source.split("\n").findIndex((text) => text.trim().startsWith("stack"));
    const found = compiled(source).found;
    expect(found.map(({ line, word, severity }) => [line, word, severity])).toEqual([[line, ":", 1]]);
    expect(found[0]!.message).toContain("Expected '='");
  });

  test("the guide's stacking example compiles, with only its undeclared speaker reported", () => {
    const examples = guideExamples("Streams.md")
      .map((example) => example.code)
      .filter((code) => code.includes('stack = "bottom"') && !code.includes("#add=after"));
    expect(examples).toHaveLength(1);
    const { program, found } = compiled(examples[0]!);
    expect(found.map(({ word, message }) => [word, message.split("\n")[0]!.startsWith("Cannot find character named")])).toEqual([
      ["RAFFLES", true],
      ["RAFFLES", true],
      ["RAFFLES", true],
    ]);
    expect(program.context?.["stream"]?.["phone"]).toMatchObject({
      advance: "auto",
      stack: "bottom",
    });
  });
});
