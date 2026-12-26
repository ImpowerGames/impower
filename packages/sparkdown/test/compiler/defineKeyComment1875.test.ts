import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

function read(define: string) {
  const source = `define gadget {\n  ...\n}\n${define}scene start\n  Hi.\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return {
    messages: (program.diagnostics?.[URI] ?? []).map((d) => {
      const message = d.message as string | { value: string };
      return typeof message === "string" ? message : message.value;
    }),
    fields: (program.context as Record<string, Record<string, unknown>>) ?? {},
  };
}

const GAPS = ["--[[ c ]] ", "--[[ c ]]", "--[==[ ]] { = ]==] ", "--[[ a ]] --[[ b ]] "];

const animation = (key: string) => `define animation.fade {
  keyframes {
    (from) {
      opacity = 0
    }
    ${key}{
      opacity = 1
    }
  }
  timing {
    duration = 2
  }
}
`;

const nested = (key: string) => `override style.button {
  cursor = "pointer"
  ${key}{
    color = "red"
  }
  opacity = 1
}
`;

const plainNested = (key: string) => `define gadget.lamp {
  before = 1
  ${key}{
    lit = true
  }
  after = 2
}
`;

const scalar = (key: string) => `define gadget.lamp {
  before = 1
  ${key}= "red"
  after = 2
}
`;

const configScalar = (key: string) => `override style.button {
  cursor = "pointer"
  ${key}= "red"
  opacity = 1
}
`;

const CASES: [string, (key: string) => string, string, string, string][] = [
  ["a keyframe key", animation, "(to) ", "animation", "fade"],
  ["a style selector key", nested, "(&.secondary) ", "style", "button"],
  ["a style name key", nested, "hover ", "style", "button"],
  ["a name key of a nested block", plainNested, "hover ", "gadget", "lamp"],
  ["a bracket key of a nested block", plainNested, '["hover"] ', "gadget", "lamp"],
  ["a letter key of a nested block", plainNested, "名 ", "gadget", "lamp"],
  ["a name key of a value", scalar, "color ", "gadget", "lamp"],
  ["a bracket key of a value", scalar, '["color"] ', "gadget", "lamp"],
  ["a parenthesised key of a value", scalar, "(color) ", "gadget", "lamp"],
  ["a reserved word key of a value", scalar, "repeat ", "gadget", "lamp"],
  ["a modifier word key of a value", scalar, "local ", "gadget", "lamp"],
  ["a letter key of a value", scalar, "名 ", "gadget", "lamp"],
  ["a name key of a config value", configScalar, "color ", "style", "button"],
];

const REPORTED: [string, (key: string) => string, string][] = [
  ["a hyphenated key of a value", scalar, "text-color "],
  ["a hyphenated key of a nested block", plainNested, "text-color "],
];

describe("a block comment between a define key and its `{` or `=` changes nothing (I-1875)", () => {
  describe.each(CASES)("%s", (_, script, key, type, name) => {
    test("reads as it does without the comment", () => {
      const plain = read(script(key));
      expect(plain.messages).toEqual([]);
      expect(plain.fields[type]?.[name]).toBeDefined();
      for (const gap of GAPS) {
        const commented = read(script(key + gap));
        expect(commented.messages, gap).toEqual([]);
        expect(commented.fields[type]?.[name], gap).toEqual(plain.fields[type]?.[name]);
      }
    });

    test("both grammar engines read the comment the same way", async () => {
      for (const gap of GAPS) {
        const source = script(key + gap);
        const { divergences } = await compareEnginesFull(source);
        expect(divergences, formatDivergences(source, divergences)).toEqual([]);
      }
    });
  });

  test.each(REPORTED)("%s reports the same errors", (_, script, key) => {
    const plain = read(script(key));
    expect(plain.messages).not.toEqual([]);
    for (const gap of GAPS) expect(read(script(key + gap)).messages, gap).toEqual(plain.messages);
  });

  test("a `:` written for `=` reports the same errors", () => {
    const colon = (gap: string) => `define gadget.lamp {\n  color ${gap}: 5\n}\n`;
    const plain = read(colon(""));
    expect(plain.messages).not.toEqual([]);
    for (const gap of GAPS) expect(read(colon(gap)).messages, gap).toEqual(plain.messages);
  });

  test.each(["color ", '["color"] ', "(color) "])("%s before a compound operator stores no field", (key) => {
    for (const gap of GAPS) {
      const lamp = read(`define gadget.lamp {\n  before = 1\n  ${key}${gap}+= 5\n}\n`).fields["gadget"]?.["lamp"];
      expect(lamp, gap).toEqual({ $type: "gadget", $name: "lamp", before: 1 });
    }
  });
});
