import { describe, expect, test } from "vitest";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { run } from "../program/programScopes";
import { programListing } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";

const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);

type Around = (lines: readonly string[]) => string[];

const NEVER = ["  + Never {a}", "    Never {a}."];

const IF: Around = (lines) => ["if true then", ...indented(lines), "end"];

const ARMS: [name: string, around: Around, inIf?: Around][] = [
  ["a `cycle`", (lines) => ["cycle", "|", ...indented(lines), "| Other.", "end"]],
  ["a `queue`", (lines) => ["queue", `| ${lines[0]}`, ...indented(lines.slice(1)), "end"]],
  ["a `match`", (lines) => ["match 1", "| 1 =>", ...indented(lines), "| other => Other.", "end"]],
  [
    "a second arm, after an arm with an option",
    (lines) => ["match 2", "| 1 =>", "  & local a = 8", ...NEVER, "| 2 =>", ...indented(lines), "end"],
    (lines) => ["if false then", "  & local a = 8", ...NEVER, "elseif true then", ...indented(lines), "end"],
  ],
  ["an arm in an arm", (lines) => ["cycle", "|", "  & local z = 1", "  match 1", "  | 1 =>", ...indented(lines, 4), "  end", "end"]],
  ["an arm in an `if`", (lines) => IF(["& local z = 1", "cycle", "|", ...indented(lines), "end"])],
  ["an `if` in an arm", (lines) => ["cycle", "|", "  & local z = 1", ...indented(IF(lines)), "end"]],
];

interface Menu {
  name: string;
  held: string[];
  top?: string[];
  above?: string[];
  beside?: string[];
  below?: string[];
}

const READ = "{tostring(a)} {tostring(b)}";

const MENUS: Menu[] = [
  { name: "an option's text and body", held: ["& local a = 1", `+ Held ${READ}`, `  Picked ${READ}.`, `  Again ${READ}.`] },
  { name: "a closure in an option's body", held: ["& local a = 1", "+ Held", "  & local f = function() a = a + 1; return a end", `  Picked {f()} ${READ}.`] },
  { name: "a condition of an option", held: ["& local a = 1", `+ if a == 1 then Held ${READ}`, `  Picked ${READ}.`, `+ if a == 5 then Hidden`, "  Hidden."] },
  { name: "two options", held: ["& local a = 1", `+ Held ${READ}`, `  Picked ${READ}.`, `+ More ${READ}`, `  Took ${READ}.`] },
  { name: "a local in an option's body", held: ["+ Held", "  & local a = 1", `  Picked ${READ}.`, `+ More ${READ}`, `  Took ${READ}.`] },
  { name: "a local between two options", held: ["& local a = 1", "+ Held", `  Picked ${READ}.`, "if true then", `  + Inner ${READ}`, `    Inner ${READ}.`, "end", `+ More ${READ}`, `  Took ${READ}.`] },
  { name: "a local of the scene with the name", above: ["& local a = 3"], held: ["& local a = 1", `+ Held ${READ}`, `  Picked ${READ}.`] },
  { name: "what follows in the `choose`", held: ["& local a = 1", `+ Held ${READ}`, `  Picked ${READ}.`], beside: [`+ Beside ${READ}`, `  Beside ${READ}.`] },
  { name: "a `then` clause", held: ["& local a = 1", "+ Held", `  Picked ${READ}.`], beside: ["then", `  Then ${READ}.`] },
  { name: "an assignment in an option's body", held: ["& local a = 1", "+ Held", "  & a = a + 1", `  Picked ${READ}.`] },
  { name: "an option that has a label", held: ["& local a = 1", `+ (held) Held ${READ}`, `  Picked ${READ}.`, "  if held < 3 then", "    -> held", "  end"] },
  {
    name: "a label in an option's body",
    top: ["store passes = 0"],
    held: ["& local a = 1", "+ Held", "  label again", "  & passes = passes + 1", `  Picked {passes} ${READ}.`, "  if passes < 3 then", "    -> again", "  end"],
  },
  { name: "a divert out of an option", held: ["& local a = 1", "+ Held", `  Picked ${READ}.`, "  -> aside"], below: ["scene aside", "  Aside.", "end"] },
  { name: "a name nothing else has", held: ["& local own = 1", "+ Held {own}", "  Picked {own}."], beside: ["+ Beside {tostring(own)}", "  Beside."] },
];

const SHADOWS: [name: string, top: string[], above: string[]][] = [
  ["a store has the name", ["store a = 5"], []],
  ["a local of the scene has the name", [], ["& local a = 6"]],
];

const FOLLOWS = ["& local below = function() return a end", `After ${READ} {tostring(below())}.`];

const scriptOf = ({ top = [], above = [], held, beside = [], below = [] }: Menu, [, stores, locals]: (typeof SHADOWS)[number], around: Around) =>
  textOf([
    ...stores,
    ...top,
    "scene start",
    ...indented(["& local b = 7", ...locals, ...above, "choose", ...indented([...around(held), ...beside]), "end", ...FOLLOWS]),
    "end",
    ...below,
  ]);

const messagesOf = (text: string) => (compileScript(text).program.diagnostics?.[MAIN_URI] ?? []).map(({ message }) => (typeof message === "string" ? message : message.value));

const playsOf = (text: string) => {
  const menu = run(text).menus[0] ?? [];
  return { messages: messagesOf(text), menu, plays: menu.map((_, pick) => run(text, [pick])) };
};

const checkedNames = async (text: string) => {
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const { program } = await compileTyped(compiler, MAIN_URI);
  const lines = text.split("\n");
  return (program.diagnostics?.[MAIN_URI] ?? []).map(
    ({ range, message }) => `${lines[range.start.line]!.trim()}: ${typeof message === "string" ? message : message.value}`,
  );
};

describe("an option in a story alternator's arm that declares a local (I-4242)", () => {
  const cases = MENUS.flatMap((menu) => SHADOWS.map((shadow) => [`${menu.name}, where ${shadow[0]}`, menu, shadow] as const));

  test.each(cases)("plays as in an `if`: %s", (_name, menu, shadow) => {
    const inIf = playsOf(scriptOf(menu, shadow, IF));
    expect(inIf.messages).toEqual([]);
    expect(inIf.menu.length).toBeGreaterThan(0);
    for (const [name, around, alike] of ARMS) {
      const expected = alike ? playsOf(scriptOf(menu, shadow, alike)) : inIf;
      expect({ name, ...playsOf(scriptOf(menu, shadow, around)) }).toEqual({ name, ...expected });
    }
  });

  test("reads the arm's local in the option, and the name's own value after the `choose`", () => {
    const { menu, plays } = playsOf(scriptOf(MENUS[0]!, SHADOWS[0]!, ARMS[0]![1]));
    expect(menu).toEqual(["Held 1 7"]);
    expect(plays[0]!.beats).toEqual(["Held 1 7", "Picked 1 7.", "Again 1 7.", "After 5 7 5."]);
  });

  test.each(MENUS.map((menu) => [menu.name, menu] as const))("is checked as in an `if`: %s", async (_name, menu) => {
    const nothing: (typeof SHADOWS)[number] = ["nothing has the name", [], []];
    const inIf = await checkedNames(scriptOf(menu, nothing, IF));
    for (const [name, around, alike] of ARMS) {
      const expected = alike ? await checkedNames(scriptOf(menu, nothing, alike)) : inIf;
      expect([name, ...(await checkedNames(scriptOf(menu, nothing, around)))]).toEqual([name, ...expected]);
    }
  }, 120_000);

  const EDITS: [name: string, before: string, after: string][] = [
    ["removes the arm's local", "& local a = 1", "& a = 1"],
    ["renames the arm's local", "& local a = 1", "& local c = 1"],
    ["changes a line of the option", "Picked ", "Chosen "],
    ["changes the option", "+ Held ", "+ Holding "],
    ["makes the option a line", "+ More", "More"],
  ];

  test.each(EDITS)("an edit that %s agrees with a cold compile, and so does taking it back", (_name, before, after) => {
    const text = scriptOf(MENUS[3]!, SHADOWS[0]!, ARMS[0]![1]);
    const session = programSession(text);
    const agrees = () => {
      const cold = compileScript(session.text).program;
      expect(programListing(session.program.chunks!)).toEqual(programListing(cold.chunks!));
      expect(session.program.diagnostics).toEqual(cold.diagnostics);
    };
    session.edit(before, after);
    agrees();
    session.edit(after, before);
    agrees();
    expect(session.text).toBe(text);
  });
});
