import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { NO_START_SCENE_MESSAGE } from "../../src/compiler/diagnostics/compilerDiagnostics";
import { testCompiler, testStory } from "../engineUnderTest";
import { GUIDE_DIR, guideExamples } from "./guideExamples";

const CHAPTER = "Comments.md";
const MAIN = "file:///project/main.sd";
const UTIL = "file:///project/util.luau";

function compile(text: string, uri = MAIN) {
  const luau = uri === UTIL;
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: luau ? "util" : "main",
        ext: luau ? "luau" : "sd",
        version: 1,
        languageId: "sparkdown",
        text,
      },
    ],
  } as any);
  const { program } = compiler.compile({ textDocument: { uri } });
  const diagnostics = (program.diagnostics?.[uri] ?? []).map(
    (d) =>
      `${d.range.start.line + 1}: [${d.severity}] ${typeof d.message === "string" ? d.message : d.message.value}`,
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
    teaches: "`//` and `/* */` in the story",
    holds: "define character.RAFFLES {\n  name",
    shown: ["The stairs creak.", "Mind your head.", "The door is locked.", "I have the key."],
  },
  {
    teaches: "`--` in the story is a dash",
    holds: "scene start",
    shown: ["-- I never said that.", "She stopped -- and turned."],
  },
  {
    teaches: "statements on a story line",
    holds: "store coins = 1 ",
    shown: ["You have 3 coins."],
  },
  {
    teaches: "lines that open and close a block",
    holds: "store coins = 5\n",
    shown: ["You board the train.", "The whistle blows."],
  },
  {
    teaches: "first lines of scenes, functions and defines",
    holds: "define character.raffles { --",
    shown: ["The fare is 3 coins."],
    declared: { character: { raffles: { name: "Raffles" } } },
  },
  {
    teaches: "Luau code",
    holds: "define character.bunny",
    shown: ["Both tickets cost 6 coins."],
    declared: { character: { bunny: { name: "Bunny" } } },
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
];

describe("the Comments guide chapter (#3153)", { timeout: 600000 }, () => {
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
      expect(diagnostics).toEqual(shown.length > 0 ? [] : [`1: [1] ${NO_START_SCENE_MESSAGE}`]);
      expect(shownLines(program)).toEqual(shown);
      if (declared) {
        expect(program.context).toMatchObject(declared);
      }
      expect(JSON.stringify(program.context ?? {})).not.toMatch(/\bnote:/);
    },
  );

  test("the `.luau` example reports nothing", () => {
    const [, code] = /```luau\n([\s\S]*?)```/.exec(chapter)!;
    expect(code).toContain("--[[ note");
    expect(compile(code!, UTIL).diagnostics).toEqual([]);
  });

  const inLayout = (...body: string[]) =>
    ["store coins = 4", "layout hud {", ...body.map((line) => `  ${line}`), "}", "scene start", "  {coins}", "end", ""].join("\n");

  test.each([
    ["a division in a condition", ["if coins // 2 > 1 then", '  text "Hi"', "end"]],
    ["a division in a prop's braces", ["row #child_gap={coins // 2} {", '  text "Hi"', "}"]],
    ["a link in a value", ["image #src=https://example.com/a.png"]],
    ["`--[[ ]]` before a block's `{`", ["row #child_gap=16 --[[ note ]] {", '  text "Hi"', "}"]],
  ])("in an interface body, %s reports nothing", (_, body) => {
    expect(compile(inLayout(...body)).diagnostics).toEqual([]);
  });

  test.each([
    ["`//` on a line of its own", ["// note", 'text "Hi"'], 3],
    ["`//` after an entry", ['text "Hi" // note'], 3],
    ["`//` before a block's `{`", ["row #child_gap=16 // 2 {", '  text "Hi"', "}"], 3],
  ])("in an interface body, %s is reported", (_, body, line) => {
    const { diagnostics } = compile(inLayout(...body));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain(`${line}: [1] \`//\` is not read here.`);
  });

  const inScene = (...body: string[]) =>
    ["store x = 2", "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");

  test.each([
    ["`//` after `then`, `else` and `end`", ["if x > 5 then // note", "  One.", "else // note", "  Two.", "end // note"], ["Two."]],
    ["`//` after `choose`", ["One.", "choose // note", "  * Two // note", "    Three.", "end"], ["One."]],
    ["a block commented out line by line", ["// if x > 5 then", "One.", "// end", "Two."], ["One.", "Two."]],
    ["`//` after `do`", ["for i = 1, 2 do // note", "  Line {i}.", "end"], ["Line 1.", "Line 2."]],
    ["`//` without a space", ["One. //note"], ["One. //note"]],
    ["a link", ["See http://example.com now."], ["See http://example.com now."]],
    ["`--[[ ]]` in an interpolation", ["Half is {x --[[ note ]]}."], ["Half is 2."]],
  ])("%s shows what the chapter says", (_, body, shown) => {
    const { program, diagnostics } = compile(inScene(...body));
    expect(diagnostics).toEqual([]);
    expect(shownLines(program)).toEqual(shown);
  });

  test.each([
    ["`--` after `then`", ["if x > 1 then -- note", "  One.", "end"], "3:"],
    ["`/* */` after `end`", ["if x > 1 then", "  One.", "end /* note */"], "5:"],
  ])("%s is an error, as the chapter says", (_, body, line) => {
    const { diagnostics } = compile(inScene(...body));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain(line);
    expect(diagnostics[0]).toContain("Write it as `// note`.");
  });
});
