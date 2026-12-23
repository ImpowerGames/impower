import { describe, expect, it } from "vitest";
import { errorsOf, MAIN_URI, programCompiler } from "./programHarness";

const quiet = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const cold = (lines: readonly string[]) =>
  quiet(() => errorsOf(programCompiler({ [MAIN_URI]: lines.join("\n") }).compile().program));

const afterInserting = (lines: readonly string[], line: number) =>
  quiet(() => {
    const c = programCompiler({
      [MAIN_URI]: lines.filter((_, l) => l !== line).join("\n"),
    });
    expect(errorsOf(c.compile().program)).toEqual([]);
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        {
          range: { start: { line, character: 0 }, end: { line, character: 0 } },
          text: `${lines[line]}\n`,
        },
      ],
    });
    return errorsOf(c.compile().program);
  });

const REPORTED = [
  "store trust = 0",
  "",
  "scene start",
  "  Opening line.",
  "  choose",
  "    + [Go on]",
  "      You go on.",
  "    + [Stay]",
  "      You stay.",
  "  then",
  "    Warm line.",
  "    Line one.",
  "    choose",
  "      * [Pick]",
  "        Picked.",
  "        Picked again.",
  "        label extra",
  "      + [Pass]",
  "        Passed.",
  "    end",
  "    label extra",
  "    Line last.",
  "  end",
  "end",
  "",
];

const OUTER_FIRST = [
  "scene start",
  "  label extra",
  "  Opening line.",
  "  choose",
  "    * [Pick]",
  "      Picked.",
  "      label extra",
  "      Picked again.",
  "    + [Pass]",
  "      Passed.",
  "  end",
  "end",
  "",
];

const NAMED_CHOICE = [
  "scene start",
  "  Opening line.",
  "  choose",
  "    * [Pick]",
  "      Picked.",
  "      label extra",
  "      Picked again.",
  "    + (extra) [Pass]",
  "      Passed.",
  "  end",
  "end",
  "",
];

const NAMED_THEN = [
  "scene start",
  "  label extra",
  "  Opening line.",
  "  choose",
  "    * [Pick]",
  "      Picked.",
  "  then (extra)",
  "    After.",
  "  end",
  "end",
  "",
];

const LABEL_AND_BRANCH = [
  "scene start",
  "  Opening line.",
  "  choose",
  "    * [Pick]",
  "      Picked.",
  "      label extra",
  "      Picked again.",
  "    + [Pass]",
  "      Passed.",
  "  end",
  "  branch extra",
  "    Extra.",
  "  end",
  "end",
  "",
];

const linesWith = (lines: readonly string[]) =>
  lines.flatMap((text, line) => (text.includes("extra") ? [line] : []));

describe("a label named as another inside a block's body (impower-internal#1140)", () => {
  it.each([
    ["a choice body, then the clause that holds it", REPORTED],
    ["a scene, then a choice body", OUTER_FIRST],
    ["a choice body, then a later choice's own name", NAMED_CHOICE],
    ["a scene, then a then clause's own name", NAMED_THEN],
  ])("is one error on the later definition: %s", (_, lines) => {
    const [first, second] = linesWith(lines);
    const errors = cold(lines);
    expect(errors).toEqual([
      [second, expect.stringMatching(/same label name `extra` already exists/)],
    ]);
    expect(afterInserting(lines, second!)).toEqual(errors);
    if (lines[first!]!.trim() === "label extra") {
      expect(afterInserting(lines, first!)).toEqual(errors);
    }
  });

  it("is on the label when the other definition is a branch", () => {
    const [label] = linesWith(LABEL_AND_BRANCH);
    const errors = cold(LABEL_AND_BRANCH);
    expect(errors).toEqual([
      [label, "This statement cannot be compiled: a label named as another."],
    ]);
    expect(afterInserting(LABEL_AND_BRANCH, label!)).toEqual(errors);
  });
});
