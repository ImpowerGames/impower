import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { coded, reportText } from "../reportText";
import { GUIDE_DIR, guideExamples } from "./guideExamples";

const CHAPTER = "Comments.md";
const MAIN = "file:///project/main.sd";
const UTIL = "file:///project/util.sdm";

function compile(text: string, uri = MAIN) {
  const luau = uri === UTIL;
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: luau ? "util" : "main",
        ext: luau ? "sdm" : "sd",
        version: 1,
        languageId: "sparkdown",
        text,
      },
    ],
  } as any);
  const { program } = compiler.compile({ textDocument: { uri } });
  const diagnostics = (program.diagnostics?.[uri] ?? []).map(
    (d) =>
      `${d.range.start.line + 1}: [${d.severity}] ${reportText(d)}`,
  );
  return { program, diagnostics };
}

function shownLines(program: ReturnType<typeof compile>["program"]): string[] {
  const story = testStory(program.chunks!);
  const shown: string[] = [];
  while (story.canContinue) {
    const text = story.Continue() ?? "";
    if (text.trim() !== "") shown.push(text.replace(/\n$/, ""));
  }
  return shown;
}

const EXAMPLES: { teaches: string; holds: string; shown: string[]; declared?: Record<string, unknown> }[] = [
  {
    teaches: "a comment in each place",
    holds: "title: The Fare //",
    shown: ["You have 2 tickets.", "The door is locked.", "I have the key."],
    declared: { character: { RAFFLES: { name: "Raffles" } } },
  },
  {
    teaches: "interface bodies",
    holds: "ticket_office {",
    shown: [],
    declared: {
      layout: { ticket_office: { box: { text: "Tickets" } } },
      component: { coin_badge: { text: "1" } },
    },
  },
  {
    teaches: "slashes that are shown",
    holds: "Or open",
    shown: ["Read http://example.com/fares first.", "Or open http://example.com/fares.", "She stopped -- and turned."],
  },
];

describe("the Comments guide chapter (#3153, I-4662)", { timeout: 600000 }, () => {
  const chapter = readFileSync(join(GUIDE_DIR, CHAPTER), "utf8").replaceAll("\r\n", "\n");
  const examples = guideExamples(CHAPTER);

  test("is listed in the guide's README.md", () => {
    expect(readFileSync(join(GUIDE_DIR, "README.md"), "utf8")).toContain("](./Comments.md)");
  });

  test("every example is one this test describes", () => {
    expect(examples).toHaveLength(EXAMPLES.length);
    examples.forEach(({ code }, i) => expect(code.includes(EXAMPLES[i]!.holds), code).toBe(true));
  });

  test.each(EXAMPLES.map((example, i) => [example.teaches, example, i] as const))(
    "%s: nothing is reported and no comment is shown",
    (_, { shown, declared }, i) => {
      const { program, diagnostics } = compile(examples[i]!.code);
      expect(diagnostics).toEqual(shown.length > 0 ? [] : [`1: [1] ${coded("no-start-scene")}`]);
      expect(shownLines(program)).toEqual(shown);
      if (declared) {
        expect(program.context).toMatchObject(declared);
      }
      expect(JSON.stringify(program.context ?? {})).not.toMatch(/\bnote:/);
    },
  );

  test("the `.sdm` example reports nothing", () => {
    const [, code] = /```luau\n([\s\S]*?)```/.exec(chapter)!;
    expect(code).toContain("/* note");
    expect(compile(code!, UTIL).diagnostics).toEqual([]);
  });

  const inScene = (...body: string[]) =>
    ["store x = 2", "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");

  test.each([
    ["`//` after `then`, `else` and `end`", ["if x > 5 then // note", "  One.", "else // note", "  Two.", "end // note"], ["Two."]],
    ["`/* */` after `then` and `end`", ["if x > 1 then /* note */", "  One.", "end /* note */"], ["One."]],
    ["`//` after `choose`", ["One.", "choose // note", "  * Two // note", "    Three.", "end"], ["One."]],
    ["a block commented out line by line", ["// if x > 5 then", "One.", "// end", "Two."], ["One.", "Two."]],
    ["`//` after `do`", ["for i = 1, 2 do // note", "  Line {i}.", "end"], ["Line 1.", "Line 2."]],
    ["`//` without a space", ["One. //note"], ["One."]],
    ["a link", ["See http://example.com now."], ["See http:"]],
    ["`/* */` in an interpolation", ["Half is {x \\ 2 /* note */}."], ["Half is 1."]],
  ])("%s shows what the chapter says", (_, body, shown) => {
    const { program, diagnostics } = compile(inScene(...body));
    expect(diagnostics).toEqual([]);
    expect(shownLines(program)).toEqual(shown);
  });
});
