import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { requireChunks } from "../harness/compileProgram";
import { globalOf } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

export function compileSrc(src: string) {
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
  return requireChunks(result.program);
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

const withStillClock = (run: () => void): void => {
  const readClock = performance.now;
  const time = performance.now();
  performance.now = () => time;
  try {
    run();
  } finally {
    performance.now = readClock;
  }
};

export function preview(
  program: unknown,
  lines: string[],
  label: string,
  store: string,
) {
  const game: any = newGame(program);
  game.setStartFrom({
    file: URI,
    line: lines.findIndex((l) => l.includes(label)),
  });
  withStillClock(() => game.simulate());
  return {
    reached: game.simulation === "success",
    value: globalOf(game.vm, store),
    fellBack: game.plannedRoute?.fallback === true,
  };
}

const scene = (...body: string[]) => [
  "",
  "scene start",
  ...body,
  "end",
  "",
];

const menuLoop = (passes: number) => [
  "store flag = false",
  "store total = 0",
  ...scene(
    `  for i = 1, ${passes} do`,
    "    choose",
    "    + [Left]",
    "      & total += 1",
    "    + [Right]",
    "      & total += 2",
    "    end",
    "  end",
    "  Middle beat.",
    "  if flag then",
    "    Target {total}.",
    "  end",
  ),
];

const menusAfterLoop = (menus: number) => {
  const body = ["  for i = 1, 3 do", "    total += i", "  end"];
  for (let m = 0; m < menus; m += 1) {
    body.push(
      "  choose",
      `  + [Left ${m}]`,
      "    & path = path * 2 + 1",
      `  + [Right ${m}]`,
      "    & path = path * 2 + 2",
      "  end",
    );
  }
  body.push("  Target total {total}.");
  return ["store total = 0", "store path = 0", ...scene(...body)];
};

const menusAfterSkippedBranch = (menus: number) => {
  const body = ["  if flag then", "    Target branch {total}.", "  end"];
  for (let m = 0; m < menus; m += 1) {
    body.push(
      "  choose",
      `  + [Left ${m}]`,
      "    & total += 1",
      `  + [Right ${m}]`,
      "    & total += 2",
      "  then",
      `    Menu ${m} done.`,
      "  end",
    );
  }
  return ["store flag = false", "store total = 0", ...scene(...body)];
};

const loopWithBranch = (passes: number) => [
  "store flag = false",
  "store total = 0",
  ...scene(
    `  for i = 1, ${passes} do`,
    "    if i % 3 == 0 then",
    "      total += 1",
    "    end",
    "  end",
    "  if flag then",
    "    Target total {total}.",
    "  end",
  ),
];

const conditionalChoice = () => {
  const menus: string[] = [];
  for (let m = 0; m < 12; m += 1) {
    menus.push(
      "  choose",
      `  + [Left ${m}]`,
      "    & path = path * 2 + 1",
      `  + [Right ${m}]`,
      "    & path = path * 2 + 2",
      "  end",
    );
  }
  const lines = [
    "store total = 0",
    "store pick = 0",
    "store path = 0",
    ...scene(
      "  for i = 1, 3 do",
      "    total += i",
      "  end",
      "  choose",
      "  if false then",
      "    + [Unavailable]",
      "      & pick = 1",
      "  end",
      "  + [Available]",
      "    & pick = 2",
      "  end",
      ...menus,
      "  total = total * 10 + pick",
      "  Target {total}.",
    ),
  ];
  return lines;
};

export const CASES: [string, string[], string, string, number | "main"][] = [
  [
    "a while loop inside a called function",
    [
      "store total = 0",
      ...scene("  & g()", "  Target total {total}."),
      "function g()",
      "  local n = 0",
      "  while n < 2 do",
      "    n = n + 1",
      "    total = total + n",
      "  end",
      "end",
      "",
    ],
    "Target total",
    "total",
    3,
  ],
  [
    "a loop of 600 menus",
    [
      "store total = 0",
      ...scene(
        "  for i = 1, 600 do",
        "    choose",
        "    + [Continue]",
        "      & total += 1",
        "    end",
        "  end",
        "  Target total {total}.",
      ),
    ],
    "Target total",
    "total",
    600,
  ],
  [
    "a loop of 40,000 passes with no beat",
    [
      "store total = 0",
      ...scene(
        "  for i = 1, 40000 do",
        "    total += 1",
        "  end",
        "  Target total {total}.",
      ),
    ],
    "Target total",
    "total",
    6000,
  ],
  [
    "a menu that can repeat forever",
    [
      "store total = 0",
      ...scene(
        "  choose",
        "  + [Again]",
        "    -> start",
        "  + [Leave]",
        "    Leaving.",
        "  end",
        "  Target total {total}.",
      ),
    ],
    "Target total",
    "total",
    0,
  ],
  [
    "a long call before the first condition",
    [
      "store total = 0",
      ...scene(
        "  & table.foreachi(table.create(150000, 1), function(k, v) total += v end)",
        "  if total > 0 then",
        "    Target total {total}.",
        "  end",
      ),
    ],
    "Target total",
    "total",
    150000,
  ],
  [
    "a skipped branch before a long loop",
    [
      "store flag = false",
      "store total = 0",
      ...scene(
        "  if flag then",
        "    Inside the branch {total}.",
        "  end",
        "  for i = 1, 400000 do",
        "    total += 1",
        "  end",
        "  After the loop.",
      ),
    ],
    "Inside the branch",
    "total",
    "main",
  ],
  [
    "a skipped branch beside a loop of heavy calls that never ends",
    [
      "store flag = false",
      "store total = 0",
      ...scene(
        "  if flag then",
        "    Target branch {total}.",
        "  else",
        "    while true do",
        "      & table.foreachi(table.create(10000, 1), function(k, v) total += v end)",
        "    end",
        "  end",
      ),
    ],
    "Target branch",
    "total",
    "main",
  ],
  [
    "a loop inside a forced branch",
    [
      "store flag = false",
      "store total = 0",
      ...scene(
        "  if flag then",
        "    for i = 1, 3 do",
        "      total += i",
        "    end",
        "    Target total {total}.",
        "  end",
      ),
    ],
    "Target total",
    "total",
    6,
  ],
  [
    "a loop that never ends inside a branch after the line's",
    [
      "store flag = false",
      "store other = false",
      "store laps = 0",
      "store total = 0",
      ...scene(
        "  if other then",
        "    Target total {total}.",
        "  end",
        "  if flag then",
        "    while true do",
        "      laps += 1",
        "    end",
        "  end",
      ),
    ],
    "Target total",
    "total",
    0,
  ],
  [
    "nested forced branches before a loop that never ends",
    [
      "store flag = false",
      "store a = false",
      "store b = false",
      "store laps = 0",
      "store total = 0",
      ...scene(
        "  if a then",
        "    if b then",
        "      Target total {total}.",
        "    end",
        "  end",
        "  if flag then",
        "    while true do",
        "      laps += 1",
        "      if laps % 2 == 0 then",
        "        total += 1",
        "      end",
        "    end",
        "  end",
      ),
    ],
    "Target total",
    "total",
    "main",
  ],
  [
    "a loop of 5,000 passes with a branch in it",
    loopWithBranch(5000),
    "Target total",
    "total",
    1665,
  ],
  [
    "a loop of 60,000 passes with a branch in it",
    loopWithBranch(60000),
    "Target total",
    "total",
    1578,
  ],
  [
    "an assertion that holds on one choice only",
    [
      "store total = 0",
      ...scene(
        "  choose",
        "  + [Safe]",
        "    & total = 1",
        "  + [Unsafe]",
        "    & total = 2",
        "  end",
        "  if false then",
        "    & assert(total == 1, 'safe only')",
        "    Target {total}.",
        "  end",
      ),
    ],
    "Target",
    "total",
    1,
  ],
  [
    "a condition that holds on one choice only",
    [
      "store total = 0",
      ...scene(
        "  choose",
        "  + [Safe]",
        "    & total = 1",
        "  + [Unsafe]",
        "    & total = 2",
        "  end",
        "  if false then",
        "    if total == 1 then",
        "      Target {total}.",
        "    end",
        "  end",
      ),
    ],
    "Target",
    "total",
    1,
  ],
  [
    "an assertion that holds on one pass's choice only",
    [
      "store total = 0",
      "store path = 0",
      ...scene(
        "  for i = 1, 3 do",
        "    choose",
        "    + [A]",
        "      & path = 1",
        "    + [B]",
        "      & path = 2",
        "    end",
        "    if false then",
        "      & assert(path == 1 and i == 2, 'A on pass 2 only')",
        "      Target {total} {path}.",
        "    end",
        "    total += i",
        "  end",
      ),
    ],
    "Target",
    "total",
    1,
  ],
  [
    "a break inside a loop",
    [
      "store total = 0",
      ...scene(
        "  for i = 1, 3 do",
        "    if i == 3 then",
        "      break",
        "    end",
        "    total += i",
        "  end",
        "  Target {total}.",
      ),
    ],
    "Target",
    "total",
    3,
  ],
  [
    "a branch around a loop",
    [
      "store total = 0",
      "store go = true",
      ...scene(
        "  if go then",
        "    for i = 1, 3 do",
        "      total += i",
        "    end",
        "  end",
        "  Target {total}.",
      ),
    ],
    "Target",
    "total",
    6,
  ],
  [
    "a loop in a choose block's preamble",
    [
      "store total = 0",
      ...scene(
        "  choose",
        "    for i = 1, 3 do",
        "      total += i",
        "      + Pick {i}",
        "    end",
        "  end",
        "  Target {total}.",
      ),
    ],
    "Target",
    "total",
    6,
  ],
  [
    "menus inside a condition after a loop",
    [
      "store total = 0",
      ...scene(
        "  for i = 1, 3 do",
        "    total += i",
        "  end",
        "  Middle beat.",
        "  Another middle beat.",
        "  if total > 0 then",
        "    choose",
        "    + [Only 0]",
        "      Picked.",
        "    end",
        "    choose",
        "    + [Only 1]",
        "      Picked.",
        "    end",
        "  end",
        "  Target total {total}.",
      ),
    ],
    "Target total",
    "total",
    6,
  ],
  ["eight menus after a loop", menusAfterLoop(8), "Target total", "total", 6],
  [
    "twelve menus after a loop",
    menusAfterLoop(12),
    "Target total",
    "total",
    6,
  ],
  [
    "six menus after a skipped branch",
    menusAfterSkippedBranch(6),
    "Target branch",
    "total",
    0,
  ],
  [
    "a loop of 10 menus before a skipped branch",
    menuLoop(10),
    "Target",
    "total",
    10,
  ],
  [
    "a loop of 20 menus before a skipped branch",
    menuLoop(20),
    "Target",
    "total",
    "main",
  ],
  [
    "a loop of 40 menus before a skipped branch",
    menuLoop(40),
    "Target",
    "total",
    "main",
  ],
  [
    "a choice with a condition before twelve menus",
    conditionalChoice(),
    "Target",
    "total",
    "main",
  ],
];
