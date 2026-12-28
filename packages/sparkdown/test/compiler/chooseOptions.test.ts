import type { SyntaxNode } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { chooseOptions } from "../../src/compiler/syntax/alternators";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { run } from "../program/programScopes";
import { compileTyped } from "../typecheck/compiledTypes";
import { divergedFields, fieldSig } from "./programSignature";
import { coded, reportText } from "../reportText";

const URI = "file:///options.sd";

const scriptOf = (body: string[]) =>
  ["scene start", ...body, "end", ""].join("\n");

const gathered = (text: string): string[] => {
  const documents = new SparkdownDocumentRegistry(["declarations"]);
  documents.set({
    textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" },
  });
  let block: SyntaxNode | undefined;
  documents.tree(URI)!.iterate({
    enter: (node) => {
      if (!block && node.name === "LuauSparkdownChooseBlock") {
        block = node.node;
      }
      return !block;
    },
  });
  return chooseOptions(block!).map((choice) => {
    const content = choice.getChild("Choice_content")!;
    return text.slice(content.from, content.to).trim();
  });
};

const offered = (text: string): string[] => run(text).menus[0] ?? [];

const EVERY_OPTION_OFFERED: [string, string[], string[]][] = [
  ["direct options", ["  choose", "    * A", "    * B", "  end"], ["A", "B"]],
  [
    "options inside an if block before the first direct option",
    ["  choose", "    if true then", "      * A", "      * B", "    end", "  end"],
    ["A", "B"],
  ],
  [
    "options inside an if block, then a direct option",
    ["  choose", "    if true then", "      * A", "    end", "    * B", "  end"],
    ["A", "B"],
  ],
  [
    "an option inside a do block",
    ["  choose", "    do", "      * A", "    end", "    * B", "  end"],
    ["A", "B"],
  ],
  [
    "an option inside a while loop",
    [
      "  local n = 0",
      "  choose",
      "    while n < 1 do",
      "      n = n + 1",
      "      * A",
      "    end",
      "    * B",
      "  end",
    ],
    ["A", "B"],
  ],
  [
    "an option inside a for loop",
    ["  choose", "    for i = 1, 1 do", "      * A", "    end", "    * B", "  end"],
    ["A", "B"],
  ],
  [
    "an option inside a repeat loop",
    ["  choose", "    repeat", "      * A", "    until true", "    * B", "  end"],
    ["A", "B"],
  ],
  [
    "an option in an alternator's arm",
    ["  choose", "    cycle", "      | * A", "    end", "    * B", "  end"],
    ["A", "B"],
  ],
  [
    "a choose block written before the first option",
    [
      "  choose",
      "    choose",
      "      * Inner",
      "        Took inner.",
      "    then",
      "      Inner then.",
      "    end",
      "    * Outer",
      "  end",
    ],
    ["Inner", "Outer"],
  ],
  [
    "a choose block before the first option of an if block",
    [
      "  choose",
      "    if true then",
      "      choose",
      "        * Z",
      "      end",
      "      * A",
      "    end",
      "    * B",
      "  end",
    ],
    ["Z", "A", "B"],
  ],
  [
    "a choose block in an option's body",
    [
      "  choose",
      "    * Inner",
      "      choose",
      "        * Deep",
      "      end",
      "    * Outer",
      "  end",
    ],
    ["Inner", "Outer"],
  ],
  [
    "a choose block after an option of an if block",
    [
      "  choose",
      "    if true then",
      "      * A",
      "      choose",
      "        * Z",
      "      end",
      "    end",
      "    * B",
      "  end",
    ],
    ["A", "B"],
  ],
  [
    "a do block after an option of an if block",
    [
      "  choose",
      "    if true then",
      "      * A",
      "      do",
      "        * N",
      "      end",
      "    end",
      "    * B",
      "  end",
    ],
    ["A", "N", "B"],
  ],
  [
    "an option inside a function definition",
    ["  choose", "    local function f()", "      * A", "    end", "    * B", "  end"],
    ["B"],
  ],
  [
    "an option inside a function expression",
    ["  choose", "    local f = function()", "      * A", "    end", "    * B", "  end"],
    ["B"],
  ],
  [
    "an option in the then clause",
    [
      "  choose",
      "    * A",
      "  then",
      "    choose",
      "      * Z",
      "    end",
      "  end",
    ],
    ["A"],
  ],
];

describe("the options a choose block offers, read from its syntax", () => {
  it.each(EVERY_OPTION_OFFERED)(
    "%s: the gatherer lists the menu the game offers",
    (_case, body, expected) => {
      const text = scriptOf(body);
      expect(offered(text)).toEqual(expected);
      expect(gathered(text)).toEqual(expected);
    },
  );

  it("lists every branch's options of an if block, and the game offers those of the branch it takes", () => {
    const body = (first: boolean, second: boolean) => [
      "  choose",
      `    if ${first} then`,
      "      * A",
      `    elseif ${second} then`,
      "      * E",
      "    else",
      "      * C",
      "    end",
      "    * B",
      "  end",
    ];
    expect(gathered(scriptOf(body(true, true)))).toEqual(["A", "E", "C", "B"]);
    expect(offered(scriptOf(body(true, true)))).toEqual(["A", "B"]);
    expect(offered(scriptOf(body(false, true)))).toEqual(["E", "B"]);
    expect(offered(scriptOf(body(false, false)))).toEqual(["C", "B"]);
  });

  const LATER_ARM_WRAPPERS: [string, string[], string][] = [
    ["no block", [], ""],
    ["a do block", ["do"], "end"],
    ["an if block", ["if true then"], "end"],
    ["a for loop", ["for i = 1, 1 do"], "end"],
    ["a repeat loop", ["repeat"], "until true"],
  ];

  it.each(LATER_ARM_WRAPPERS)(
    "a choose block in %s in an alternator's arm after an arm holding an option is the menu's, and the game offers the taken arm's",
    (_wrapper, open, close) => {
      const body = (selector: string) => [
        "  choose",
        `    match "${selector}"`,
        "      | a => * A",
        "      | b =>",
        ...open.map((line) => `        ${line}`),
        "          choose",
        "            * Z",
        "              Took Z.",
        "          end",
        ...(close ? [`        ${close}`] : []),
        "    end",
        "    * Outer",
        "  end",
      ];
      expect(gathered(scriptOf(body("b")))).toEqual(["A", "Z", "Outer"]);
      expect(offered(scriptOf(body("a")))).toEqual(["A", "Outer"]);
      expect(offered(scriptOf(body("b")))).toEqual(["Z", "Outer"]);
    },
  );

  it("lists a cycle's later arm's choose block after an arm holding an option, and the game offers the first arm's on its first pass", () => {
    const text = scriptOf([
      "  choose",
      "    cycle",
      "      | * A",
      "      |",
      "        choose",
      "          * Z",
      "        end",
      "    end",
      "    * Outer",
      "  end",
    ]);
    expect(gathered(text)).toEqual(["A", "Z", "Outer"]);
    expect(offered(text)).toEqual(["A", "Outer"]);
  });});

interface HeldOption {
  text: string;
  written?: string;
  took?: string;
}

interface Holder {
  name: string;
  lines: string[];
  written: string[];
  offered: HeldOption[];
}

const option = (text: string): HeldOption => ({ text });

const HOLDERS: Holder[] = [
  {
    name: "an if",
    lines: ["if yes then", "  * A", "    Took A.", "end"],
    written: ["A"],
    offered: [option("A")],
  },
  {
    name: "an if whose condition is false",
    lines: ["if no then", "  * A", "    Took A.", "end"],
    written: ["A"],
    offered: [],
  },
  {
    name: "an if with several options, a local and text",
    lines: [
      "if yes then",
      "  & local cost = 3",
      "  * A",
      "    Took A.",
      "  * B{cost}",
      "    Took B{cost}.",
      "end",
    ],
    written: ["A", "B{cost}"],
    offered: [option("A"), option("B3")],
  },
  ...(
    [
      ["the then part", "yes", "yes", "A"],
      ["the elseif", "no", "yes", "E"],
      ["the else", "no", "no", "C"],
    ] as const
  ).map(
    ([part, first, second, taken]): Holder => ({
      name: `an if, elseif and else that takes ${part}`,
      lines: [
        `if ${first} then`,
        "  * A",
        "    Took A.",
        `elseif ${second} then`,
        "  * E",
        "    Took E.",
        "else",
        "  * C",
        "    Took C.",
        "end",
      ],
      written: ["A", "E", "C"],
      offered: [option(taken)],
    }),
  ),
  {
    name: "an if that only its else gives options",
    lines: ["if no then", "  Skipped.", "else", "  * C", "    Took C.", "end"],
    written: ["C"],
    offered: [option("C")],
  },
  {
    name: "a nested if",
    lines: [
      "if yes then",
      "  * A",
      "    Took A.",
      "  if yes then",
      "    * N",
      "      Took N.",
      "  end",
      "  * B",
      "    Took B.",
      "end",
    ],
    written: ["A", "N", "B"],
    offered: [option("A"), option("N"), option("B")],
  },
  {
    name: "a do block",
    lines: ["do", "  * A", "    Took A.", "  * B", "    Took B.", "end"],
    written: ["A", "B"],
    offered: [option("A"), option("B")],
  },
  {
    name: "a for loop",
    lines: ["for i = 1, 2 do", "  * A{i}", "    Took A{i}.", "end"],
    written: ["A{i}"],
    offered: [option("A1"), option("A2")],
  },
  {
    name: "a for loop over a table",
    lines: ["for _, item in {\"x\", \"y\"} do", "  * A{item}", "    Took A{item}.", "end"],
    written: ["A{item}"],
    offered: [option("Ax"), option("Ay")],
  },
  {
    name: "a while loop",
    lines: ["while n < 2 do", "  & n += 1", "  * A", "    Took A.", "end"],
    written: ["A"],
    offered: [option("A"), option("A")],
  },
  {
    name: "a repeat loop",
    lines: ["repeat", "  & n += 1", "  * A", "    Took A.", "until n > 1"],
    written: ["A"],
    offered: [option("A"), option("A")],
  },
  {
    name: "a loop holding an if",
    lines: [
      "for i = 1, 3 do",
      "  if i ~= 2 then",
      "    * A{i}",
      "      Took A{i}.",
      "  end",
      "end",
    ],
    written: ["A{i}"],
    offered: [option("A1"), option("A3")],
  },
  ...["queue", "cycle", "chain"].map(
    (keyword): Holder => ({
      name: `a ${keyword}`,
      lines: [keyword, "  | * A", "      Took A.", "  | * B", "      Took B.", "end"],
      written: ["A", "B"],
      offered: [option("A")],
    }),
  ),
  {
    name: "a shuffle",
    lines: ["shuffle", "  | * A", "      Took A.", "end"],
    written: ["A"],
    offered: [option("A")],
  },
  {
    name: "a match",
    lines: ["match mood", "  | happy => * A", "      Took A.", "  | sad => * B", "      Took B.", "end"],
    written: ["A", "B"],
    offered: [option("B")],
  },
  {
    name: "a plural",
    lines: ["plural coins", "  | one => * A", "      Took A.", "  | other => * B", "      Took B.", "end"],
    written: ["A", "B"],
    offered: [option("B")],
  },
  {
    name: "a cycle whose arm holds several options, text and an if",
    lines: [
      "cycle",
      "  |",
      "    Lead.",
      "    * A",
      "      Took A.",
      "    if yes then",
      "      * N",
      "        Took N.",
      "    end",
      "    * B",
      "      Took B.",
      "  | * Later",
      "end",
    ],
    written: ["A", "N", "B", "Later"],
    offered: [option("A"), option("N"), option("B")],
  },
  {
    name: "a cycle in an if",
    lines: ["if yes then", "  cycle", "    | * A", "        Took A.", "    | * B", "  end", "end"],
    written: ["A", "B"],
    offered: [option("A")],
  },
];

const FIRST = ["* First", "  Took First."];
const LAST = ["* Last", "  Took Last."];

const PLACES: { name: string; around: (held: string[]) => string[]; before: string[]; after: string[] }[] = [
  {
    name: "before the plain options",
    around: (held) => [...held, ...FIRST, ...LAST],
    before: [],
    after: ["First", "Last"],
  },
  {
    name: "between plain options",
    around: (held) => [...FIRST, ...held, ...LAST],
    before: ["First"],
    after: ["Last"],
  },
  {
    name: "after the plain options",
    around: (held) => [...FIRST, ...LAST, ...held],
    before: ["First", "Last"],
    after: [],
  },
  {
    name: "after an option in another if",
    around: (held) => ["if yes then", ...FIRST.map(indented), ...held.map(indented), "end", ...LAST],
    before: ["First"],
    after: ["Last"],
  },
];

function indented(line: string): string {
  return `  ${line}`;
}

const menuScript = (menu: string[]): string =>
  [
    "store yes = true",
    "store no = false",
    "store n = 0",
    'store mood = "sad"',
    "store coins = 3",
    "",
    "scene start",
    "  choose",
    ...menu.map((line) => `    ${line}`),
    "  end",
    "  After.",
    "end",
    "",
  ].join("\n");

const messagesIn = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => `${d.range.start.line}: ${reportText(d)}`);

const messagesOf = (text: string): string[] => messagesIn(compileScript(text).program);

const typedMessagesOf = async (text: string): Promise<string[]> =>
  messagesIn((await compileTyped(programCompiler({ [MAIN_URI]: text }).compiler, MAIN_URI)).program);

const HELD_IN_PLACE = HOLDERS.flatMap((holder) =>
  PLACES.map((place): [string, Holder, typeof place] => [`${holder.name} ${place.name}`, holder, place]),
);

describe("a block that holds options joins them to the menu wherever it stands", () => {
  it.each(HELD_IN_PLACE)("%s", (_title, holder, place) => {
    const text = menuScript(place.around(holder.lines));
    expect(messagesOf(text)).toEqual([]);
    expect(gathered(text)).toEqual([...place.before, ...holder.written, ...place.after]);
    const menu = [...place.before, ...holder.offered.map((held) => held.text), ...place.after];
    const lead = holder.lines.some((line) => line.trim() === "Lead.") ? ["Lead."] : [];
    menu.forEach((taken, pick) => {
      const { beats, menus } = run(text, [pick]);
      expect(menus).toEqual([menu]);
      expect(beats).toEqual([...lead, taken, `Took ${taken}.`, "After."]);
    });
  });
});

const played = (text: string, picks: number[] = []) => {
  expect(messagesOf(text)).toEqual([]);
  return run(text, picks);
};

describe("what stands after an option", () => {
  it.each([
    ["an if", ["if yes then", "  Rich.", "end"], ["Rich."]],
    ["an if, elseif and else", ["if no then", "  Rich.", "elseif no then", "  Poor.", "else", "  Broke.", "end"], ["Broke."]],
    ["a do block", ["do", "  Rich.", "end"], ["Rich."]],
    ["a for loop", ["for i = 1, 2 do", "  Coin {i}.", "end"], ["Coin 1.", "Coin 2."]],
    ["a while loop", ["while n < 1 do", "  & n += 1", "  Coin.", "end"], ["Coin."]],
    ["a repeat loop", ["repeat", "  & n += 1", "  Coin.", "until n > 0"], ["Coin."]],
    ["a cycle", ["cycle", "  | Rich.", "  | Poor.", "end"], ["Rich."]],
    ["a match", ["match mood", "  | happy => Rich.", "  | sad => Poor.", "end"], ["Poor."]],
  ])("%s without options is part of its body", (_, block, plays) => {
    const text = menuScript([...FIRST, ...block.map(indented), ...LAST]);
    expect(played(text, [0])).toEqual({
      beats: ["First", "Took First.", ...plays, "After."],
      menus: [["First", "Last"]],
    });
    expect(played(text, [1]).beats).toEqual(["Last", "Took Last.", "After."]);
  });

  it.each([
    ["a plain option", (body: string[]) => [...FIRST, ...body]],
    ["an option in an if", (body: string[]) => ["if yes then", ...FIRST.map(indented), ...body.map(indented), "end"]],
    ["an option in an arm", (body: string[]) => ["cycle", "  | * First", ...[FIRST[1]!, ...body].map((line) => `  ${line}`), "end"]],
  ])("a choose in the body of %s keeps its own menu", (_, holding) => {
    const inner = ["choose", "  * Inner", "    Took Inner.", "  if yes then", "    * Gated", "  end", "end"];
    const text = menuScript([...holding(inner.map(indented)), ...LAST]);
    expect(played(text, [0, 1])).toEqual({
      beats: ["First", "Took First.", "Gated", "After."],
      menus: [["First", "Last"], ["Inner", "Gated"]],
    });
  });

  it("text between a block that holds options and the next option plays before the menu shows", () => {
    const text = menuScript([...FIRST, "if yes then", "  * Held", "end", "The bell rings.", ...LAST]);
    expect(played(text, [0])).toEqual({
      beats: ["The bell rings.", "First", "Took First.", "After."],
      menus: [["First", "Held", "Last"]],
    });
  });
});

describe("statements that share a line in an option", () => {
  const HELD: [string, (options: string[]) => string[]][] = [
    ["directly in the menu", (options) => options],
    ["in an if", (options) => ["if yes then", ...options.map(indented), "end"]],
    ["in a loop", (options) => ["for i = 1, 1 do", ...options.map(indented), "end"]],
    ["in an alternator's arm", (options) => ["cycle", `  | ${options[0]}`, ...options.slice(1).map((line) => `    ${line}`), "end"]],
  ];

  const withAdd = (menu: string[]) =>
    menuScript(menu).replace("scene start", "function add(x)\n  coins += x\nend\n\nscene start").replace("  After.", "  After {n} {coins}.");

  const RUN: [string, string[], string[], string[]][] = [
    ["an assignment and a call", ["n = 1; add(n)"], ["n = 5; add(n); n += 1"], ["1 4", "6 8"]],
    ["a marked assignment and a call", ["& n = 1; add(n)"], ["Text."], ["1 4", "0 3"]],
    ["a local and a call", ["local a = 4; add(a)", "n = a"], ["local a = 5; add(a); n = a"], ["4 7", "5 8"]],
    ["a statement after a block's end", ["n = 1", "if yes then", "  n = 7; add(n)", "end; n += 1"], ["n = 2;"], ["8 10", "2 3"]],
    ["a cycle whose arm holds them", ["cycle", "  | n = 1; add(n)", "  | Two.", "end"], ["n = 2; add(n)"], ["1 4", "2 5"]],
  ];

  it.each(HELD.flatMap(([place, hold]) => RUN.map(([name, first, second, ends]) => [`${name}, ${place}`, hold, first, second, ends] as const)))(
    "run for the option they are written under: %s",
    (_, hold, first, second, ends) => {
      const text = withAdd([...hold(["* First", ...first.map(indented), "* Second", ...second.map(indented)]), ...LAST]);
      const [one, two, last] = [0, 1, 2].map((pick) => {
        const { beats, menus } = played(text, [pick]);
        expect(menus).toEqual([["First", "Second", "Last"]]);
        return beats.at(-1);
      });
      expect([one, two, last]).toEqual([...ends.map((end) => `After ${end}.`), "After 0 3."]);
    },
  );

  it("run before the menu shows when they come before an arm's first option", () => {
    const text = withAdd(["match n", "  | 0 => n = 3; add(n)", "    * First", "      n += 1; add(n)", "    * Second", "end", ...LAST]);
    expect([0, 1, 2].map((pick) => played(text, [pick]).beats.at(-1))).toEqual(["After 4 10.", "After 3 6.", "After 3 6."]);
  });

  it.each([
    ["words that are no statement", "n = 1; hello"],
    ["two values with a stray mark", "n = 1 ? 2"],
    ["a value cut short", "n = 2 +"],
    ["a declared value cut short", "local a = 2 +"],
  ])("have the same messages in every place, and the next option keeps its text: %s", (_, fault) => {
    const readings = HELD.map(([, hold]) => {
      const text = withAdd([...hold(["* First", `  ${fault}`, "* Second", "  Took Second.", "  n = 2"]), ...LAST]);
      const lines = text.split("\n");
      const messages = messagesOf(text).map((message) => {
        const at = message.indexOf(":");
        return `${lines[Number(message.slice(0, at))]!.trim()}${message.slice(at)}`;
      });
      const { beats, menus } = run(text, [1]);
      return { messages, beats: beats.slice(0, 2), menus };
    });
    expect(readings[0]!.messages.length).toBeGreaterThan(0);
    expect(readings[0]).toMatchObject({ beats: ["Second", "Took Second."], menus: [["First", "Second", "Last"]] });
    for (const reading of readings) expect(reading).toEqual(readings[0]);
  });
});

describe("an arm's own lines around its options", () => {
  const ARMS: [string, string, string][] = [
    ["cycle", "cycle", "|"],
    ["match", "match mood", '| "sad" =>'],
  ];
  const inArm = (head: string, bar: string, first: string, rest: string[]) =>
    menuScript([...FIRST, head, `  ${bar} ${first}`, ...rest.map((line) => `    ${line}`), "end", ...LAST])
      .replace("scene start", "function add(x)\n  coins += x\nend\n\nscene start")
      .replace("  After.", "  After {n} {coins}.");

  it.each(ARMS)("a local declared before the options of a %s is read in their text, lines and `if`", async (_, head, bar) => {
    const text = inArm(head, bar, "local cost = 4; n = cost", [
      "* Horse {cost}",
      "  n += 1; add(cost)",
      "  It costs {cost}.",
      "if cost > 3 then",
      "  * Mule {cost + 1}",
      "    It costs {cost + 1}.",
      "end",
      "if cost > 9 then",
      "  * Goat",
      "end",
    ]);
    const menu = ["First", "Horse 4", "Mule 5", "Last"];
    const plays = [["Took First.", "After 4 3."], ["It costs 4.", "After 5 7."], ["It costs 5.", "After 4 3."], ["Took Last.", "After 4 3."]];
    plays.forEach((lines, pick) => {
      const { beats, menus } = played(text, [pick]);
      expect(menus).toEqual([menu]);
      expect(beats).toEqual([menu[pick], ...lines]);
    });
    expect(await typedMessagesOf(text)).toEqual([]);
  }, 120_000);

  it.each(ARMS)("a local in one option of a %s is not the next option's", async (_, head, bar) => {
    const text = inArm(head, bar, "* Horse", ["  local cost = 7; add(cost)", "  It costs {cost}.", "* Mule", "  local cost = 8; add(cost)", "  It costs {cost}."]);
    expect(played(text, [1]).beats).toEqual(["Horse", "It costs 7.", "After 0 10."]);
    expect(played(text, [2]).beats).toEqual(["Mule", "It costs 8.", "After 0 11."]);
    expect(await typedMessagesOf(text)).toEqual([]);
  }, 120_000);
});

describe("a function in an option calls the global function, not a local of an option taken before", () => {
  const option = (name: string, lines: string[]) => [`* ${name}`, ...lines.map((line) => `  ${line}`)];
  const horse = option("Horse", ["local helper = function() return 1 end", "Horse {helper()}.", "-> hub"]);
  const mule = option("Mule", ["local ask = function() return helper() end", "Mule {ask()}."]);
  const inArm = (lines: string[]) => ["  |", ...lines.map((line) => `    ${line}`)];

  it.each([
    ["in the same menu", [...horse, ...mule]],
    ["in the same arm", ["cycle", ...inArm([...horse, ...mule]), "end"]],
    ["in the next arm", ["cycle", ...inArm(horse), ...inArm(mule), "end"]],
    ["after the alternator", ["cycle", ...inArm(horse), "end", ...mule]],
    ["in an arm after the option", [...horse, "cycle", ...inArm(mule), "end"]],
    ["in the same arm, after an `if`", ["cycle", ...inArm(["if yes then", ...horse.map((line) => `  ${line}`), "end", ...mule]), "end"]],
    ["in an alternator in the arm", ["cycle", ...inArm([...horse, "cycle", ...inArm(mule), "end"]), "end"]],
    ["after an alternator in the arm", ["cycle", ...inArm(["cycle", ...inArm(horse), "end", ...mule]), "end"]],
  ])("%s", (_, menu) => {
    const text = menuScript(menu).replace("scene start", "function helper()\n  return 99\nend\n\nscene start\n  label hub");
    expect(played(text, [0, 0]).beats).toEqual(["Horse", "Horse 1.", "Mule", "Mule 99.", "After."]);
  });
});

describe("a typed declaration before an option", () => {
  const BLOCKS: [string, string, string][] = [
    ["an if", "if yes then", ""],
    ["a loop", "for i = 1, 1 do", ""],
    ["an arm", "cycle", "| "],
  ];
  const DECLARED: [string, string, string, string][] = [
    ["with a value, on its own line", "local cost: number = 4", "Horse {cost}", "Horse 4"],
    ["without a value, on its own line", "local cost: number", "Horse", "Horse"],
    ["with a value, after a `;`", "n = 1; local cost: number = 4", "Horse {cost + n}", "Horse 5"],
    ["without a value, between two `;`", "n = 1; local cost: number; cost = 4", "Horse {cost}", "Horse 4"],
  ];

  it.each(BLOCKS.flatMap(([place, head, bar]) => DECLARED.map(([name, ...rest]) => [`${name}, in ${place}`, head, bar, ...rest] as const)))(
    "%s",
    async (_, head, bar, declared, option, offered) => {
      const held = [`  ${bar}${declared}`, `    * ${option}`, `      n = 2; ${declared}`, "      Took {n}.", "    + Mule", "      Took a mule."];
      const text = menuScript([...FIRST, head, ...held, "end", ...LAST]);
      const menu = ["First", offered, "Mule", "Last"];
      const took = `Took ${declared.startsWith("n = 1") ? 1 : 2}.`;
      expect(played(text, [1])).toEqual({ beats: [offered, took, "After."], menus: [menu] });
      expect(played(text, [2])).toEqual({ beats: ["Mule", "Took a mule.", "After."], menus: [menu] });
      expect(await typedMessagesOf(text)).toEqual([]);
    },
    120_000,
  );
});

describe("a menu shown again", () => {
  const TWICE = [
    "scene start",
    "  for pass = 1, 3 do",
    "    choose",
    "      + Stay",
    "        Stayed.",
    "      cycle",
    "        | + Horse",
    "            It neighs.",
    "        | Rain.",
    "          + Mule",
    "            It brays.",
    "          + Cart",
    "      end",
    "      + Leave",
    "    end",
    "  end",
    "  After.",
    "end",
    "",
  ].join("\n");

  it("offers the next arm of a cycle each time", () => {
    expect(played(TWICE, [1, 1, 0])).toEqual({
      beats: ["Horse", "It neighs.", "Rain.", "Mule", "It brays.", "Stay", "Stayed.", "After."],
      menus: [["Stay", "Horse", "Leave"], ["Stay", "Mule", "Cart", "Leave"], ["Stay", "Horse", "Leave"]],
    });
  });

  it.each([
    ["the first menu", 0, ["Stay", "Horse", "Leave"], ["Horse", "It neighs."]],
    ["the second menu", 1, ["Stay", "Mule", "Cart", "Leave"], ["Mule", "It brays."]],
  ])("is the same after a save made at %s is loaded", (_, earlier, menu, plays) => {
    const root = compileScript(TWICE).program.chunks!;
    const toMenu = (story: ProgramStory) => {
      const beats: string[] = [];
      while (story.canContinue) beats.push((story.Continue() ?? "").trim());
      return beats.filter(Boolean);
    };
    const saving = new ProgramStory(root);
    toMenu(saving);
    for (let taken = 0; taken < earlier; taken += 1) {
      saving.ChooseChoiceIndex(0);
      toMenu(saving);
    }
    const loaded = new ProgramStory(root);
    loaded.state.LoadJson(saving.state.toJson());
    for (const story of [saving, loaded]) {
      expect(story.currentChoices.map((choice) => choice.text)).toEqual(menu);
      story.ChooseChoiceIndex(1);
      expect(toMenu(story).slice(0, 2)).toEqual(plays);
    }
  });
});

describe("the messages on a menu whose blocks hold options", () => {
  const withShop = (menu: string[]) => `${menuScript(menu)}scene shop\n  Shop.\nend\n`;
  const lineOf = (text: string, line: string) => text.split("\n").findIndex((l) => l.trim() === line);

  it.each(["-> shop", "done"])("holds no unreachable warning on such a block after `%s`", (leaves) => {
    for (const block of [["if yes then", "  * Held", "end"], ["cycle", "  | * Held", "end"]]) {
      expect(messagesOf(withShop(["* First", `  ${leaves}`, ...block, ...LAST]))).toEqual([]);
    }
  });

  it.each([
    ["before such a block", ["* First", "  -> shop", "  Lost.", "if yes then", "  * Held", "end"]],
    ["after such a block", ["* First", "if yes then", "  * Held", "    -> shop", "    Lost.", "end"]],
    ["in the body of an option after such a block", ["* First", "if yes then", "  * Held", "end", "* Next", "  -> shop", "  Lost."]],
    ["in a block without options after an option that leaves", ["* First", "  -> shop", "  if yes then", "    Lost.", "  end"]],
  ])("warns of a line that can't be reached %s", (_, menu) => {
    const text = withShop(menu);
    const messages = messagesOf(text);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/Unreachable statement detected/);
    const reported = Number(messages[0]!.split(":")[0]);
    expect([lineOf(text, "Lost."), lineOf(text, "Lost.") - 1]).toContain(reported);
  });

  it("holds no warning on an option's label in a condition, and one on an unknown name", async () => {
    const menu = (name: string) => withShop(["* (first) First", `if ${name} > 0 then`, "  * Held", "end", ...LAST]);
    expect(await typedMessagesOf(menu("first"))).toEqual([]);
    expect(await typedMessagesOf(menu("shop"))).toEqual([]);
    const unknown = menu("frist");
    expect(await typedMessagesOf(unknown)).toEqual([
      `${lineOf(unknown, "if frist > 0 then")}: ${coded("unresolved-variable", { name: "frist" })}`,
    ]);
  }, 120_000);
});

describe("typing a block that holds options into a menu", () => {
  it.each([
    ["an if", ["if yes then", "  * Held", "    Took Held.", "  if yes then", "    * Inner", "  end", "end", "Between."]],
    ["a cycle", ["cycle", "  | * Held", "      Took Held.", "    * Second", "  |", "    Lead.", "    * Third", "end", "Between."]],
  ])("gives the program and messages of a new compile after each edit, for %s", (_, block) => {
    const LAST_LINE = "    * Last";
    const session = programSession(menuScript([...FIRST, ...LAST]));
    const follow = (before: string, after: string) => {
      session.edit(before, after);
      const fresh = compileScript(session.text).program;
      expect(divergedFields(fieldSig(fresh), fieldSig(session.program)), session.text).toEqual([]);
    };
    const typed = block.map((line) => `    ${line}`);
    for (const line of typed) {
      follow(LAST_LINE, `${line}\n${LAST_LINE}`);
    }
    expect(session.text).toBe(menuScript([...FIRST, ...block, ...LAST]));
    for (const line of typed.reverse()) {
      follow(`${line}\n${LAST_LINE}`, LAST_LINE);
    }
    expect(session.text).toBe(menuScript([...FIRST, ...LAST]));
  });
});
