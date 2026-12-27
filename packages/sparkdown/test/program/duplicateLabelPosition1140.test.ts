import { LABEL_CLASH, unsupportedConstructMessage } from "../../src/compiler/story/unsupportedConstructMessage";
import { describe, expect, it } from "vitest";
import { MAIN_URI, placedErrorsOf, placeOf, programCompiler } from "./programHarness";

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
  quiet(() => placedErrorsOf(programCompiler({ [MAIN_URI]: lines.join("\n") }).compile().program));

const beforeAndAfter = (
  lines: readonly string[],
  line: number,
  removed: number,
  text: string,
) =>
  quiet(() => {
    const c = programCompiler({ [MAIN_URI]: lines.join("\n") });
    const before = placedErrorsOf(c.compile().program);
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line, character: 0 },
            end: { line: line + removed, character: 0 },
          },
          text: `${text}\n`,
        },
      ],
    });
    return { before, after: placedErrorsOf(c.compile().program) };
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

const PREAMBLE = [
  "scene start",
  "  label extra",
  "  choose",
  "    Text before the choices.",
  "    label extra",
  "    * [Pick]",
  "      Picked.",
  "  end",
  "end",
  "",
];

const CHOICE_FIRST = [
  "scene start",
  "  Opening line.",
  "  choose",
  "    * (extra) [Pick]",
  "      Picked.",
  "    * [Pass]",
  "      label extra",
  "      Passed.",
  "  end",
  "end",
  "",
];

const THEN_FIRST = [
  "scene start",
  "  Opening line.",
  "  choose",
  "    * [Pick]",
  "      Picked.",
  "  then (extra)",
  "    choose",
  "      * (extra) [Again]",
  "        Again.",
  "    end",
  "  end",
  "end",
  "",
];

const SAME_SEQUENCE = [
  "scene start",
  "  Opening line.",
  "  label extra",
  "  Middle line.",
  "  label extra",
  "  Line last.",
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

const nameOn = (lines: readonly string[], line: number) =>
  placeOf(line, lines[line]!.indexOf("extra"), "extra");

const afterRepeating = (lines: readonly string[], line: number) => {
  const apart = lines.map((text, l) => (l === line ? text.replace("extra", "other") : text));
  return beforeAndAfter(apart, line, 1, lines[line]!);
};

const SHAPES: [string, string[]][] = [
  ["a choice body, then the clause that holds it", REPORTED],
  ["a scene, then a choice body", OUTER_FIRST],
  ["a choice body, then a later choice's own name", NAMED_CHOICE],
  ["a scene, then a then clause's own name", NAMED_THEN],
  ["a scene, then the lines before a choose block's choices", PREAMBLE],
  ["a choice's own name, then a later choice's body", CHOICE_FIRST],
  ["a then clause's own name, then a choice inside it", THEN_FIRST],
  ["two labels of one scene", SAME_SEQUENCE],
];

describe("a label named as another inside a block's body (impower-internal#1140)", () => {
  it.each(SHAPES)("is one error on the later definition: %s", (_, lines) => {
    const [first, second] = linesWith(lines);
    const kind = lines[first!]!.includes("* (extra)") ? "choice" : "label";
    const errors = cold(lines);
    expect(errors).toEqual([
      [
        nameOn(lines, second!),
        `A ${kind} with the same label name \`extra\` already exists on line ${first! + 1} of 'main'`,
      ],
    ]);
    for (const line of [first!, second!]) {
      expect(afterRepeating(lines, line)).toEqual({ before: [], after: errors });
    }
  });

  it.each(SHAPES)("follows both definitions when a line is added above them: %s", (_, lines) => {
    const at = lines.indexOf("scene start") + 1;
    const added = "  An added line.";
    const moved = [...lines.slice(0, at), added, ...lines.slice(at)];
    expect(beforeAndAfter(lines, at, 0, added)).toEqual({
      before: cold(lines),
      after: cold(moved),
    });
  });

  it("is on the label when the other definition is a branch", () => {
    const [label] = linesWith(LABEL_AND_BRANCH);
    const errors = cold(LABEL_AND_BRANCH);
    expect(errors).toEqual([
      [placeOf(label!, 6, "label extra"), unsupportedConstructMessage(LABEL_CLASH)],
    ]);
    expect(afterRepeating(LABEL_AND_BRANCH, label!)).toEqual({ before: [], after: errors });
  });
});
