import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

const open = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ],
  } as any);
  return compiler;
};

const reported = (compiler: SparkdownCompiler, text: string) => {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map(({ code, data, message, range, severity }) => ({
    severity,
    message: reportText({ code, message, data }),
    line: range.start.line,
    endLine: range.end.line,
    text: lines[range.start.line]!.slice(range.start.character, range.end.character),
  }));
};

const cold = (text: string) => reported(open(text), text);

const afterEdits = (text: string, line: number) => {
  const lines = text.split("\n");
  const written = lines[line]!;
  const indent = written.length - written.trimStart().length;
  const start = [...lines.slice(0, line), " ".repeat(indent) + "Text.", ...lines.slice(line + 1)];
  const compiler = open(start.join("\n"));
  compiler.compile({ textDocument: { uri: URI } });
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [
      {
        range: { start: { line, character: 0 }, end: { line, character: start[line]!.length } },
        text: written,
      },
    ],
  } as any);
  compiler.compile({ textDocument: { uri: URI } });
  compiler.updateDocument({
    textDocument: { uri: URI, version: 3 },
    contentChanges: [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        text: "scene first\n  Added.\nend\n",
      },
    ],
  } as any);
  return reported(compiler, `scene first\n  Added.\nend\n${text}`).map((d) => ({
    ...d,
    line: d.line - 3,
    endLine: d.endLine - 3,
  }));
};

const TARGETS = [
  "scene pair(a, b)",
  "  Pair {a}.",
  "  ->->",
  "end",
  "scene plain",
  "  Plain.",
  "  ->->",
  "end",
  "",
];

const onStoryLine = (line: string) => ["scene start", `  ${line}`, "end", ...TARGETS].join("\n");
const STORY_LINE = 1;

const onChoiceLine = (line: string) =>
  ["scene start", "  choose", `    ${line}`, "      Body.", "  then", "    After.", "  end", "end", ...TARGETS].join("\n");
const CHOICE_LINE = 2;

const onArmOfBlock = (line: string) =>
  ["scene start", "  queue", "    | One.", `    ${line}`, "    | Three.", "  end", "end", ...TARGETS].join("\n");
const ARM_LINE = 3;

const QUEUE_ARM_LINE = 3;

const place = (line: string) =>
  line.startsWith("queue\n")
    ? { text: onStoryLine(line), at: QUEUE_ARM_LINE }
    : line.startsWith("|")
    ? { text: onArmOfBlock(line), at: ARM_LINE }
    : line.startsWith("+") || line.startsWith("*")
    ? { text: onChoiceLine(line), at: CHOICE_LINE }
    : { text: onStoryLine(line), at: STORY_LINE };

const expectReports = (line: string, reports: { message: string; text: string }[]) => {
  const { text, at } = place(line);
  const expected = reports.map((r) => ({ ...r, severity: 1, line: at, endLine: at }));
  expect(cold(text)).toEqual(expected);
  expect(afterEdits(text, at)).toEqual(expected);
};

const TOO_FEW = "Divert to `pair` requires 2 arguments, but only got 1";
const NONE_PASSED = "Divert to `pair` requires 2 arguments, but there weren't any passed to it";
const TOO_MANY = "Divert to `pair` requires 2 arguments, but got 3";
const TAKES_NONE = "Divert to `plain` requires 0 arguments, but got 1";

describe("a divert's argument errors are reported on the divert", () => {
  test.each([
    ["-> pair(1)", "-> pair(1)", TOO_FEW],
    ["-> pair", "-> pair", NONE_PASSED],
    ["-> pair(1, 2, 3)", "-> pair(1, 2, 3)", TOO_MANY],
    ["-> plain(1)", "-> plain(1)", TAKES_NONE],
    ["Go -> pair(1)", "-> pair(1)", TOO_FEW],
    ["Go -> pair(1, 2, 3)", "-> pair(1, 2, 3)", TOO_MANY],
    ["Go -> plain(1)", "-> plain(1)", TAKES_NONE],
    ["+ [Go -> pair(1)]", "-> pair(1)", TOO_FEW],
    ["+ [Go] -> pair(1)", "-> pair(1)", TOO_FEW],
    ["+ Go -> pair(1, 2, 3)", "-> pair(1, 2, 3)", TOO_MANY],
    ["+ [Go -> plain(1)]", "-> plain(1)", TAKES_NONE],
    ["-> pair(1) ->", "-> pair(1)", TOO_FEW],
    ["-> pair(1, 2, 3) ->", "-> pair(1, 2, 3)", TOO_MANY],
    ["-> plain(1) ->", "-> plain(1)", TAKES_NONE],
    ["-> plain -> pair(1) ->", "-> pair(1)", TOO_FEW],
    ["->-> pair(1)", "->-> pair(1)", TOO_FEW],
    ["<- pair(1)", "<- pair(1)", TOO_FEW],
  ])("%j", (line, text, message) => {
    expectReports(line, [{ message, text }]);
  });
});

describe("text after a divert's target is reported on that text", () => {
  test.each([
    ["-> plain oops", "oops"],
    ["-> plain() oops", "oops"],
    ["-> plain > After", "> After"],
    ["-> plain oops -- note", "oops"],
    ["-> plain ! oops -- note", "! oops"],
    ["-> plain ! oops # tag", "! oops"],
    ["-> plain oops /* note */ more", "oops /* note */ more"],
    ["-> plain ] oops", "] oops"],
    ["-> load plain oops", "oops"],
    ["-> plain load plain", "load plain"],
    ["Go -> plain oops", "oops"],
    ["Go -> plain ! oops", "! oops"],
    ["-> plain -> plain oops", "oops"],
    ["->-> plain oops", "oops"],
    ["->-> plain -> plain", "-> plain"],
    ["<- plain oops", "oops"],
    ["<- plain ! oops", "! oops"],
    ["<- plain oops -- note", "oops"],
    ["<- plain -> plain", "-> plain"],
    ["+ Go -> plain oops", "oops"],
    ["+ [Go] -> plain oops", "oops"],
    ["+ [Go -> plain] oops", "oops"],
    ["+ [Go -> plain] -> plain", "-> plain"],
    ["+ [Go -> plain oops]", "oops"],
    ["+ [Go -> plain] ! oops -- note", "! oops"],
  ])("%j", (line, text) => {
    expectReports(line, [
      { message: coded("text-after-divert-target", { text }), text },
    ]);
  });

  test.each([
    ["->-> > After", "> After"],
    ["-> plain -> ! oops", "! oops"],
    ["-> ! oops", "! oops"],
    ["Go -> ! oops", "! oops"],
    ["+ [Go] -> ! oops", "! oops"],
    ["* -> ! oops", "! oops"],
    ["<- ! oops", "! oops"],
  ])("%j has the text after an arrow with no target", (line, text) => {
    expectReports(line, [
      { message: coded("text-after-divert-arrow", { text }), text },
    ]);
  });

  test("an argument list left open marks its divert up to the line's end", () => {
    const { text, at } = place("-> pair(1");
    expect(cold(text)).toContainEqual({
      severity: 1,
      message: TOO_FEW,
      line: at,
      endLine: at,
      text: "-> pair(1",
    });
  });

  test("an argument error and the text after the target are both reported", () => {
    const { text } = place("-> pair(1) oops");
    expect(cold(text).map((d) => d.text).sort()).toEqual(["-> pair(1)", "oops"]);
  });
});

const ARM_FORMS = (arm: string) => [
  `| ${arm}`,
  `queue\n  | One.\n  | ${arm}\n  | Three.\nend`,
  ...(arm.includes("//") ? [] : [`Go .. queue|One.|${arm}|Three. .. on.`]),
];

describe("text after the target of a divert in an alternator's arm is reported on that text", () => {
  test.each(
    [
      ["-> plain !oops", "!oops"],
      ["-> plain ! oops", "! oops"],
      ["-> plain oops", "oops"],
      ["-> plain -> plain !oops", "!oops"],
      ["-> plain -> plain oops", "oops"],
      ["->-> plain !oops", "!oops"],
      ["-> plain !oops -- note", "!oops"],
      ["-> plain !oops // note", "!oops"],
      ["-> plain !oops /* note */", "!oops"],
      ["-> plain /* note */ !oops", "!oops"],
      ["-> plain oops -- note", "oops"],
    ].flatMap(([arm, text]) => ARM_FORMS(arm!).map((line) => [line, text!] as const)),
  )("%j", (line, text) => {
    expectReports(line, [
      { message: coded("text-after-divert-target", { text }), text },
    ]);
  });

  test.each(ARM_FORMS("-> pair(1)"))("%j has its argument error on the divert", (line) => {
    expectReports(line, [{ message: TOO_FEW, text: "-> pair(1)" }]);
  });

  test.each(ARM_FORMS("-> ! oops"))("%j has the text after its arrow", (line) => {
    expectReports(line, [
      { message: coded("text-after-divert-arrow", { text: "! oops" }), text: "! oops" },
    ]);
  });

  test.each(
    [
      "-> plain",
      "-> plain ->",
      "-> load plain",
      "-> plain # tag",
      "-> plain -- note",
      "-> plain // note",
      "-> plain /* note */",
      "-> plain -> plain -- note",
      "-> plain -> plain // note",
      "-> plain -> plain /* note */",
    ].flatMap(ARM_FORMS),
  )("%j reports nothing", (line) => {
    expectReports(line, []);
  });
});

describe("what may follow a divert's target is not reported", () => {
  test.each([
    "-> plain -- note",
    "-> plain // note",
    "-> plain /* note */",
    "-> plain # tag",
    "-> load plain",
    "-> plain ->",
    "-> pair(1, 2) ->",
    "->-> plain -- note",
    "-> plain -> plain -- note",
    "Go -> plain -- note",
    "Go -> plain # tag",
    "Go -> load plain",
    "+ [Go -> plain]",
    "+ [Go -> plain -> plain]",
    "+ [Go -> plain] -- note",
    "+ [Go -> plain] // note",
    "+ [Go -> plain] # tag",
    "+ [Go] -> plain -- note",
    "+ [Go] -> plain # tag",
    "+ [Go] -> load plain",
    "+ -> plain",
    "* ->",
    "* -> -- note",
    "<- plain",
    "<- plain -- note",
    "<- plain // note",
    "<- plain /* note */",
    "<- plain # tag",
    "<- load plain",
  ])("%j", (line) => {
    expectReports(line, []);
  });
});

test("text after a front matter's closing line is reported where it stands", () => {
  const text = ["---", "title: A", "---oops", "scene start", "  Hi.", "end", ""].join("\n");
  expect(cold(text)).toEqual([
    {
      severity: 1,
      message: coded("top-level-statement"),
      line: 2,
      endLine: 2,
      text: "oops",
    },
  ]);
});
