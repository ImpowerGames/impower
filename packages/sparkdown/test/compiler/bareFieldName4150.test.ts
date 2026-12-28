import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { expectIncrementalEqualsCold } from "./defineReadings";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";
const STORY = "scene start\n  Hi.\nend\n";

type Report = [line: number, at: string, message: string];

function compile(define: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: define + STORY, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  const lines = define.split("\n");
  const reports = (program.diagnostics?.[URI] ?? [])
    .map((diagnostic): Report => {
      const { start, end } = diagnostic.range;
      return [
        start.line,
        lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
        reportText(diagnostic),
      ];
    })
    .sort((a, b) => a[0] - b[0]);
  return { reports, context: (program.context ?? {}) as Record<string, Record<string, Record<string, unknown>>> };
}

const missing = (key: string) => `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`.`;
const unknown = (name: string) => coded("unresolved-variable", { name });

const POSES = 'keyframes { (from) { eyes { state = "open" } }; (to) { eyes { state = "closed" } } }';
const FADE = "keyframes { (from) { opacity = 0 }; (to) { opacity = 1 } }";

const morph = (...body: string[]) => `define morph.blink {\n  method = "bend"\n${body.map((line) => `  ${line}\n`).join("")}}\n`;

const withTiming = (kind: string, ...lines: string[]) =>
  `define ${kind}.mine {\n  timing {\n${lines.map((line) => `    ${line}\n`).join("")}  }\n${
    kind === "morph" ? `  method = "bend"\n  ${POSES}` : `  ${FADE}`
  }\n}\n`;

describe.each(["morph", "animation", "texteffect"])("a field's name alone in the `timing` of a %s (I-4150)", (kind) => {
  test.each([
    ["first", ["easing", "duration = 0.25"], 2],
    ["in the middle", ["duration = 0.25", "easing", "delay = 1"], 3],
    ["last", ["duration = 0.25", "easing"], 3],
    ["as the only line", ["easing"], 2],
    ["before a comment", ["easing -- slow", "duration = 0.25"], 2],
    ["before a comma", ["easing, duration = 0.25"], 2],
    ["after a semicolon", ["duration = 0.25; easing"], 2],
  ])("%s gets the only report", (_place, lines, at) => {
    expect(compile(withTiming(kind, ...lines)).reports).toEqual([[at, "easing", missing("easing")]]);
  });

  test("leaves the values of the other fields set", () => {
    const { context } = compile(withTiming(kind, "duration = 0.25", "easing", "delay = 1"));
    expect(context[kind]?.["mine"]?.["timing"]).toMatchObject({ duration: 0.25, delay: 1 });
  });

  test("each of two is reported", () => {
    expect(compile(withTiming(kind, "easing", "delay", "duration = 0.25")).reports).toEqual([
      [2, "easing", missing("easing")],
      [3, "delay", missing("delay")],
    ]);
  });

  test("a name that is no field stays a list entry", () => {
    const { reports } = compile(withTiming(kind, "duration = 0.25", "foo"));
    expect(reports).toContainEqual([2, "duration", "`duration` is ignored here. A `timing` list holds only `{ … }` items."]);
    expect(reports.map(([, , message]) => message)).not.toContain(missing("foo"));
  });

  test("adding and removing one matches a cold compile", () => {
    expectIncrementalEqualsCold(withTiming(kind, "duration = 0.25", "easing", "delay = 1") + STORY);
  });
});

describe("the other fields beside a bare name are still checked (I-4150)", () => {
  test("in the `timing` of a morph", () => {
    expect(compile(withTiming("morph", "duration = 0.25", "easing", 'delay = "soon"')).reports).toEqual([
      [3, "easing", missing("easing")],
      [4, '"soon"', "Timing values are numbers of seconds."],
    ]);
  });

  test("in the `timing` of a texteffect", () => {
    expect(compile(withTiming("texteffect", "easing", 'delay = "soon"')).reports).toEqual([
      [2, "easing", missing("easing")],
      [3, '"soon"', expect.stringMatching(/^text-as-time |`delay` takes a time/)],
    ]);
  });

  test("in a keyframe of a texteffect", () => {
    const { reports } = compile(
      "define texteffect.mine {\n  timing { duration = 1 }\n  keyframes {\n    (from) {\n      opacity\n      scale = true\n    }\n    (to) { opacity = 1 }\n  }\n}\n",
    );
    expect(reports).toEqual([
      [4, "opacity", missing("opacity")],
      [5, "true", expect.stringContaining("`scale` takes")],
    ]);
  });
});

describe("a field's name alone in the other blocks of a morph (I-4150)", () => {
  test("`replay`, as one range and as an entry", () => {
    const others = ['to = "50%"', 'chance = "50%"'];
    expect(compile(morph("replay {", "  from", ...others, "}", POSES)).reports).toEqual([[3, "from", missing("from")]]);
    expect(compile(morph("replay {", `  { from; ${others.join("; ")} }`, "}", POSES)).reports).toEqual([[3, "from", missing("from")]]);
  });

  test("a label of `layers`", () => {
    expect(compile(morph("layers {", "  mouth { blend }", "}", POSES)).reports).toEqual([[3, "blend", missing("blend")]]);
  });

  test("a pose of a keyframe and of `rest`", () => {
    expect(compile(morph("keyframes {", "  (from) { eyes { state } }", '  (to) { eyes { state = "closed" } }', "}")).reports).toEqual([
      [3, "state", missing("state")],
    ]);
    expect(compile(morph("rest {", "  eyes { state }", "}", POSES)).reports).toEqual([[3, "state", missing("state")]]);
  });

  test("a field that holds a block is told to open one", () => {
    expect(compile(morph("clips {", "  { targets }", "}", POSES)).reports).toContainEqual([
      3,
      "targets",
      "Nothing is set here, because `targets` holds a block. Write `targets { … }`.",
    ]);
  });
});

describe("a list keeps its entries (I-4150)", () => {
  test("a name in the `when` of a morph, though a field has that name", () => {
    const { reports } = compile(morph("when { easing, state }", POSES));
    expect(reports.map(([, at]) => at)).toEqual(["easing", "state"]);
    expect(reports.map(([, , message]) => message)).not.toContain(missing("state"));
  });

  test("an author's own kind", () => {
    expect(compile("define gadget {\n  ...\n}\ndefine gadget.a {\n  timing { easing, duration }\n}\n").reports).toEqual([
      [4, "easing", unknown("easing")],
      [4, "duration", unknown("duration")],
    ]);
    const declared = compile('store easing = "slow"\ndefine gadget {\n  ...\n}\ndefine gadget.a {\n  timing { easing, "b" }\n}\n');
    expect(declared.reports).toEqual([]);
  });

  test("a style, whose blocks take any name", () => {
    expect(compile("define style.mine {\n  names {\n    easing\n    opacity\n  }\n}\n").reports.map(([, , message]) => message)).not.toContain(
      missing("easing"),
    );
  });
});
