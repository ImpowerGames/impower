import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { play, run, silence } from "../program/programScopes";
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
  isQuietBelow?: boolean;
  top?: string[];
  above?: string[];
  beside?: string[];
  below?: string[];
}

const READ = "{tostring(a)} {tostring(b)}";

const MENUS: Menu[] = [
  { name: "an option's text and body", held: ["& local a = 1", `+ Held ${READ}`, `  Picked ${READ}.`, `  Again ${READ}.`] },
  { name: "a closure in an option's body", isQuietBelow: true, held: ["& local a = 1", "+ Held", "  & local f = function() a = a + 1; return a end", `  Picked {f()} ${READ}.`] },
  { name: "a condition around an option", held: ["& local a = 1", "if a == 1 then", `  + Held ${READ}`, `    Picked ${READ}.`, "end", "if a == 5 then", "  + Hidden", "    Hidden.", "end"] },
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
    const asIf = async (around: Around) => (await checkedNames(scriptOf(menu, nothing, around))).filter((line) => !menu.isQuietBelow || !line.startsWith("After "));
    const inIf = await asIf(IF);
    for (const [name, around, alike] of ARMS) {
      const expected = alike ? await asIf(alike) : inIf;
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

describe("adding and removing `local` at each place of a story alternator's arm (I-4242)", () => {
  const PLACES = [0, 1, 2, 3, 4, 5, 6, 7];
  const assigns = (place: number) => `& a = 1${place}`;
  const FORMS: [name: string, off: (place: number) => string, on: (place: number) => string][] = [
    ["`local`", assigns, (place) => `& local a = 1${place}`],
    ["`local function`", assigns, (place) => `& local function g${place}() return 1 end`],
  ];

  const FIRST = [
    assigns(0),
    "+ Held {a}",
    `  ${assigns(1)}`,
    "  if a > 0 then",
    `    ${assigns(2)}`,
    "    Nested {a}.",
    "  end",
    "  cycle",
    "  |",
    `    ${assigns(3)}`,
    "    Turned {a}.",
    "  end",
    "  Picked {a}.",
    "if a > 0 then",
    "  + Inner {a}",
    `    ${assigns(4)}`,
    "    Inner {a}.",
    "end",
    "+ More {a}",
    `  ${assigns(5)}`,
    "  choose",
    "    + Deep {a}",
    `      ${assigns(6)}`,
    "      Deep {a}.",
    "  end",
    "  Took {a}.",
  ];
  const SECOND = ["+ Other {a}", `  ${assigns(7)}`, "  Other {a}."];
  const LINES = FIRST.filter((line) => !line.includes("+ ") && line.trim() !== "choose");

  const KINDS: [name: string, head: string, first: string, second: string][] = [
    ["match", "match 1", "| 1 =>", "| other =>"],
    ["cycle", "cycle", "|", "|"],
    ["queue", "queue", "|", "|"],
  ];

  const HOLDERS: [name: string, around: Around][] = [
    ["an `if`", IF],
    ["an `else`", (lines) => ["if false then", "  Never.", "else", ...indented(lines), "end"]],
    ["a `do` block", (lines) => ["do", ...indented(lines), "end"]],
    ["a `for` loop", (lines) => ["for i = 1, 1 do", ...indented(lines), "end"]],
    ["a `while` loop", (lines) => ["& local once = true", "while once do", "  & once = false", ...indented(lines), "end"]],
    ["a `repeat` loop", (lines) => ["repeat", ...indented(lines), "until true"]],
    ["another arm", (lines) => ["cycle", "|", ...indented(lines), "| Aside.", "end"]],
    ["another arm that declares a local", (lines) => ["cycle", "|", "  & local z = 1", ...indented(lines), "| Aside.", "end"]],
    ["the body of an option", (lines) => ["choose", "  + Outer {a}", ...indented(lines, 4), "end"]],
    ["the lines after a label", (lines) => ["label here", ...lines]],
  ];

  const inMenu = (lines: readonly string[]) => ["choose", ...indented(lines), "  + Last {a}", "    Last {a}.", "end"];

  const scriptOf = (body: readonly string[]) => textOf(["store a = 5", "scene start", ...indented([...body, "After {a}."]), "end"]);

  const played = (program: ReturnType<typeof compileScript>["program"], picks: number[]) =>
    program.chunks && silence(() => play(new ProgramStory(program.chunks!), picks));

  const differences = (body: readonly string[], thorough = false) => {
    const session = programSession(scriptOf(body));
    const found: string[] = [];
    const agrees = (edit: string) => {
      const cold = compileScript(session.text).program;
      const listed = (program: typeof cold) => (program.chunks ? programListing(program.chunks) : []);
      expect(listed(cold).length, edit).toBeGreaterThan(0);
      if (JSON.stringify(listed(session.program)) !== JSON.stringify(listed(cold))) found.push(`${edit}: program`);
      if (JSON.stringify(session.program.diagnostics) !== JSON.stringify(cold.diagnostics)) found.push(`${edit}: diagnostics`);
      for (const picks of thorough ? [[0, 0], [1, 0], [2, 0]] : []) {
        if (JSON.stringify(played(session.program, picks)) !== JSON.stringify(played(cold, picks))) found.push(`${edit}: play ${picks[0]}`);
      }
    };
    const edit = (name: string, before: string, after: string) => {
      session.edit(before, after);
      agrees(name);
    };
    const places = PLACES.filter((place) => session.text.includes(assigns(place)));
    for (const [form, off, on] of thorough ? FORMS : FORMS.slice(0, 1)) {
      for (const place of places) {
        edit(`${form} alone at ${place} added`, off(place), on(place));
        edit(`${form} alone at ${place} removed`, on(place), off(place));
      }
    }
    if (!thorough) return found;
    const [, off, on] = FORMS[0]!;
    for (const place of places) session.edit(off(place), on(place));
    for (const place of places) {
      edit(`one of many at ${place} removed`, on(place), off(place));
      edit(`one of many at ${place} added`, off(place), on(place));
    }
    return found;
  };

  const alternator = ([, head, first, second]: (typeof KINDS)[number], held: readonly string[], other: readonly string[]) => [head, first, ...indented(held), second, ...indented(other), "end"];

  test.each(KINDS)("of a `%s`, with what plays", (...kind) => {
    expect(differences(inMenu(alternator(kind, FIRST, SECOND)), true)).toEqual([]);
  }, 120_000);

  test.each(HOLDERS)("with options, in %s in a `choose`", (_name, around) => {
    expect(differences(inMenu(around(alternator(KINDS[0]!, FIRST, SECOND))))).toEqual([]);
  }, 120_000);

  test.each(HOLDERS)("with options, in a `choose` in %s", (_name, around) => {
    expect(differences(around(inMenu(alternator(KINDS[0]!, FIRST, SECOND))))).toEqual([]);
  }, 120_000);

  test.each([["a scene", (lines: readonly string[]) => [...lines]] as [string, Around], ...HOLDERS])("without options, in %s", (_name, around) => {
    expect(differences(around(alternator(KINDS[0]!, LINES, ["Other {a}.", assigns(7)])))).toEqual([]);
  }, 120_000);

  test.each(["done", "fin"])("with `%s` under an option", (end) => {
    const held = [assigns(0), "+ Held {a}", `  ${end}`, "+ More {a}", `  ${assigns(1)}`, "  Took {a}.", `  ${end}`];
    const session = programSession(scriptOf(inMenu(alternator(KINDS[0]!, held, SECOND))));
    const local = (place: number): [string, string] => [assigns(place), `& local a = 1${place}`];
    const under = (...lines: string[]) => textOf(["+ Held {a}", ...indented(lines, 8)]);
    const edits: [before: string, after: string][] = [
      local(0),
      [under(end), under(`${end}x`)],
      [under(`${end}x`), under("Went {a}.", end)],
      [under("Went {a}.", end), under(end)],
      local(1),
    ];
    const back = edits.map(([before, after]): [string, string] => [after, before]).reverse();
    for (const [before, after] of [...edits, ...back]) {
      session.edit(before, after);
      const cold = compileScript(session.text).program;
      expect(programListing(session.program.chunks!), after).toEqual(programListing(cold.chunks!));
      expect(session.program.diagnostics).toEqual(cold.diagnostics);
      for (const picks of [[0], [1]]) expect(played(session.program, picks)).toEqual(played(cold, picks));
    }
  });

  test("in a function", () => {
    const text = textOf(["function f()", "  local a = 5", "  cycle", "  |", "    a = 10", "    print(a)", "  | print(a)", "  end", "  return a", "end", "scene start", "  Got {f()}.", "end"]);
    const session = programSession(text);
    for (const [before, after] of [["    a = 10", "    local a = 10"], ["    local a = 10", "    a = 10"]] as const) {
      session.edit(before, after);
      const cold = compileScript(session.text).program;
      expect(programListing(session.program.chunks!)).toEqual(programListing(cold.chunks!));
      expect(played(session.program, [])).toEqual(played(cold, []));
    }
  });
});
