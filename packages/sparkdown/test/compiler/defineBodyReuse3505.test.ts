import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const MAIN = "file:///proj/main.sd";

const keyframes = (form: "define" | "keyword") =>
  [
    "  keyframes {",
    ...[
      ["from", "open"],
      ["50%", "closed"],
      ["to", "open"],
    ].flatMap(([at, state]) =>
      form === "define"
        ? [`    (${at}) {`, "      eyes {", `        state = "${state}"`, "      }", "    }"]
        : [`    ${at} {`, "      eyes {", `        state = ${state}`, "      }", "    }"],
    ),
    "  }",
  ];

const MORPHS = {
  define: [
    "define morph.blink {",
    '  blend = "cut"',
    '  unless = "mouth.open"',
    ...keyframes("define"),
    "}",
    "",
    "define morph.wince as blink {",
    '  unless = "mouth.teeth"',
    "}",
  ],
  keyword: [
    "morph blink {",
    "  blend = cut",
    "  unless = mouth.open",
    ...keyframes("keyword"),
    "}",
    "",
    "morph wince as blink {",
    "  unless = mouth.teeth",
    "}",
  ],
};

const scriptOf = (form: "define" | "keyword") =>
  [...MORPHS[form], "", "scene start", "  A CRASH of thunder.", "end", ""].join("\n");

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const reevaluatedAfterStoryEdit = (form: "define" | "keyword") => {
  const text = scriptOf(form);
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never });
  quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
  const from = text.indexOf("thunder");
  const line = text.slice(0, from).split("\n").length - 1;
  const character = from - text.lastIndexOf("\n", from - 1) - 1;
  compiler.updateDocument({
    textDocument: { uri: MAIN, version: 2 },
    contentChanges: [{ range: { start: { line, character }, end: { line, character: character + "thunder".length } }, text: "lightning" }],
  } as never);
  quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
  return compiler.validationWorkStats["assignedValueType"]?.evaluated ?? 0;
};

describe("a define-form morph with a parent is reused across compiles (#3505)", () => {
  test("a story edit re-evaluates no field of `define morph.wince as blink { … }`, as for the keyword form", () => {
    expect(reevaluatedAfterStoryEdit("keyword")).toBe(0);
    expect(reevaluatedAfterStoryEdit("define")).toBe(0);
  });
});
