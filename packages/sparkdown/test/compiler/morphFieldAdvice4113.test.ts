import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { coded, reportText, reported } from "../reportText";

const URI = "inmemory:///main.sd";

type Report = [line: number, at: string, message: string];

function reportsOf(define: string): Report[] {
  const compiler = testCompiler();
  const script = { uri: URI, type: "script", name: "main", ext: "sd", text: `${define}scene start\n  Hi.\nend\n`, version: 1, languageId: "sparkdown" };
  compiler.configure({ files: [script] } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  const lines = define.split("\n");
  return (program.diagnostics?.[URI] ?? []).map((diagnostic): Report => {
    const { start, end } = diagnostic.range;
    return [
      start.line,
      lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
      reportText(diagnostic),
    ];
  });
}

const KEYFRAMES = 'keyframes { (from) { eyes { state = "open" } }; (to) { eyes { state = "closed" } } }';

const LINE = 2;

const morph = (line: string) => `define morph.blink {\n  method = "bend"\n  ${line}\n${line.startsWith("keyframes") ? "" : `  ${KEYFRAMES}\n`}}\n`;

const onLine = (line: string) => reportsOf(morph(line)).filter(([at]) => at === LINE);

const writeSeconds = (field: string, seconds: string) => coded("timing-value-as-text", { field, seconds: Number(seconds) });

const holdsBlock = (key: string) => coded("unset-block-field", { key });
const missing = (key: string) => coded("unassigned-field", { key });
const bare = (key: string) => coded("unassigned-unknown-field", { key });
const missingInList = (key: string) => coded("unassigned-field-or-entries", { key });
const bareInList = (key: string) => coded("unassigned-unknown-field-or-entries", { key });

describe("a morph's seconds written as a string (I-4109)", () => {
  const TIMING = (field: string, value: string) => `timing { ${field} = ${value} }`;
  const REPLAY = (field: string, value: string) => `replay { chance = 0.5; delay_min = 0; delay_max = 900; ${field} = ${value} }`.replace(new RegExp(`${field} = \\d+; `), "");

  test.each([
    ["delay", '"1s"', "1", TIMING],
    ["delay", '"250ms"', "0.25", TIMING],
    ["delay", '"100.3ms"', "0.1003", TIMING],
    ["delay", '".5 s"', "0.5", TIMING],
    ["duration", '"1e3MS"', "1", TIMING],
    ["iteration_delay_min", '"2s"', "2", (field: string, value: string) => `timing { iteration_delay_max = 3; ${field} = ${value} }`],
    ["delay_min", '"170ms"', "0.17", REPLAY],
    ["delay_max", '"1s"', "1", REPLAY],
  ])("%s = %s is told its number of seconds", (field, value, seconds, line) => {
    expect(onLine(line(field, value))).toEqual([[LINE, value, writeSeconds(field, seconds)]]);
    expect(onLine(line(field, seconds))).toEqual([]);
  });

  test.each([
    ["delay", '"soon"', coded("timing-value-in-other-unit")],
    ["delay", '"s"', coded("timing-value-in-other-unit")],
    ["delay", '""', coded("timing-value-in-other-unit")],
    ["delay", '"1min"', coded("timing-value-in-other-unit")],
    ["delay", '"Infinity"', coded("timing-value-in-other-unit")],
    ["delay", '"-1s"', coded("negative-time-as-text", { field: "delay" })],
    ["duration", '"0s"', coded("non-positive-time-as-text", { field: "duration" })],
    ["duration", '"0.1ms"', coded("too-short-duration-text", { seconds: 0.001 })],
  ])("%s = %s is reported without a form to copy", (field, value, message) => {
    expect(onLine(TIMING(field, value))).toEqual([[LINE, value, message]]);
  });

  test("a replay delay holding no number is reported without a form to copy", () => {
    expect(onLine(REPLAY("delay_min", '"soon"'))).toEqual([[LINE, '"soon"', coded("timing-value-in-other-unit")]]);
  });

  test("a number of seconds below the shortest duration is reported once", () => {
    expect(onLine(TIMING("duration", "0.0001"))).toEqual([[LINE, "0.0001", reported("too-short-duration", { seconds: 0.001 })]]);
  });
});

describe("a morph line without its `=` or `{ … }` is told the form its field takes (I-4110)", () => {
  const poses = (pose: string) => `keyframes { (from) { ${pose} }; (to) { eyes { state = "closed" } } }`;

  test.each([
    ["timing 5", "timing", "timing { duration = 0.5 }"],
    ["layers mouth", "layers", 'layers { mouth { blend = "fade" } }'],
    ["replay 5", "replay", "replay { chance = 0.5 }"],
    ["clips 5", "clips", 'clips { { between { "a" }; targets { "b" } } }'],
    ["paints 5", "paints", 'paints { { targets { "a" }; state = "eyes.closed"; opacity = 0 } }'],
    ["rest open", "rest", 'rest { eyes { state = "open" } }'],
  ])("%s at the root", (line, key, followed) => {
    expect(onLine(line)).toEqual([[LINE, line, holdsBlock(key)]]);
    expect(onLine(followed)).toEqual([]);
  });

  test("keyframes 5", () => {
    expect(onLine("keyframes 5")).toEqual([[LINE, "keyframes 5", holdsBlock("keyframes")]]);
    expect(onLine(poses('eyes { state = "open" }'))).toEqual([]);
  });

  test.each([
    [poses("eyes shut"), "eyes shut", "eyes", poses('eyes { state = "shut" }')],
    [poses('eyes "shut"'), 'eyes "shut"', "eyes", poses('eyes { state = "shut" }')],
    ['keyframes { { offset = 0; eyes shut }; { offset = 1; eyes { state = "closed" } } }', "eyes shut", "eyes", 'keyframes { { offset = 0; eyes { state = "shut" } }; { offset = 1; eyes { state = "closed" } } }'],
    ["layers { mouth fade }", "mouth fade", "mouth", 'layers { mouth { blend = "fade" } }'],
    ["rest { eyes open }", "eyes open", "eyes", 'rest { eyes { state = "open" } }'],
    ['clips { { between a; targets { "b" } } }', "between a", "between", 'clips { { between { "a" }; targets { "b" } } }'],
    ['paints { { targets a; state = "eyes.closed"; opacity = 0 } }', "targets a", "targets", 'paints { { targets { "a" }; state = "eyes.closed"; opacity = 0 } }'],
  ])("%s", (line, at, key, followed) => {
    expect(onLine(line)).toEqual([[LINE, at, holdsBlock(key)]]);
    expect(onLine(followed)).toEqual([]);
  });

  test("a keyframe position", () => {
    expect(onLine('keyframes { from 5; (to) { eyes { state = "closed" } } }')).toContainEqual([LINE, "from 5", holdsBlock("from")]);
    expect(onLine('keyframes { from { eyes { state = "open" } }; (to) { eyes { state = "closed" } } }')).toEqual([]);
  });

  test.each([
    ["depth 5", "depth", 'depth = "rest"', missing],
    ["when open", "when", 'when = "mask.on"', missing],
    ["timing { duration 1 }", "duration", "timing { duration = 1 }", missing],
    ["replay { { chance 1 } }", "chance", "replay { { chance = 1 } }", missing],
    ["layers { mouth { partner lip } }", "partner", 'layers { mouth { partner = "lip" } }', missingInList],
    [poses("eyes { state open }"), "state", poses('eyes { state = "open" }'), missingInList],
  ])("a field that takes a value is told so: %s", (line, key, followed, told) => {
    expect(onLine(line)).toEqual([[LINE, expect.stringMatching(new RegExp(`^${key} `)), told(key)]]);
    expect(onLine(followed)).toEqual([]);
  });

  test.each([
    ["bogus 5", "bogus 5", bare("bogus")],
    ["timing { bogus 5 }", "bogus 5", bare("bogus")],
    ['clips { { between { upper lower }; targets { "b" } } }', "upper lower", bareInList("upper")],
    [poses('timing 5; eyes { state = "open" }'), "timing 5", bare("timing")],
    [poses('state shut; eyes { state = "open" }'), "state shut", bareInList("state")],
    [poses('offset 1; eyes { state = "open" }'), "offset 1", bare("offset")],
  ])("a key its block has no field for is told no form to copy: %s", (line, at, message) => {
    expect(onLine(line)).toEqual([[LINE, at, message]]);
  });

  test("an opener on a later line that the field does not take", () => {
    expect(onLine("timing\n  = 5")).toEqual([[LINE, "timing", holdsBlock("timing")]]);
    expect(onLine("timing { duration\n  { 1 } }")).toEqual([[LINE, "duration", missing("duration")]]);
    expect(onLine("bogus\n  = 5")).toEqual([[LINE, "bogus", coded("split-unknown-field", { opener: "=" })]]);
    expect(onLine('when\n  { "mask.on" }')).toEqual([
      [LINE, "when", coded("split-field", { field: "when { … }", opener: "{" })],
    ]);
  });

  test.each([
    ["timing: quick", "timing: quick", "timing"],
    [poses("eyes: shut"), "eyes: shut", "eyes"],
    ["layers { mouth: fade }", "mouth: fade", "mouth"],
  ])("a `:` after the key of a field that holds a block: %s", (line, at, key) => {
    expect(onLine(line)).toEqual([[LINE, at, holdsBlock(key)]]);
  });

  test("a `:` after the key of any other field", () => {
    const colon = [[LINE, ":", coded("colon-in-field")]];
    expect(onLine("depth: rest")).toEqual(colon);
    expect(onLine("bogus: rest")).toEqual(colon);
  });

  test.each(["animation", "texteffect"])("the blocks of a %s", (kind) => {
    const define = (line: string) => reportsOf(`define ${kind}.mine {\n  ${line}\n}\n`);
    expect(define("timing 5")).toEqual([[1, "timing 5", holdsBlock("timing")]]);
    expect(define("keyframes 5")).toEqual([[1, "keyframes 5", holdsBlock("keyframes")]]);
    expect(define("keyframes { from 5 }")).toEqual([[1, "from 5", holdsBlock("from")]]);
    expect(define("timing { duration 1 }")).toEqual([[1, "duration 1", missing("duration")]]);
    expect(define("timing { duration = 1 }; keyframes { from { opacity = 0 }; to { opacity = 1 } }")).toEqual([]);
  });

  test("an `override` of a morph and the defaults of every morph", () => {
    expect(reportsOf(`${morph("depth = \"rest\"")}override morph.blink {\n  timing 5\n}\n`)).toEqual([[6, "timing 5", holdsBlock("timing")]]);
    expect(reportsOf("override morph {\n  timing 5\n}\n")).toEqual([[1, "timing 5", holdsBlock("timing")]]);
  });
});
