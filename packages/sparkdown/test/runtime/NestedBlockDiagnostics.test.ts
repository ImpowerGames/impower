import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

const CHOICE_MARK = "must appear inside a `choose ... end` block";
const EMPTY_DIVERT = "Empty diverts (->) are only valid on choices";

const scene = (body: string) =>
  `store n = 0\nscene start\n${body}\n  Done.\n  fin\n\nend\n`;

const count = (messages: string[], fragment: string) =>
  messages.filter((m) => m.includes(fragment)).length;

const message = (d: any): string =>
  typeof d?.message === "string" ? d.message : (d?.message?.value ?? "");

const diagnosticLines = (source: string, fragment: string) =>
  diagnostics(source, fragment).map((d: any) => d.range.start.line);

const diagnosticRanges = (source: string, fragment: string) =>
  diagnostics(source, fragment).map((d: any) => [d.range.start.line, d.range.end.line]);

const diagnosticSpans = (source: string, fragment: string) =>
  diagnostics(source, fragment).map((d: any) => ({
    line: d.range.start.line,
    from: d.range.start.character,
    to: d.range.end.character,
  }));

const diagnostics = (source: string, fragment: string) => {
  const uri = "file:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri } } as never).program;
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d: any) => message(d).includes(fragment));
};

const IN_IF = "  if n == 0 then\n    * [Pick]\n      Picked.\n  end";

describe("diagnostics from statements inside nested blocks", () => {
  test.each([
    ["directly in the scene", "  * [Pick]\n    Picked."],
    ["inside an if block", IN_IF],
    [
      "inside an else arm",
      "  if n == 1 then\n    Skipped.\n  else\n    * [Pick]\n      Picked.\n  end",
    ],
    [
      "inside a while loop",
      "  while n < 2 do\n    n = n + 1\n    * [Pick]\n      Picked.\n  end",
    ],
    ["inside an if block, written with +", "  if n == 0 then\n    + [Pick]\n      Picked.\n  end"],
  ])("a choice without choose %s reports the choice-mark error once", (_, body) => {
    expect(diagnosticLines(scene(body), CHOICE_MARK)).toHaveLength(1);
  });

  test("the nested choice-mark error sits on the choice's own line", () => {
    expect(diagnosticLines(scene(IN_IF), CHOICE_MARK)).toEqual([3]);
  });

  test("a choice inside choose inside an if block reports no choice-mark error", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      scene("  if n == 0 then\n    choose\n      * [Pick]\n        Picked.\n    end\n  end"), context,
    );
    expect(count(ctx.errorMessages, CHOICE_MARK)).toBe(0);
  });

  test.for([
    ["directly in the scene", "  ->"],
    ["inside an if block", "  if n == 0 then\n    ->\n  end"],
  ] as const)("an empty divert %s reports its warning once", ([_, body], context) => {
    const ctx = makeRuntimeStoryFromSource(scene(body), context);
    expect(count(ctx.warningMessages, EMPTY_DIVERT)).toBe(1);
  });

  test("the nested empty-divert warning sits on the divert's own line", () => {
    expect(diagnosticLines(scene("  if n == 0 then\n    ->\n  end"), EMPTY_DIVERT)).toEqual([3]);
  });
});

const NESTED_EMPTY_DIVERTS: [string, string, number][] = [
  ["as a queue arm", "  queue\n  | ->\n  | B\n  end", 3],
  ["on a line of a queue arm's body", "  queue\n  | A\n    ->\n  | B\n  end", 4],
  ["as an arm of a queue between two others", "  queue\n    | A\n    | ->\n    | C\n  end", 4],
  ["as an arm of an inline-glued queue", "  Before .. queue|A|->|C .. After.", 2],
  ["as an arm of a braced queue", '  Two {queue | -> | "b" end} tail', 2],
  ["in a choose block's preamble", "  choose\n    ->\n    * [A]\n      Picked.\n  end", 3],
  ["in a choice's body inside choose", "  choose\n    * [A]\n      Picked.\n      ->\n  end", 5],
];

describe("diagnostics from statements inside alternator arms and choose blocks", () => {
  test.for(NESTED_EMPTY_DIVERTS)("an empty divert %s reports its warning once", ([_, body], context) => {
    const ctx = makeRuntimeStoryFromSource(scene(body), context);
    expect(count(ctx.warningMessages, EMPTY_DIVERT)).toBe(1);
  });

  test.each(NESTED_EMPTY_DIVERTS)(
    "an empty divert %s reports its warning on its own line",
    (_, body, line) => {
      expect(diagnosticLines(scene(body), EMPTY_DIVERT)).toEqual([line]);
    },
  );
});

describe("an empty divert as an arm of a braced inline alternator", () => {
  const BRACED = '  Two {queue | -> | "b" end} tail';

  test("the warning spans the `->` itself", () => {
    expect(diagnosticSpans(scene(BRACED), EMPTY_DIVERT)).toEqual([
      { line: 2, from: 15, to: 17 },
    ]);
  });

  test("the arm outputs nothing, and the next visit takes the next arm", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `store n = 0\nscene start\n  n = n + 1\n${BRACED}\n  if n < 2 then\n    -> start\n  end\n  fin\nend\n`, context,
    );
    expect(runToEnd(ctx.story)).toBe("Two tail\nTwo b tail\n");
  });

  test("an arm with a target still diverts and reports no warning", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `store n = 0\nscene start\n  Two {queue | -> t | "b" end} tail\n  Done.\n  fin\nend\n\nscene t\n  Target.\n  fin\nend\n`, context,
    );
    expect(count(ctx.warningMessages, EMPTY_DIVERT)).toBe(0);
    expect(runToEnd(ctx.story)).toBe("Two Target.\n");
  });
});

describe("an empty divert as the last arm of a braced inline alternator", () => {
  const TARGET_NOT_FOUND = "target not found";
  const T = "\nscene t\n  Target.\n  fin\nend\n";
  const visitTwice = (line: string) =>
    `store n = 0\nscene start\n  n = n + 1\n${line}\n  if n < 2 then\n    -> start\n  end\n  fin\nend\n${T}`;

  test.each([
    ["-> end", '  Two {queue | "a" | -> end} tail'],
    ["->end", '  Two {queue | "a" | ->end} tail'],
  ])("written `%s`, `end` closes the alternator and the warning spans the `->`", (_, line) => {
    const source = scene(line) + T;
    expect(diagnostics(source, TARGET_NOT_FOUND)).toEqual([]);
    expect(diagnosticSpans(source, EMPTY_DIVERT)).toEqual([{ line: 2, from: 21, to: 23 }]);
  });

  test.for([
    ["-> end", '  Two {queue | "a" | -> end} tail'],
    ["->end", '  Two {queue | "a" | ->end} tail'],
  ] as const)("written `%s`, the arm outputs nothing when it runs", ([_, line], context) => {
    const ctx = makeRuntimeStoryFromSource(visitTwice(line), context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Two a tail\nTwo tail\n");
  });

  test("a last arm with a target still diverts and reports no warning", (context) => {
    const ctx = makeRuntimeStoryFromSource(visitTwice('  Two {queue | "a" | -> t end} tail'), context);
    expect(count(ctx.warningMessages, EMPTY_DIVERT)).toBe(0);
    expect(runToEnd(ctx.story)).toBe("Two a tail\nTwo Target.\n");
  });

  test("a target whose name begins with a keyword still diverts", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  Two {queue | -> end-game end} tail\n  fin\nend\n\nscene end-game\n  Over.\n  fin\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Two Over.\n");
  });

  test("a divert-target value compared in an if condition still parses", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `store x = -> t\nscene start\n  if x == -> t then\n    Same.\n  end\n  fin\nend\n${T}`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Same.\n");
  });

  test.for(["then", "end"])("a divert-target value may name a label called %s", (label, context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  choose\n    + (${label}) Pick\n  then\n    {count.turns(-> ${label})} turns\n    fin\n  end\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.ContinueMaximally();
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("Pick\n0 turns\n");
  });

  test("a table value may hold a divert target to a label called end", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  choose\n    + (end) Pick\n  then\n    local targets = { -> end }\n    if targets[1] == -> end then\n      Same.\n    end\n    fin\n  end\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.ContinueMaximally();
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("Pick\nSame.\n");
  });

  test("a named last arm of a braced match alternator is an empty divert too", () => {
    const source = scene('  Two {match (n) | 0 => "a" | other => -> end} tail') + T;
    expect(diagnostics(source, TARGET_NOT_FOUND)).toEqual([]);
    expect(diagnosticSpans(source, EMPTY_DIVERT)).toEqual([{ line: 2, from: 39, to: 41 }]);
  });
});

const UNREACHABLE = "Unreachable statement detected.";
const LOAD_CHAIN = "`load` applies to a single target";

const TARGETS = "\nscene Far\n  Far.\nend\n\nscene Near\n  Near.\nend\n";

const OTHER_NESTED_DIAGNOSTICS: [string, string, string, number][] = [
  [
    "a choice mark on a line of a queue arm's body",
    CHOICE_MARK,
    "  queue\n  | A\n    * [Pick]\n      Picked.\n  | B\n  end",
    4,
  ],
  [
    "a line after fin in a queue arm's body",
    UNREACHABLE,
    "  queue\n  | A\n    fin\n    Never.\n  | B\n  end",
    5,
  ],
  [
    "a line after fin in a choice's body inside choose",
    UNREACHABLE,
    "  choose\n    * [A]\n      fin\n      Never.\n  end",
    5,
  ],
  [
    "a load chain on a line of a queue arm's body",
    LOAD_CHAIN,
    "  queue\n  | A\n    -> load Far -> Near\n  | B\n  end",
    4,
  ],
  ["a load chain as a queue arm", LOAD_CHAIN, "  queue\n  | -> load Far -> Near\n  | B\n  end", 3],
  ["a load chain as an arm of a queue between two others", LOAD_CHAIN, "  queue\n    | A\n    | -> load Far -> Near\n    | C\n  end", 4],
  [
    "a load chain in a choose block's preamble",
    LOAD_CHAIN,
    "  choose\n    -> load Far -> Near\n    * [A]\n      Picked.\n  end",
    3,
  ],
];

describe("other diagnostics from statements inside alternator arms and choose blocks", () => {
  test.each(OTHER_NESTED_DIAGNOSTICS)("%s reports its diagnostic once, starting on its own line", (_, fragment, body, line) => {
    expect(diagnosticLines(scene(body) + TARGETS, fragment)).toEqual([line]);
  });

  test("the unreachable range after fin in a queue arm ends before the next arm", () => {
    expect(diagnosticRanges(scene("  queue\n  | A\n    fin\n    Never.\n  | B\n  end"), UNREACHABLE)).toEqual([
      [5, 5],
    ]);
  });
});
