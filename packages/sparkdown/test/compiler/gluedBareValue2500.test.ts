import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";

const URI = "inmemory:///main.sd";
const BRACKETS = /^This line looks like a `(match|plural)` set between `\.\.` marks/;
const warning = (keyword: string, value: string) =>
  `This line looks like a \`${keyword}\` set between \`..\` marks, but it is printed as text because its value has no brackets. If a set was meant, write \`.. ${keyword}(${value}) | ...\``;

const scene = (...lines: string[]) =>
  ["store n = 2", 'store mood = "happy"', "store player = { mood = \"happy\" }", "", "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  const warnings = ctx.warningMessages.filter((m: string) => !m.startsWith("No layout element is named `Bob`"));
  return { errors: ctx.errorMessages, warnings, out: ctx.story.ContinueMaximally() };
};

const bracketDiagnostics = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? [])
    .map((d) => ({
      message: typeof d.message === "string" ? d.message : d.message.value,
      severity: d.severity,
      marked: lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.character),
    }))
    .filter((d) => BRACKETS.test(d.message));
};

const BARE: [string, string, string, string, string][] = [
  ["a bare plural in an action", "You have {n} .. plural n|one=>apple|other=>apples .. in the basket.", "plural", "n", "You have 2 .. plural n|one=\napple|other=\napples .. in the basket.\n"],
  ["a bare match in an action", "It is .. match mood|happy=>a|other=>b .. today.", "match", "mood", "It is .. match mood|happy=\na|other=\nb .. today.\n"],
  ["a bare match with spaces around its bars", "It is .. match mood | happy => a | other => b .. today.", "match", "mood", "It is .. match mood | happy =\na | other =\nb .. today.\n"],
  ["a bare dotted name", "It is .. match player.mood|happy=>a|other=>b .. today.", "match", "player.mood", "It is .. match player.mood|happy=\na|other=\nb .. today.\n"],
  ["a bare number", "One .. plural 1|one=>apple|other=>apples .. here.", "plural", "1", "One .. plural 1|one=\napple|other=\napples .. here.\n"],
  ["an interpolation in an arm", "It is .. match mood|happy=>{n}|other=>b .. today.", "match", "mood", "It is .. match mood|happy=\n2|other=\nb .. today.\n"],
  ["a bare match in a dialogue line", "@ Bob: It is .. match mood|happy=>a|other=>b .. today.", "match", "mood", "It is .. match mood|happy=\na|other=\nb .. today.\n"],
  ["a bare match closing at the line's end", "It is .. match mood|happy=>a|other=>b ..", "match", "mood", "It is .. match mood|happy=\na|other=\nb"],
];

const BARE_SPELLINGS: [string, string, string][] = [
  ["a tab after the keyword (6978228428)", "It is .. match\tmood|happy=>a|other=>b .. today.", "mood"],
  ["a tab before the bar", "It is .. match mood\t|happy=>a|other=>b .. today.", "mood"],
  ["tabs around every mark (6978228428)", "It is\t..\tplural\tn|one=>a|other=>b\t..\ttoday.", "n"],
  ["a no-break space after the keyword (6978228428)", "It is .. match mood|happy=>a|other=>b .. today.", "mood"],
  ["a name with an underscore", "It is .. match my_mood|happy=>a|other=>b .. today.", "my_mood"],
  ["a negative number", "It is .. plural -1|one=>a|other=>b .. today.", "-1"],
  ["a leading-dot number (6978570245)", "Fraction .. plural .5|one=>apple|other=>apples .. here.", ".5"],
  ["a trailing-dot number (6978570245)", "Whole .. plural 1.|one=>apple|other=>apples .. here.", "1."],
  ["a number with a signed exponent (6978570245)", "Power .. plural 1e+3|one=>apple|other=>apples .. here.", "1e+3"],
  ["a negative leading-dot number", "It is .. plural -.5|one=>a|other=>b .. today.", "-.5"],
  ["a decimal number", "It is .. plural 1.5|one=>a|other=>b .. today.", "1.5"],
  ["a hexadecimal number", "It is .. plural 0x1F|one=>a|other=>b .. today.", "0x1F"],
  ["a number with an underscore", "It is .. plural 1_000|one=>a|other=>b .. today.", "1_000"],
  ["an unbroken sum", "It is .. plural n-1|one=>a|other=>b .. today.", "n-1"],
  ["an unbroken call", "It is .. match string.upper(mood)|HAPPY=>a|other=>b .. today.", "string.upper(mood)"],
];

const BRACKETED: [string, string, string][] = [
  ["a bracketed plural", "You have {n} .. plural(n)|one=>apple|other=>apples .. in the basket.", "You have 2 apples in the basket.\n"],
  ["a bracketed match", "It is .. match(mood)|happy=>a|other=>b .. today.", "It is a today.\n"],
  ["a bracketed match after a space", "It is .. match (mood)|happy=>a|other=>b .. today.", "It is a today.\n"],
  ["a bracketed match after a tab", "It is .. match\t(mood)|happy=>a|other=>b .. today.", "It is a today.\n"],
];

const PROSE: [string[], { errors: string[]; warnings: string[]; out: string }][] = [
  [["Wait .. match the colours .. then go."], { errors: [], warnings: [], out: "Wait .. match the colours .. then go.\n" }],
  [["Wait .. match the colours | or not."], { errors: [], warnings: [], out: "Wait .. match the colours | or not.\n" }],
  [["A plural noun | and .. so on."], { errors: [], warnings: [], out: "A plural noun | and .. so on.\n" }],
  [["Pick one: match|plural .. done."], { errors: [], warnings: ["Cannot find character named `Pick one`"], out: "match|plural .. done.\n" }],
  [["It is ..match mood|happy=>a|other=>b .. today."], { errors: [], warnings: [], out: "It is ..match mood|happy=\na|other=\nb .. today.\n" }],
  [["It is .. match mood|happy=>a|other=>b..today."], { errors: [], warnings: [], out: "It is .. match mood|happy=\na|other=\nb..today.\n" }],
  [["Escaped \\.. match mood|happy=>a|other=>b .. today."], { errors: [], warnings: [], out: "Escaped .. match mood|happy=\na|other=\nb .. today.\n" }],
  [["It is .. cycle|a|b .. today."], { errors: [], warnings: [], out: "It is a today.\n" }],
  [["Note // .. match mood|happy=>a|other=>b .. today."], { errors: [], warnings: [], out: "Note\n" }],
  [["queue", "| cycle | It is .. match mood|happy=>a|other=>b .. today. | B. end", "end"], { errors: [], warnings: [], out: "It is .. match mood\n" }],
  [["Wait ... match the colours | or not ... then go."], { errors: [], warnings: [], out: "Wait ... match the colours | or not ... then go.\n" }],
  [["@ Bob: Wait ... plural forms | are hard ... to learn."], { errors: [], warnings: [], out: "Wait ... plural forms | are hard ... to learn.\n" }],
  [["@ Bob", "  Wait ... match it | or not ... fine."], { errors: [], warnings: [], out: "@ Bob\nWait ... match it | or not ... fine.\n" }],
  [["choose", "  + Wait ... match it | or not ... fine", "    Done.", "end"], { errors: [], warnings: [], out: "" }],
  [['It is {".. match mood|happy=>a|other=>b .."} today.'], { errors: [], warnings: [], out: "It is .. match mood|happy=>a|other=>b .. today.\n" }],
  [["It is {mood} .. and | match .. today."], { errors: [], warnings: [], out: "It is happy .. and | match .. today.\n" }],
  [["Wait .. match the colours | or not .. then go."], { errors: [], warnings: [], out: "Wait .. match the colours | or not .. then go.\n" }],
  [["@ Bob: Wait .. match the colours | or not .. then go."], { errors: [], warnings: [], out: "Wait .. match the colours | or not .. then go.\n" }],
  [["@ Bob", "  Wait .. match the colours | or not .. then go."], { errors: [], warnings: [], out: "@ Bob\nWait .. match the colours | or not .. then go.\n" }],
  [["choose", "  + Wait .. match the colours | or not .. then go", "    Done.", "end"], { errors: [], warnings: [], out: "" }],
  [["cycle", "| Wait .. match the colours | or not .. then go.", "| B.", "end"], { errors: [], warnings: [], out: "Wait .. match the colours | or not .. then go.\n" }],
  [["Count .. plural 3 apples | or more .. today."], { errors: [], warnings: [], out: "Count .. plural 3 apples | or more .. today.\n" }],
];

const STYLED_PROSE: string[] = [
  "Wait .. match **the colours** | or not .. then go.",
  "Wait .. match *the colours* | or not .. then go.",
  "Wait .. match `the colours` | or not .. then go.",
  'Wait .. match {"the colours"} | or not .. then go.',
  "Wait .. plural *forms* | are hard .. to learn.",
];

const STYLED_CONTEXTS: [string, (line: string) => string[]][] = [
  ["an action", (line) => [line]],
  ["a dialogue line", (line) => [`@ Bob: ${line}`]],
  ["a dialogue block", (line) => ["@ Bob", `  ${line}`]],
  ["a choice", (line) => ["choose", `  + ${line}`, "    Done.", "end"]],
  ["a multi-line cycle arm", (line) => ["cycle", `| ${line}`, "| B.", "end"]],
];

describe("a glued match or plural with a bare value is reported, asking for brackets (#2500)", () => {
  test.for(BARE)("%s gets one warning, on its value, and still compiles and plays as text", ([_, line, keyword, value, out], context) => {
    const text = scene(line);
    expect(bracketDiagnostics(text)).toEqual([{ message: warning(keyword, value), severity: 2, marked: value }]);
    expect(play(text, context)).toEqual({ errors: [], warnings: [warning(keyword, value)], out });
  });

  test.for(BARE_SPELLINGS)("%s gets one warning, marking the value alone, and no error", ([_, line, value], context) => {
    const text = scene(line);
    expect(bracketDiagnostics(text).map((d) => [d.marked, d.severity])).toEqual([[value, 2]]);
    expect(play(text, context).errors).toEqual([]);
  });

  test.for(BRACKETED)("%s is not reported and plays its arm", ([_, line, out], context) => {
    expect(bracketDiagnostics(scene(line))).toEqual([]);
    expect(play(scene(line), context)).toEqual({ errors: [], warnings: [], out });
  });

  test.for(PROSE)("story text %j is not reported and plays as written", ([lines, result], context) => {
    expect(bracketDiagnostics(scene(...lines))).toEqual([]);
    expect(play(scene(...lines), context)).toEqual(result);
  });

  test.for(STYLED_CONTEXTS.flatMap(([where, wrap]) => STYLED_PROSE.map((line) => [where, line, wrap(line)] as const)))(
    "styled or interpolated prose in %s, %s, is not reported (6978928707)",
    ([_, __, lines], context) => {
      expect(bracketDiagnostics(scene(...lines))).toEqual([]);
      expect(play(scene(...lines), context).errors).toEqual([]);
    },
  );

  test.for<[string, string]>([
    ["Wait .. plural forms | are hard .. to learn.", "forms"],
    ["Wait .. match don't | stop .. now.", "don't"],
  ])("one unbroken run between the keyword and a bar, closed by `..`, has the bare form's own shape and gets the warning, playing as written: %s", ([line, marked], context) => {
    expect(bracketDiagnostics(scene(line)).map((d) => [d.marked, d.severity])).toEqual([[marked, 2]]);
    const played = play(scene(line), context);
    expect(played.errors).toEqual([]);
    expect(played.warnings).toHaveLength(1);
    expect(played.out).toBe(`${line}\n`);
  });

  test("a Luau string holding the bare form is not reported", () => {
    expect(bracketDiagnostics(scene('& local s = "x .. match mood|happy=>a|other=>b .. y"', "{s}"))).toEqual([]);
  });

  test("a set at the start of a line, where `..` joins the line before for the bracketed spelling too, is not reported", () => {
    expect(bracketDiagnostics(scene("Before ..", ".. match mood|happy=>a|other=>b .. today."))).toEqual([]);
  });

  test("a bare set in a choice is reported", () => {
    const text = scene("choose", "  + Pick .. match mood|happy=>a|other=>b .. now", "    Done.", "end");
    expect(bracketDiagnostics(text).map((d) => d.marked)).toEqual(["mood"]);
  });

  test.each([
    ["It is .. plural -1 | one=>a | other=>b .. today.", "-1"],
    ["It is .. plural -n|one=>a|other=>b .. today.", "-n"],
  ])("a negative value a dash opens a struck span at is reported as the value alone: %s", (line, marked) => {
    expect(bracketDiagnostics(scene(line)).map((d) => d.marked)).toEqual([marked]);
  });

  test.each([
    ["  + Pick .. plural -1|one=>a|other=>b .. now", "-1"],
    ["  + Pick .. plural -1|one=>a|other=>b ..", "-1"],
    ["  + Pick .. plural x|one=>a|other=>b .. *now*", "x"],
    ["  + Pick .. plural -1|one=>a|other=>b .. *now*", "-1"],
    ["  + Pick *.. plural -1|one=>a|other=>b .. now*", "-1"],
    ["  + Pick .. match my_mood|happy=>a|other=>b .. now", "my_mood"],
    ["  + Pick .. plural 1_000|one=>a|other=>b .. now", "1_000"],
    ["  + Pick .. plural n-1|one=>a|other=>b .. now", "n-1"],
    ["  + Pick .. plural n*2|one=>a|other=>b .. now", "n*2"],
    ["  + Pick .. plural n/2|one=>a|other=>b .. now", "n/2"],
    ["  + Pick .. plural n^2|one=>a|other=>b .. now", "n^2"],
  ])("a bare value in a choice is reported: %s", (line, marked) => {
    const text = scene("choose", line, "    Done.", "end");
    expect(bracketDiagnostics(text).map((d) => d.marked)).toEqual([marked]);
  });

  test("a bare set inside a styled span on a display line is reported", () => {
    expect(bracketDiagnostics(scene("Wait *.. plural -1|one=>a|other=>b .. now*")).map((d) => d.marked)).toEqual(["-1"]);
  });

  test.each([
    "It is .. match mood|happy => a > other .. today.",
    "Wait .. match mood | first > then .. later.",
    "It is .. match mood > or | not .. today.",
  ])("a break that is not part of an arrow ends the line the set is looked for in: %s", (line) => {
    expect(bracketDiagnostics(scene(line))).toEqual([]);
  });

  test("struck text of more than one word before a bar is prose, not a value", () => {
    expect(bracketDiagnostics(scene("Wait .. match -a b | x .. now."))).toEqual([]);
  });

  test("two bare sets on one line are each reported", () => {
    const line = "It is .. match mood|happy=>a|other=>b .. and .. plural n|one=>x|other=>y .. today.";
    expect(bracketDiagnostics(scene(line)).map((d) => d.marked)).toEqual(["mood", "n"]);
  });
});
