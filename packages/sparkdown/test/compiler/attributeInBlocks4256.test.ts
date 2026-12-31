import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { reportText } from "../reportText";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

type Place = [name: string, open: string[], close: string[]];

const SCENE: Place = ["a scene", [], []];

const PLACES: Place[] = [
  ["an `if`", ["if true then"], ["end"]],
  ["an `if` before its `else`", ["if true then"], ["else", "  No.", "end"]],
  ["an `elseif` before the next one", ["if false then", "  No.", "elseif true then"], ["elseif true then", "  No.", "end"]],
  ["an `else`", ["if false then", "  No.", "else"], ["end"]],
  ["a `do` block", ["do"], ["end"]],
  ["a `for`", ["for i = 1, 1 do"], ["end"]],
  ["a `while`", ["local go = true", "while go do", "  & go = false"], ["end"]],
  ["a `repeat`", ["repeat"], ["until true"]],
  ["a `choose` before its options", ["choose"], ["  + [Go]", "end"]],
  ["an option of a `choose`", ["choose", "  + [Go]"], ["  * [No]", "    No.", "end"]],
  ["a `choose`'s `then`", ["choose", "  + [Go]", "then"], ["end"]],
  ["an option of a `queue`", ["queue", "  |"], ["  | No.", "end"]],
  ["an option of a `match`", ["match 1", "  | 1 =>"], ["  | 2 => No.", "end"]],
  ["an `if` in a `do` block", ["do", "  if true then"], ["  end", "end"]],
];

const scene = (lines: readonly string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");
const inside = ([, open, close]: Place, body: readonly string[]) => scene([...open, ...body.map((line) => `    ${line}`), ...close]);

function play(text: string, context: RecordingContext) {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  let output = story.ContinueMaximally();
  if (story.currentChoices.length > 0) {
    story.ChooseChoiceIndex(0);
    output += story.ContinueMaximally();
  }
  return { errors: errorMessages, output: output.split("\n").filter(Boolean) };
}

function errorsOf(text: string): string[] {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((diagnostic) => diagnostic.severity === 1)
    .map(reportText)
    .sort();
}

const VALUE = "Value {f()}.";
const plays = (...output: string[]) => ({ errors: [], output });

describe("an attribute line in a block is read as an attribute (I-4256)", () => {
  test.for(PLACES)("%s declares the function", (place, context) => {
    expect(play(inside(place, ["@native local function f() return 7 end", VALUE]), context)).toEqual(plays("Value 7."));
  });

  test.for<[string, string[]]>([
    ["the function on the next line", ["@native", "local function f() return 7 end", VALUE]],
    ["a blank line before the function", ["@native", "", "local function f() return 7 end", VALUE]],
    ["two attributes on a line", ["@native @checked local function f() return 7 end", VALUE]],
    ["two attributes on two lines", ["@native", "@checked", "local function f() return 7 end", VALUE]],
    ["an attribute in brackets", ["@[native] local function f() return 7 end", VALUE]],
    ["a comment before the function", ["@native --[[ why ]] local function f() return 7 end", VALUE]],
    ["a comment line before the function", ["@native -- at the end", "-- why", "local function f() return 7 end", VALUE]],
    ["a function after a `;`", ["local a = 7; @native local function f() return a end", VALUE]],
    ["an `&` line", ["& @native local function f() return 7 end", VALUE]],
    [
      "a body that holds blocks",
      ["@native local function f()", "  local n = 1", "  for i = 1, 3 do", "    if i > 1 then", "      n = n + i + 0.5", "    end", "  end", "  return n + 0", "end", "Value {f() - 0}."],
    ],
  ])("%s", ([, body], context) => {
    expect(play(inside(PLACES[4]!, body), context)).toEqual(plays("Value 7."));
  });

  test("the bar of an option is followed by the attribute", (context) => {
    const text = scene(["queue", "  | @native local function f() return 7 end", `    ${VALUE}`, "  | No.", "end"]);
    expect(play(text, context)).toEqual(plays("Value 7."));
  });

  test("the function is the last statement before what ends each block", (context) => {
    const last = (place: Place) => [...place[1], "    Hi.", "    @native local function f()", "      return 7", "    end", ...place[2]];
    const places = PLACES.filter(([name]) => !/choose|while/.test(name));
    expect(play(scene([...places.flatMap(last), "Bye."]), context)).toEqual(plays(...places.map(() => "Hi."), "Bye."));
  });

  test.each<[string, string[]]>([
    ["a local that is no function", ["@native local x = 1", "Hi."]],
    ["a store", ["@native store x = 1", "Hi."]],
    ["a const", ["@native const x = 1", "Hi."]],
    ["no function", ["@native", "Hi."]],
    ["an unknown attribute", ["@bogus local function f() return 7 end", "Hi."]],
    ["a sentence", ["@alice said hello.", "Hi."]],
  ])("%s is reported as directly in a scene", (_, body) => {
    const errors = errorsOf(inside(SCENE, body));
    expect(errors.join()).toMatch(/attribute/);
    expect(PLACES.map((place) => [place[0], errorsOf(inside(place, body))])).toEqual(PLACES.map(([name]) => [name, errors]));
  });
});

describe("story lines with an `@` keep their reading in a block (I-4256)", () => {
  const WRITES = [
    "@HERO: Hi.",
    "@HERO : Hi.",
    "@ HERO: Hi.",
    "@ MAIN HERO: Hi.",
    "@hud.panel: Hi.",
    "@HERO#left: Hi.",
    "@HERO-2: Hi.",
    "@HÉRO: Hi.",
    "@native: Hi.",
    "@checked : Hi.",
    "@native: @native Hi.",
  ];

  test("a line that writes to a target", () => {
    const targets = (text: string) => [...stripAnsi(dumpTree(text)).matchAll(/WriteTarget[^:\n]*: "([^"]*)"/g)].map(([, target]) => target!.trim());
    const expected = targets(inside(SCENE, WRITES));
    expect(new Set(expected)).toEqual(new Set(["HERO", "MAIN HERO", "hud.panel", "HERO#left", "HERO-2", "HÉRO", "native", "checked"]));
    for (const place of [SCENE, ...PLACES]) {
      const text = inside(place, WRITES);
      expect([place[0], targets(text), errorsOf(text)]).toEqual([place[0], expected, []]);
    }
  });

  test.for([SCENE, PLACES[4]!, PLACES[9]!, PLACES[11]!])("%s plays its writes and its text", (place, context) => {
    const body = ["@HERO: One.", "@native: Two.", "@HERO:", "  Three.", "Mail me @ home, or @native later.", "\\@native is text.", "@ home we eat."];
    const { errors, output } = play(inside(place, body), context);
    expect(errors).toEqual([]);
    expect(output).toEqual(["One.", "Two.", "Three.", "Mail me @ home, or @native later.", "@native is text.", "@ home we eat."]);
  });
});

test("both grammar engines read an attribute and a write alike in every place", async () => {
  const body = ["@native", "@checked local function f() return 7 end", VALUE, "@HERO#left: Hi.", "@native: Hi."];
  for (const place of [SCENE, ...PLACES]) {
    const text = inside(place, body);
    const { source, divergences } = await compareEnginesFull(text);
    expect(divergences.length, `${place[0]}\n${formatDivergences(source, divergences)}`).toBe(0);
  }
});
