import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { faithfulBudget } from "@impower/sparkdown/src/route";
import type {
  PreviewRoute,
  ScriptSource,
} from "../../src/game/core/types/PreviewRoute";
import { requireChunks } from "../harness/compileProgram";
import { globalOf } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

function compileSrc(src: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const result = compiler.compile({ textDocument: { uri: URI } });
  return { compiler, program: requireChunks(result.program) };
}

const newGame = (program: unknown) =>
  gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const pin = (line: number, offer = 1) => ({ uri: URI, line: line - 1, offer });

function preview(
  lines: string[],
  line: number,
  pins: { uri: string; line: number; offer: number }[],
  counted?: string,
): { route: PreviewRoute; count: unknown } {
  const { compiler, program } = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
  game.setRoutePins?.(pins);
  game.setStartFrom({ file: URI, line: line - 1 });
  game.simulate();
  expect(game.simulation).toBe("success");
  const source: ScriptSource = {
    lineText: (uri, at) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri) => compiler.structureOf(uri),
    alternator: (uri, line, column) => alternatorAt(compiler.documents, uri, line, column),
  };
  return {
    route: game.previewRouteOf(game.plannedRoute, source),
    count: counted ? globalOf(game.vm, counted) : undefined,
  };
}

const kindsAndLines = (route: PreviewRoute) =>
  route.decisions.map((d) => [d.kind, d.location.range.start.line + 1]);

const interrogation = [
  "store trust = 0",
  "",
  "scene start",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "    * [Show the photograph.]",
  "      trust += 5",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "  if trust > 3 then",
  "    Believed.",
  "  end",
  "  Done.",
  "end",
  "",
];

const example = [
  "store trust = 0",
  "store clues = 0",
  "",
  "scene start",
  "  INSPECTOR:",
  "    Where were you at nine?",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "    * [Show the photograph.]",
  "      trust += 5",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "  if trust > 3 then",
  "    INSPECTOR:",
  "      I believe you.",
  "    for i = 1, 40000 do",
  "      clues += 1",
  "    end",
  "    You found {clues} clues.",
  "  end",
  "end",
  "",
];

describe("the preview's route keeps the author's pins", () => {
  test("a pin that costs a forced verdict is kept", () => {
    const { route, count } = preview(interrogation, 13, [pin(5)], "trust");
    expect(kindsAndLines(route)).toEqual([
      ["pinned", 5],
      ["forced", 12],
    ]);
    expect(route.decisions[0]!.text).toBe("Tell the truth.");
    expect(count).toBe(2);
  }, 120_000);

  test("a target inside another option leaves the pin, which is not followed", () => {
    const { route, count } = preview(interrogation, 8, [pin(9)], "trust");
    expect(kindsAndLines(route)).toEqual([["auto", 7]]);
    expect(route.decisions[0]!.notFollowed).toBe(true);
    expect(count).toBe(5);
  }, 120_000);

  test("a choice entry lists the options offered at its stop, the pinned one marked", () => {
    const { route } = preview(interrogation, 15, [pin(9)]);
    const [choice] = route.decisions;
    expect(choice!.kind).toBe("pinned");
    expect(
      choice!.options?.map((o) => [
        o.text,
        o.location.range.start.line + 1,
        o.offer,
        Boolean(o.pinned),
      ]),
    ).toEqual([
      ["Tell the truth.", 5, 1, false],
      ["Show the photograph.", 7, 1, false],
      ["Lie.", 9, 1, true],
    ]);
  }, 120_000);

  test("a pinned gated option is offered by forcing its gate", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    * [Wait.]",
      "      Waited.",
      "    if key then",
      "      * [Show the key.]",
      "        Shown.",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 12, [pin(8)]);
    expect(kindsAndLines(route)).toEqual([
      ["forced", 7],
      ["pinned", 8],
    ]);
    expect(route.decisions[1]!.text.trim()).toBe("Show the key.");
  }, 120_000);

  test("a pinned gated option wins its menu once a pinned once-only option listed before it is spent", () => {
    const lines = [
      "store asked = 0",
      "store key = false",
      "",
      "scene start",
      "  while asked < 2 do",
      "    choose",
      "    * [First.]",
      "      & asked += 1",
      "    if key then",
      "      + [Second.]",
      "        & asked += 1",
      "    end",
      "    + [Other.]",
      "      & asked += 1",
      "    end",
      "  end",
      "  Done.",
      "end",
      "",
    ];
    const { route } = preview(lines, 17, [pin(7, 1), pin(7, 2), pin(10)]);
    expect(
      route.decisions.map((d) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]),
    ).toEqual([
      ["pinned", "First.", false],
      ["forced", "key", false],
      ["pinned", "Second.", true],
    ]);
  }, 120_000);

  test("a choice entry names where its menu is met, whichever options a gate lets it offer", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "        Shown.",
      "    end",
      "    * [Wait.]",
      "      Waited.",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const gated = preview(lines, 12, [pin(6)]).route.decisions.at(-1)!;
    const plain = preview(lines, 12, [pin(9)]).route.decisions.at(-1)!;
    expect(gated.options!.map((o) => o.text.trim())).toEqual([
      "Show the key.",
      "Wait.",
    ]);
    expect(plain.options!.map((o) => o.text.trim())).toEqual(["Wait."]);
    expect(gated.menu).toBeDefined();
    expect(plain.menu).toEqual(gated.menu);
  }, 120_000);

  test("a choice entry names the pins of its stop on options its menu did not offer", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "        Shown.",
      "    end",
      "    * [Wait.]",
      "      Waited.",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 10, [pin(6)]);
    const [choice] = route.decisions;
    expect([choice!.kind, choice!.text, choice!.notFollowed]).toEqual([
      "auto",
      "Wait.",
      true,
    ]);
    expect(choice!.options!.map((o) => o.text)).toEqual(["Wait."]);
    expect(choice!.unofferedPins).toEqual([pin(6)]);
  }, 120_000);

  test("a choice entry names its stop's pin on an option the menu did not offer when a thread adds the option the menu lists first", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  <- side",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "        Shown.",
      "    end",
      "    * [Wait.]",
      "      Waited.",
      "  end",
      "  After.",
      "end",
      "scene side",
      "  choose",
      "    + [Thread option.]",
      "      Threaded.",
      "  end",
      "  done",
      "end",
      "",
    ];
    const { route } = preview(lines, 11, [pin(7)]);
    const [choice] = route.decisions;
    expect(choice!.options!.map((o) => o.text)).toEqual([
      "Thread option.",
      "Wait.",
    ]);
    expect([choice!.text, choice!.notFollowed]).toEqual(["Wait.", true]);
    expect(choice!.unofferedPins).toEqual([pin(7)]);
  }, 120_000);

  test("a line inside a thread's scene starts its route there, so a pin on the menu the thread joins is not at its stop", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  <- side",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "        Shown.",
      "      * [Wait.]",
      "        Waited.",
      "    end",
      "  end",
      "  After.",
      "end",
      "scene side",
      "  choose",
      "    + [Thread option.]",
      "      Threaded.",
      "  end",
      "  done",
      "end",
      "",
    ];
    const { route } = preview(lines, 18, [pin(7)]);
    expect(route.start.scene).toBe("side");
    expect(
      route.decisions.map((d) => [d.kind, d.text, d.notFollowed, d.unofferedPins]),
    ).toEqual([["auto", "Thread option.", undefined, undefined]]);
  }, 120_000);

  test("a menu that presents nothing gives none of its pins to the next menu", () => {
    const lines = [
      "store key = false",
      "scene start",
      "  choose",
      "    if key then",
      "      * [Hidden.]",
      "        -> gone",
      "    end",
      "  end",
      "  choose",
      "    + [Continue.]",
      "      Continued.",
      "  end",
      "  Target.",
      "end",
      "scene gone",
      "  Gone.",
      "end",
      "",
    ];
    const { route } = preview(lines, 13, [pin(5)]);
    expect(route.start.scene).toBe("start");
    expect(
      route.decisions.map((d) => [d.kind, d.text, d.notFollowed, d.unofferedPins]),
    ).toEqual([["auto", "Continue.", undefined, undefined]]);
  }, 120_000);

  test("a once-only option already taken leaves the pin on its later offer", () => {
    const lines = [
      "store asked = 0",
      "",
      "scene start",
      "  while asked < 2 do",
      "    choose",
      "    * [Ask about the key.]",
      "      & asked += 1",
      "    + [Ask about the letter.]",
      "      & asked += 1",
      "    end",
      "  end",
      "  Done asking.",
      "end",
      "",
    ];
    const { route } = preview(lines, 12, [pin(6, 1), pin(6, 2)]);
    expect(kindsAndLines(route)).toEqual([
      ["pinned", 6],
      ["auto", 8],
    ]);
    expect(route.decisions[1]!.notFollowed).toBe(true);
  }, 120_000);

  test("a pin the target cannot be reached through leaves the route the search takes without it, never a forced dodge of its menu", () => {
    const lines = [
      "store asked = 0",
      "",
      "scene start",
      "  while asked < 2 do",
      "    <- side",
      "    choose",
      "      + [Leave.]",
      "        & asked = 5",
      "    end",
      "  end",
      "  Done.",
      "end",
      "scene side",
      "  choose",
      "    * [Ask about the key.]",
      "      & asked += 1",
      "  end",
      "  done",
      "end",
      "",
    ];
    const { route } = preview(lines, 11, [pin(15, 1), pin(15, 2)]);
    expect(
      route.decisions.map((d) => [d.kind, d.text, Boolean(d.notFollowed)]),
    ).toEqual([["auto", "Leave.", true]]);
  }, 120_000);

  test("a route through the pin is taken at any forced cost, even where a forced dodge of its menu costs less", () => {
    const lines = [
      "store trust = 0",
      "store go = true",
      "",
      "scene start",
      "  if go then",
      "    choose",
      "      * [Tell the truth.]",
      "        trust += 2",
      "      * [Lie.]",
      "        trust -= 1",
      "    end",
      "  end",
      "  if trust < 1 then",
      "    if trust < 2 then",
      "      Reached.",
      "    end",
      "  end",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 15, [pin(7)], "trust");
    expect(kindsAndLines(route)).toEqual([
      ["pinned", 7],
      ["forced", 13],
      ["forced", 14],
    ]);
    expect(count).toBe(2);
  }, 120_000);

  test("a hub is pinned meeting by meeting", () => {
    const lines = [
      "store stage = 0",
      "",
      "scene start",
      "  while stage < 1 do",
      "    choose",
      "    + [Ask about the key.]",
      "      Key.",
      "    + [Ask about the letter.]",
      "      Letter.",
      "    + [Leave.]",
      "      & stage = 1",
      "    end",
      "  end",
      "  Gone.",
      "end",
      "",
    ];
    const { route } = preview(lines, 14, [pin(6, 1), pin(8, 2), pin(10, 3)]);
    expect(route.decisions.map((d) => [d.kind, d.text, d.meeting])).toEqual([
      ["pinned", "Ask about the key.", 1],
      ["pinned", "Ask about the letter.", 2],
      ["pinned", "Leave.", 3],
    ]);
  }, 120_000);

  test("two pins on one stop: the option listed first wins and the other is not followed", () => {
    const { route } = preview(interrogation, 15, [pin(9), pin(7)]);
    const [choice] = route.decisions;
    expect(choice!.kind).toBe("pinned");
    expect(choice!.text).toBe("Show the photograph.");
    expect(choice!.notFollowed).toBe(true);
  }, 120_000);

  test("two pins on one stop: the gate of the pin that loses is not forced", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    * [First.]",
      "      Took first.",
      "    if key then",
      "      * [Second.]",
      "        Took second.",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 12, [pin(5), pin(8)]);
    expect(
      route.decisions.map((d) => [d.kind, d.text, Boolean(d.notFollowed)]),
    ).toEqual([["pinned", "First.", true]]);
  }, 120_000);

  test("the example of #1655 at line 21 with Tell the truth. pinned: Pinned 8, Forced 15, Clipped 18", () => {
    const { route } = preview(example, 21, [pin(8)]);
    expect(kindsAndLines(route)).toEqual([
      ["pinned", 8],
      ["forced", 15],
      ["clipped", 18],
    ]);
  }, 120_000);

  test("the example of #1655 at line 11 with Lie. pinned takes Show the photograph., the pin not followed", () => {
    const { route, count } = preview(example, 11, [pin(12)], "trust");
    expect(kindsAndLines(route)).toEqual([["auto", 10]]);
    expect(route.decisions[0]!.text).toBe("Show the photograph.");
    expect(route.decisions[0]!.notFollowed).toBe(true);
    expect(count).toBe(5);
  }, 120_000);

  test("a pin whose line holds no option is unresolved and ignored", () => {
    const { route } = preview(interrogation, 15, [pin(6), pin(5)]);
    expect(route.decisions[0]!.kind).toBe("pinned");
    expect(route.unresolvedPins).toEqual([pin(6)]);
  }, 120_000);
});


type Entry = [kind: string, line: string, forced?: boolean | number];

const HOLDERS: [form: string, block: string[], forced: Entry[]][] = [
  ["then part", ["if no then", "  * [Horse.]", "    Neigh.", "end"], [["forced", "if no then", true]]],
  [
    "elseif",
    ["if yes then", "  * [Cart.]", "elseif no then", "  * [Horse.]", "end"],
    [
      ["forced", "if yes then", false],
      ["forced", "if yes then", true],
    ],
  ],
  [
    "else",
    ["if yes then", "  * [Cart.]", "else", "  * [Horse.]", "end"],
    [["forced", "if yes then", false]],
  ],
  [
    "nested if",
    ["if no then", "  if none then", "    * [Horse.]", "  end", "end"],
    [
      ["forced", "if no then", true],
      ["forced", "if none then", true],
    ],
  ],
  ...["queue", "cycle", "chain"].flatMap((keyword) =>
    [2, 3].map((arm): [string, string[], Entry[]] => [
      `arm ${arm} of a ${keyword}`,
      [
        keyword,
        ...[1, 2, 3].map((n) => (n === arm ? "  | * [Horse.]" : `  | * [Cart ${n}.]`)),
        "end",
      ],
      [["forced", "| * [Horse.]", arm]],
    ]),
  ),
  [
    "match arm",
    ["match who", '  | "a" => * [Cart.]', '  | "b" => * [Horse.]', "end"],
    [["forced", '| "b" => * [Horse.]', 2]],
  ],
  [
    "plural arm",
    ["plural(count)", "  | one => * [Cart.]", "  | other => * [Horse.]", "end"],
    [["forced", "| other => * [Horse.]", 2]],
  ],
  ...[
    ["match who", '| "a" =>', '| "b" =>'],
    ["cycle", "|", "|"],
  ].map(([head, first, second]): [string, string[], Entry[]] => [
    `${head!.split(" ")[0]} arm with a local and statements before the option`,
    [
      head!,
      `  ${first} * [Cart.]`,
      `  ${second} local price = 4; count = 1`,
      "    * [Mule.]",
      "    * [Horse.]",
      "      count = price; items = {}",
      "      Neigh {price}.",
      "end",
    ],
    [["forced", `${second} local price = 4; count = 1`, 2]],
  ]),
];

const LOOPS: [form: string, block: string[]][] = [
  ["while", ["while count > 1 do", "  * [Horse.]", "  & count -= 1", "end"]],
  ["numeric for", ["for i = 2, count do", "  * [Horse.]", "end"]],
  ["for over a table", ["for _, item in ipairs(items) do", "  * [Horse.]", "end"]],
];

const GOATS = [1, 2, 3].map((n) => `| * [Goat ${n}.]`);

const indent = (block: readonly string[], by: string) => block.map((line) => by + line);

const menuScene = (name: string, before: readonly string[], after: readonly string[]) => [
  `scene ${name}`,
  "  choose",
  ...indent(before, "    "),
  "    * [Stay.]",
  "      Stayed.",
  ...indent(after, "    "),
  "    * [Leave.]",
  "  end",
  `  Left ${name}.`,
  "end",
  "",
];

const MENUS = [
  "store no = false",
  "store none = false",
  "store yes = true",
  'store who = "a"',
  "store count = 1",
  "store items = {}",
  "",
  ...LOOPS.flatMap(([, block], i) => [
    ...menuScene(`loop_before_${i}`, block, []),
    ...menuScene(`loop_after_${i}`, [], block),
  ]),
  ...HOLDERS.flatMap(([, block], i) => [
    ...menuScene(`before_${i}`, block, []),
    ...menuScene(`after_${i}`, [], block),
  ]),
  ...menuScene("shuffled", [], ["shuffle", ...indent(GOATS, "  "), "end"]),
];

let compiledMenus: ReturnType<typeof compileSrc> | undefined;

const pinnedInMenus = (scene: string, option: string): PreviewRoute => {
  const { compiler, program } = (compiledMenus ??= compileSrc(MENUS.join("\n")));
  const from = MENUS.indexOf(`scene ${scene}`);
  const lineOf = (text: string) =>
    MENUS.findIndex((line, i) => i >= from && line.includes(text));
  const game: any = newGame(program);
  game.setRoutePins([{ uri: URI, line: lineOf(option), offer: 1 }]);
  game.setStartFrom({ file: URI, line: lineOf(`Left ${scene}.`) });
  game.simulate();
  expect(game.simulation).toBe("success");
  return game.previewRouteOf(game.plannedRoute, {
    lineText: (uri: string, at: number) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri: string) => compiler.structureOf(uri),
    alternator: (uri: string, line: number, column: number) =>
      alternatorAt(compiler.documents, uri, line, column),
  });
};

const entriesOf = (route: PreviewRoute): Entry[] =>
  route.decisions.map((d) => {
    const line = MENUS[d.location.range.start.line]!.trim();
    const forced = d.arm ?? d.verdict;
    return forced === undefined ? [d.kind, line] : [d.kind, line, forced as boolean | number];
  });

const PLANNERS = [
  ["the faithful planner", faithfulBudget.nodes],
  ["the fallback planner", 0],
] as const;

describe.each(PLANNERS)("%s, given a pin on an option in each kind of block", (_, planned) => {
  const nodes = faithfulBudget.nodes;

  beforeEach(() => {
    faithfulBudget.nodes = planned;
  });

  afterEach(() => {
    faithfulBudget.nodes = nodes;
  });

  test.each(
    HOLDERS.flatMap(([form, block, forced], i) =>
      ["before", "after"].map(
        (place) => [form, place, `${place}_${i}`, block, forced] as const,
      ),
    ),
  )("in the %s, %s a plain option, is followed by forcing the way there", (_, _place, scene, block, forced) => {
    const pinned = block.find((line) => line.includes("Horse"))!.trim();
    const route = pinnedInMenus(scene, "Horse");
    expect(entriesOf(route)).toEqual([...forced, ["pinned", pinned]]);
    expect(route.decisions.some((d) => d.notFollowed)).toBe(false);
  }, 120_000);

  test("in an arm of a shuffle is followed, and forces every arm but the one the shuffle draws", () => {
    const routes = GOATS.map((_, i) => entriesOf(pinnedInMenus("shuffled", `Goat ${i + 1}.`)));
    const drawn = routes.findIndex((route) => route.length === 1);
    expect(drawn).toBeGreaterThanOrEqual(0);
    expect(routes).toEqual(
      GOATS.map((arm, i) =>
        i === drawn ? [["pinned", arm]] : [["forced", arm, i + 1], ["pinned", arm]],
      ),
    );
  }, 120_000);

  test.each(
    LOOPS.flatMap(([form], i) =>
      ["before", "after"].map((place) => [form, place, `loop_${place}_${i}`] as const),
    ),
  )("in a %s loop, %s a plain option, is followed by forcing one pass", (_, _place, scene) => {
    const route = pinnedInMenus(scene, "Horse");
    expect(route.decisions.map((d) => [d.kind, d.notFollowed])).toEqual([
      ["forced", undefined],
      ["pinned", undefined],
    ]);
  }, 120_000);
});

describe("a pin on an option in a block of its menu", () => {
  test.each([
    ["an `if` around the option", ["if i == 2 then", "  + [Horse.]", "    & horses += 1", "end"]],
    ["a `cycle`", ["cycle", "  | + [Mule.]", "  | + [Horse.]", "      & horses += 1", "end"]],
  ])("with %s, offered by itself on a loop's later pass, changes only that entry", (_, block) => {
    const lines = [
      "store horses = 0",
      "scene start",
      "  for i = 1, 2 do",
      "    choose",
      "      + [Leave.]",
      ...indent(block, "      "),
      "    end",
      "  end",
      "  if horses == 1 then",
      "    After.",
      "  end",
      "end",
      "",
    ];
    const target = lines.indexOf("    After.") + 1;
    const horse = lines.findIndex((line) => line.includes("[Horse.]")) + 1;
    const shown = (route: PreviewRoute) =>
      route.decisions.map((d) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]);
    const auto = preview(lines, target, [], "horses");
    expect(shown(auto.route)).toEqual([
      ["auto", "Leave.", false],
      ["auto", "Horse.", false],
    ]);
    const pinned = preview(lines, target, [pin(horse)], "horses");
    expect(shown(pinned.route)).toEqual([
      ["auto", "Leave.", false],
      ["pinned", "Horse.", false],
    ]);
    expect(pinned.count).toBe(1);
  }, 120_000);

  test("is not forced for a line of the menu that plays before the menu shows", () => {
    const lines = [
      "store no = false",
      "scene start",
      "  choose",
      "    * [Stay.]",
      "    if no then",
      "      * [Horse.]",
      "    end",
      "    The bell rings.",
      "    * [Leave.]",
      "  end",
      "end",
      "",
    ];
    expect(preview(lines, 8, [pin(6)]).route.decisions).toEqual([]);
  }, 120_000);

  test("is left, and nothing is forced, where the previewed line is under another option", () => {
    const lines = [
      "store no = false",
      "scene start",
      "  choose",
      "    * [Stay.]",
      "      Stayed.",
      "    if no then",
      "      * [Horse.]",
      "    end",
      "  end",
      "end",
      "",
    ];
    const [choice, ...rest] = preview(lines, 5, [pin(7)]).route.decisions;
    expect(rest).toEqual([]);
    expect([choice!.kind, choice!.text, choice!.notFollowed]).toEqual(["auto", "Stay.", true]);
    expect(choice!.unofferedPins).toEqual([pin(7)]);
  }, 120_000);

  test("leaves the route the search takes without it where another way never meets its menu", () => {
    const lines = [
      "store a = false",
      "store no = false",
      "store b = false",
      "scene start",
      "  if a then",
      "    choose",
      "      * [Shortcut.]",
      "        -> goal",
      "    end",
      "  end",
      "  choose",
      "    if no then",
      "      * [Horse.]",
      "        Dead end.",
      "        done",
      "    end",
      "    * [Leave.]",
      "      if b then",
      "        -> goal",
      "      end",
      "      done",
      "  end",
      "  label goal",
      "  Target.",
      "end",
      "",
    ];
    const taken = (pins: readonly ReturnType<typeof pin>[]) =>
      preview(lines, 24, [...pins]).route.decisions.map(({ kind, text }) => [kind, text.trim()]);
    expect(taken([])).toEqual([
      ["auto", "Leave."],
      ["forced", "b"],
    ]);
    expect(taken([pin(13)])).toEqual(taken([]));
  }, 120_000);

  test.each([
    [
      "a nested `if`",
      faithfulBudget.nodes,
      ["if no then", "  * [Horse.]", "    done", "  if no then", "    * [Goat.]", "  end", "end"],
      ["no", "no", "Goat."],
    ],
    [
      "a nested `if`",
      0,
      ["if no then", "  * [Horse.]", "    done", "  if no then", "    * [Goat.]", "  end", "end"],
      ["no", "no", "Goat."],
    ],
    [
      "an `if` after a plain option",
      0,
      ["* [Horse.]", "  done", "if no then", "  * [Goat.]", "end"],
      ["no", "Goat."],
    ],
  ])("is followed after a pin that cannot reach the line, in %s, with %d search nodes", (_, planned, menu, expected) => {
    const nodes = faithfulBudget.nodes;
    faithfulBudget.nodes = planned;
    try {
      const lines = [
        "store no = false",
        "scene start",
        "  choose",
        "    + [Stay.]",
        ...indent(menu, "    "),
        "  end",
        "  After.",
        "end",
        "",
      ];
      const lineOf = (text: string) => lines.findIndex((line) => line.includes(text)) + 1;
      const pins = [pin(lineOf("[Horse.]")), pin(lineOf("[Goat.]"))];
      const { route } = preview(lines, lineOf("After."), pins);
      expect(route.decisions.map((d) => d.text.trim())).toEqual(expected);
    } finally {
      faithfulBudget.nodes = nodes;
    }
  }, 120_000);

  test("is forced on a second visit, once the first took the menu's other pin", () => {
    const lines = [
      "store no = false",
      "scene start",
      "  -> stable ->",
      "  -> stable ->",
      "  After.",
      "end",
      "branch stable",
      "  choose",
      "    if no then",
      "      * [Horse.]",
      "    end",
      "    * [Goat.]",
      "    + [Leave.]",
      "  end",
      "  ->->",
      "end",
      "",
    ];
    const { route } = preview(lines, 5, [pin(10), pin(12)]);
    expect(route.decisions.map((d) => [d.kind, d.text.trim()])).toEqual([
      ["pinned", "Goat."],
      ["forced", "no"],
      ["pinned", "Horse."],
    ]);
  }, 120_000);

  const TWO_IFS = ["if no then", "  * [Goat.]", "end", "if no then", "  * [Mule.]", "end"];

  test.each([
    ["an `if` that skips it", TWO_IFS, ["if skip then", "  -> goal", "end"], []],
    ["an option that skips it", TWO_IFS, ["choose", "  * [Go on.]", "  * [Skip.]", "    -> goal", "end"], ["Go on."]],
  ])("does not make the route avoid a menu with two pins through %s", (_, pair, way, first) => {
    const lines = [
      "store no = false",
      "store skip = false",
      "scene start",
      ...indent(way, "  "),
      "  choose",
      "    + [Stay.]",
      ...indent(pair, "    "),
      "  end",
      "  label goal",
      "  After.",
      "end",
      "",
    ];
    const lineOf = (text: string) => lines.findIndex((line) => line.includes(text)) + 1;
    const { route } = preview(lines, lineOf("After."), [pin(lineOf("[Goat.]")), pin(lineOf("[Mule.]"))]);
    const taken = route.decisions.filter((d) => d.kind !== "forced");
    expect(taken.map((d) => d.text.trim())).toEqual([...first, "Goat."]);
    expect(route.decisions.filter((d) => d.kind === "forced")).toHaveLength(1);
  }, 120_000);

  test("does not force an `if` around the whole menu", () => {
    const lines = [
      "store no = false",
      "scene start",
      "  if no then",
      "    choose",
      "      * [Horse.]",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ];
    expect(preview(lines, 8, [pin(5)]).route.decisions).toEqual([]);
  }, 120_000);
});

describe.each(PLANNERS)("%s, given several pins", (_, planned) => {
  const nodes = faithfulBudget.nodes;

  afterEach(() => {
    faithfulBudget.nodes = nodes;
  });

  const routeTo = (lines: string[], target: string, pinned: string[]) => {
    faithfulBudget.nodes = planned;
    const lineOf = (text: string) => lines.findIndex((line) => line.includes(text)) + 1;
    const { route } = preview(lines, lineOf(target), pinned.map((option) => pin(lineOf(option))));
    return route.decisions.map((d) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]);
  };

  const steps = [1, 2, 3, 4].flatMap((n) => ["choose", `  + [Step ${n}.]`, "end"]);
  const stall = [
    "branch stall",
    "  choose",
    "    + [Leave.]",
    "    if visit == 2 then",
    "      + [Goat.]",
    "    end",
    "  end",
    "  & visit += 1",
    "  ->->",
    "end",
    "",
  ];

  test.each([
    ["in an `if`", ["if no then", "  * [Horse.]", "    -> stall ->", "    -> stall ->", "end"]],
    ["without one", ["* [Horse.]", "  -> stall ->", "  -> stall ->"]],
  ])("forces nothing for a pin that a later visit offers, met only through a pin %s", (form, horse) => {
    const lines = [
      "store no = false",
      "store visit = 1",
      "scene start",
      "  choose",
      "    * [Stay.]",
      ...indent(steps, "      "),
      ...indent(horse, "    "),
      "  end",
      "  After.",
      "end",
      ...stall,
    ];
    expect(routeTo(lines, "After.", ["[Horse.]", "[Goat.]"])).toEqual([
      ...(form === "in an `if`" ? [["forced", "no", false]] : []),
      ["pinned", "Horse.", false],
      ["auto", "Leave.", false],
      ["pinned", "Goat.", false],
    ]);
  }, 120_000);

  test("forces the `if` of a pin met only through another pin, where no visit offers it", () => {
    const lines = [
      "store no = false",
      "store none = false",
      "scene start",
      "  choose",
      "    * [Stay.]",
      ...indent(steps, "      "),
      "    if no then",
      "      * [Horse.]",
      "        choose",
      "          * [Trot.]",
      "          if none then",
      "            * [Canter.]",
      "          end",
      "        end",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ];
    expect(routeTo(lines, "After.", ["[Horse.]", "[Canter.]"])).toEqual([
      ["forced", "no", false],
      ["pinned", "Horse.", false],
      ["forced", "none", false],
      ["pinned", "Canter.", false],
    ]);
  }, 120_000);

  const clash = (first: string[], second: string[]) => [
    "store no = false",
    "scene start",
    "  choose",
    "    + [Stay.]",
    ...indent(first, "    "),
    "  end",
    "  choose",
    "    + [Go.]",
    ...indent(second, "    "),
    "  end",
    "  After.",
    "end",
    "",
  ];
  const HORSE = ["if no then", "  * [Horse.]", "end"];
  const PAIR = ["if no then", "  * [Goat.]", "end", "if no then", "  * [Mule.]", "end"];
  const PAIR_ROUTE = [
    ["forced", "no", false],
    ["pinned", "Goat.", true],
  ];
  const HORSE_ROUTE = [
    ["forced", "no", false],
    ["pinned", "Horse.", false],
  ];

  test.each([
    ["before", clash(HORSE, PAIR), [...HORSE_ROUTE, ...PAIR_ROUTE]],
    ["after", clash(PAIR, HORSE), [...PAIR_ROUTE, ...HORSE_ROUTE]],
  ])("follows a pin in an `if` %s a menu that can take only one of its two pins", (_place, lines, expected) => {
    expect(routeTo(lines, "After.", ["[Horse.]", "[Goat.]", "[Mule.]"])).toEqual(expected);
  }, 120_000);

  test.each([
    ["the `if` one", [...HORSE, "* [Goat.]"], HORSE_ROUTE],
    ["the plain one", ["* [Goat.]", ...HORSE], [["pinned", "Goat.", true]]],
  ])("with two pins on one menu, follows the one listed first: %s", (_first, menu, [...expected]) => {
    const route = routeTo(clash(menu, ["+ [On.]"]), "After.", ["[Horse.]", "[Goat.]"]);
    expect(route.slice(0, -1).map(([kind, text]) => [kind, text])).toEqual(
      expected.map(([kind, text]) => [kind, text]),
    );
  }, 120_000);

  test.each([
    ["after", ["+ [Leave.]"], []],
    ["before", [], ["+ [Leave.]"]],
  ])("follows a pin in an `if` %s a plain option on the visit that leads to the line", (_place, before, after) => {
    const lines = [
      "store no = false",
      "scene start",
      "  -> stable(-> dead) ->",
      "  -> stable(-> keep) ->",
      "  After.",
      "end",
      "branch stable(dest)",
      "  choose",
      ...indent(before, "    "),
      "    if no then",
      "      + [Horse.]",
      "        -> dest",
      "    end",
      ...indent(after, "    "),
      "  end",
      "  ->->",
      "end",
      "branch dead",
      "  done",
      "end",
      "branch keep",
      "  ->->",
      "end",
      "",
    ];
    expect(routeTo(lines, "After.", ["[Horse.]"])).toEqual([["auto", "Leave.", false], ...HORSE_ROUTE]);
  }, 120_000);

  test.each([
    ["first", [...HORSE, "* [Goat.]"]],
    ["last", ["* [Goat.]", ...HORSE]],
  ])("follows both pins of a menu met twice, with the `if` one listed %s", (_place, menu) => {
    const lines = [
      "store no = false",
      "scene start",
      "  -> stable ->",
      "  -> stable ->",
      "  After.",
      "end",
      "branch stable",
      "  choose",
      ...indent(menu, "    "),
      "    + [Leave.]",
      "  end",
      "  ->->",
      "end",
      "",
    ];
    const route = routeTo(lines, "After.", ["[Horse.]", "[Goat.]"]);
    expect(route.map(([kind, text]) => [kind, text]).filter(([kind]) => kind === "pinned").sort()).toEqual([
      ["pinned", "Goat."],
      ["pinned", "Horse."],
    ]);
    expect(route.filter(([kind]) => kind === "forced")).toEqual([["forced", "no", false]]);
  }, 120_000);

  test.each([
    ["a plain option", ["* [Goat.]", "  choose", "    + [Step 1.]", "  end"]],
    ["an option in a true `if`", ["if yes then", "  * [Goat.]", "    choose", "      + [Step 1.]", "    end", "end"]],
  ])("takes %s listed first through its own menu, and forces nothing for the second pin", (_form, goat) => {
    const lines = ["store yes = true", ...clash([...goat, ...HORSE], ["+ [On.]"])];
    expect(routeTo(lines, "After.", ["[Goat.]", "[Horse.]"])).toEqual([
      ["pinned", "Goat.", true],
      ["auto", "Step 1.", false],
      ["auto", "Go.", false],
    ]);
  }, 120_000);

  test("follows a pin whose option leads through more menus than the others", () => {
    const horse = ["if no then", "  * [Horse.]", ...indent(steps, "    "), "end"];
    expect(routeTo(clash(horse, []), "After.", ["[Horse.]"]).slice(0, 3)).toEqual([
      ...HORSE_ROUTE,
      ["auto", "Step 1.", false],
    ]);
  }, 120_000);

  test.each([
    ["two `if`s", ["if no then", "  * [Horse.]", "    done", "end", "if no then", "  * [Goat.]", "end"], "no"],
    [
      "an `elseif` and its `else`",
      ["if yes then", "  * [Cart.]", "elseif no then", "  * [Horse.]", "    done", "else", "  * [Goat.]", "end"],
      "yes",
    ],
  ])("follows the second pin of a menu where the line cannot be reached through the first, in %s", (_form, menu, forced) => {
    const lines = ["store yes = true", ...clash(menu, ["+ [On.]"])];
    expect(routeTo(lines, "After.", ["[Horse.]", "[Goat.]"]).slice(0, 2)).toEqual([
      ["forced", forced, false],
      ["pinned", "Goat.", true],
    ]);
  }, 120_000);
});

describe("the fallback planner, given a pin on an option in a block of its menu", () => {
  const nodes = faithfulBudget.nodes;

  afterEach(() => {
    faithfulBudget.nodes = nodes;
  });

  const visiting = (visits: number) => [
    "store visit = 1",
    "scene start",
    ...Array.from({ length: visits }, () => "  -> stall ->"),
    "  After.",
    "end",
    "branch stall",
    "  choose",
    "    + [Leave.]",
    "    if visit == 2 then",
    "      + [Horse.]",
    "    end",
    "  end",
    "  & visit += 1",
    "  ->->",
    "end",
    "",
  ];

  const fallbackRoute = (visits: number) => {
    faithfulBudget.nodes = 0;
    const lines = visiting(visits);
    const horse = lines.indexOf("      + [Horse.]") + 1;
    const { route } = preview(lines, lines.indexOf("  After.") + 1, [pin(horse)]);
    return route.decisions.map((d) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]);
  };

  test("forces nothing where a later visit offers the option by itself", () => {
    expect(fallbackRoute(2)).toEqual([
      ["auto", "Leave.", false],
      ["pinned", "Horse.", false],
    ]);
  }, 120_000);

  test("forces the `if` where no visit offers the option by itself", () => {
    expect(fallbackRoute(1)).toEqual([
      ["forced", "visit == 2", false],
      ["pinned", "Horse.", false],
    ]);
  }, 120_000);

  const fallbackPreview = (lines: string[], target: string, pinned: string[]) => {
    faithfulBudget.nodes = 0;
    const lineOf = (text: string) => lines.findIndex((line) => line.includes(text)) + 1;
    const { route } = preview(lines, lineOf(target), pinned.map((option) => pin(lineOf(option))));
    return route.decisions.map((d) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]);
  };

  const stable = [
    "store no = false",
    "scene start",
    "  choose",
    "    * [Stay.]",
    "      Stayed.",
    "    if no then",
    "      * [Horse.]",
    "    end",
    "    The bell rings.",
    "    * [Leave.]",
    "  end",
    "end",
    "",
  ];

  test("forces nothing where the previewed line is under another option", () => {
    expect(fallbackPreview(stable, "Stayed.", ["[Horse.]"])).toEqual([["auto", "Stay.", true]]);
  }, 120_000);

  test("forces nothing for a line of the menu that plays before the menu shows", () => {
    expect(fallbackPreview(stable, "The bell rings.", ["[Horse.]"])).toEqual([]);
  }, 120_000);

  test("forces only the `if` of the pin it follows", () => {
    const lines = [
      "store no = false",
      "store none = false",
      "scene start",
      "  choose",
      "    * [Stay.]",
      "    if no then",
      "      * [Horse.]",
      "    end",
      "  end",
      "  choose",
      "    * [Go.]",
      "      Went.",
      "    if none then",
      "      * [Goat.]",
      "    end",
      "  end",
      "end",
      "",
    ];
    expect(fallbackPreview(lines, "Went.", ["[Horse.]", "[Goat.]"])).toEqual([
      ["forced", "no", false],
      ["pinned", "Horse.", false],
      ["auto", "Go.", true],
    ]);
  }, 120_000);

  test("leaves the `if` of a pin that a later visit offers by itself", () => {
    const lines = visiting(2);
    lines.splice(lines.indexOf("  & visit += 1") - 1, 0, "    if visit == 9 then", "      + [Goat.]", "    end");
    expect(fallbackPreview(lines, "After.", ["[Goat.]", "[Horse.]"])).toEqual([
      ["forced", "visit == 9", false],
      ["pinned", "Goat.", false],
      ["pinned", "Horse.", false],
    ]);
  }, 120_000);
});
