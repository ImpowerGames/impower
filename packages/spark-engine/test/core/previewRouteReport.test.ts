import { describe, expect, test } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type {
  PreviewRoute,
  ScriptSource,
} from "../../src/game/core/types/PreviewRoute";
import { expandLineRanges } from "../../src/game/core/utils/executedLineRanges";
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

function preview(
  lines: string[],
  line: number,
  counted?: string,
): { route: PreviewRoute; count: unknown } {
  const { compiler, program } = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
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

function executedLinesAt(lines: string[], line: number): number[] {
  const { program } = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
  game.setStartFrom({ file: URI, line: line - 1 });
  game.simulate();
  expect(game.simulation).toBe("success");
  const ranges = game._reporter.executedParams().executedLines?.[URI]?.ranges ?? [];
  return expandLineRanges(ranges).map((l: number) => l + 1);
}

const kindsAndLines = (route: PreviewRoute) =>
  route.decisions.map((d) => [d.kind, d.location.range.start.line + 1]);

const interrogation = [
  "store trust = 0",
  "store clues = 0",
  "",
  "scene interrogation",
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

describe("the route the preview reports", () => {
  test("the example of #1655 at line 21: an Auto choice that passes the condition and a Clipped loop", () => {
    const { route, count } = preview(interrogation, 21, "clues");
    expect(route.start.scene).toBe("interrogation");
    expect(route.start.location.range.start.line + 1).toBe(4);
    expect(route.target.range.start.line + 1).toBe(21);
    expect(kindsAndLines(route)).toEqual([
      ["auto", 10],
      ["clipped", 18],
    ]);
    const [choice, loop] = route.decisions;
    expect(choice!.text).toBe("Show the photograph.");
    expect(choice!.meeting).toBe(1);
    expect(loop!.verdict).toBe(false);
    expect(loop!.passes).toBe(count);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(40000);
  }, 120_000);

  test("the executed lines at line 21 of #1655's example leave out the options the route did not take", () => {
    expect(executedLinesAt(interrogation, 21)).toEqual([
      6, 7, 10, 11, 15, 17, 18, 19, 21,
    ]);
  }, 120_000);

  test("the executed lines in the first and the last option's body light only that option", () => {
    expect(executedLinesAt(interrogation, 9)).toEqual([6, 7, 8, 9, 15, 23]);
    expect(executedLinesAt(interrogation, 13)).toEqual([6, 7, 12, 13, 15, 23]);
  }, 120_000);

  test("the executed lines leave out an option its condition hid and keep the option the route took", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "        You show the key.",
      "    end",
      "    * [Knock.]",
      "      You knock.",
      "  end",
      "  The door opens.",
      "end",
      "",
    ];
    expect(executedLinesAt(lines, 12)).toEqual([4, 5, 9, 10, 12]);
  }, 120_000);

  test("a loop the search leaves part way inside a forced branch is clipped after the passes it ran", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  if flag then",
      "    for i = 1, 40000 do",
      "      total += 1",
      "    end",
      "    Inside the branch {total}.",
      "  end",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 9, "total");
    expect(kindsAndLines(route)).toEqual([
      ["forced", 5],
      ["clipped", 6],
    ]);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(40000);
    expect(route.decisions[1]!.passes).toBe(count);
  }, 120_000);

  test("a while loop left by its test or by a forced break is clipped after the passes it ran", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  if flag then",
      "    while total >= 0 do",
      "      total += 1",
      "      if total > 1000000 then",
      "        break",
      "      end",
      "    end",
      "    Inside the branch {total}.",
      "  end",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 12, "total");
    expect(route.decisions.map((d) => d.kind)).toEqual(["forced", "clipped"]);
    expect(route.decisions[0]!.location.range.start.line + 1).toBe(5);
    expect(route.decisions[1]!.location.range.start.line + 1).toBe(6);
    expect(count).toBeGreaterThan(0);
    expect(route.decisions[1]!.passes).toBe(count);
  }, 120_000);

  test("an endless repeat loop is clipped after the passes its route ran", () => {
    const lines = [
      "store total = 0",
      "",
      "scene start",
      "  repeat",
      "    total += 1",
      "  until false",
      "  Target {total}.",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 7, "total");
    expect(kindsAndLines(route)).toEqual([["clipped", 4]]);
    expect(count).toBeGreaterThan(1);
    expect(route.decisions[0]!.passes).toBe(count);
  }, 120_000);

  test("a forced break in an endless loop is a clipped loop", () => {
    const lines = [
      "store total = 0",
      "",
      "scene start",
      "  repeat",
      "    total += 1",
      "    if total > 1000000 then",
      "      break",
      "    end",
      "  until false",
      "  Target {total}.",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 10, "total");
    expect(kindsAndLines(route)).toEqual([["clipped", 4]]);
    expect(count).toBeGreaterThan(1);
    expect(route.decisions[0]!.passes).toBe(count);
  }, 120_000);

  test("a forced branch inside a loop that stays in the loop is forced", () => {
    const lines = [
      "store total = 0",
      "",
      "scene start",
      "  for i = 1, 3 do",
      "    total += 1",
      "    if total > 10 then",
      "      Inside the loop {total}.",
      "    end",
      "  end",
      "end",
      "",
    ];
    const { route } = preview(lines, 7);
    expect(kindsAndLines(route)).toEqual([["forced", 6]]);
    expect(route.decisions[0]!.text).toBe("total > 10");
  }, 120_000);

  test("a forced branch inside a loop that calls a function written elsewhere is forced", () => {
    const lines = [
      "store flag = false",
      "store count = 0",
      "function g()",
      "  if true then",
      "    return 1",
      "  end",
      "  return 2",
      "end",
      "",
      "scene start",
      "  for i = 1, 3 do",
      "    if flag then",
      "      count += g()",
      "      Target {count}.",
      "    end",
      "  end",
      "end",
      "",
    ];
    const { route, count } = preview(lines, 14, "count");
    expect(count).toBe(1);
    expect(kindsAndLines(route)).toEqual([["forced", 12]]);
    expect(route.decisions[0]!.text).toBe("flag");
  }, 120_000);

  test("a hub menu met twice says which time each option was offered", () => {
    const lines = [
      "store asked = 0",
      "",
      "scene start",
      "  while asked < 2 do",
      "    choose",
      "    + [Ask about the key.]",
      "      & asked += 1",
      "    + [Ask about the letter.]",
      "      & asked += 1",
      "    end",
      "  end",
      "  Done asking.",
      "end",
      "",
    ];
    const { route } = preview(lines, 12);
    expect(kindsAndLines(route)).toEqual([
      ["auto", 6],
      ["auto", 6],
    ]);
    expect(route.decisions.map((d) => d.text)).toEqual([
      "Ask about the key.",
      "Ask about the key.",
    ]);
    expect(route.decisions.map((d) => d.meeting)).toEqual([1, 2]);
  }, 120_000);

  test("the executed lines leave out an untaken option written inside a block of the menu's preamble", () => {
    const lines = [
      "scene start",
      "  choose",
      "    if true then",
      "      do",
      "        local x = 1",
      "        * Inner {x}",
      "          Chose inner {x}.",
      "      end",
      "    end",
      "    * Outer",
      "      Chose outer.",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const outer = executedLinesAt(lines, 11);
    expect(outer).toEqual(expect.arrayContaining([2, 3, 4, 5, 10, 11]));
    expect(outer).not.toContain(6);
    const inner = executedLinesAt(lines, 7);
    expect(inner).toEqual(expect.arrayContaining([2, 3, 4, 5, 6, 7]));
    expect(inner).not.toContain(10);
  }, 120_000);

  test("the executed lines leave out an option whose preamble branch never ran", () => {
    const lines = [
      "scene start",
      "  choose",
      "    do",
      "      local x = 1",
      "      if false then",
      "        * Hidden",
      "          Hidden body.",
      "      end",
      "    end",
      "    * Visible",
      "      Visible body.",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const reached = executedLinesAt(lines, 11);
    expect(reached).toEqual(expect.arrayContaining([2, 3, 4, 5, 10, 11]));
    expect(reached).not.toContain(6);
  }, 120_000);

  test("the executed lines of a hub menu met twice light each option a meeting took and no other", () => {
    const hub = (bullet: string) => [
      "store asked = 0",
      "",
      "scene start",
      "  while asked < 2 do",
      "    choose",
      `    ${bullet} [Ask about the key.]`,
      "      & asked += 1",
      `    ${bullet} [Ask about the letter.]`,
      "      & asked += 1",
      "    end",
      "  end",
      "  Done asking.",
      "end",
      "",
    ];
    const sticky = executedLinesAt(hub("+"), 12);
    expect(sticky).toEqual(expect.arrayContaining([5, 6, 7, 12]));
    expect(sticky).not.toContain(8);
    expect(sticky).not.toContain(9);
    const once = executedLinesAt(hub("*"), 12);
    expect(once).toEqual(expect.arrayContaining([5, 6, 7, 8, 9, 12]));
  }, 120_000);

  const loopInChoose = (header: string, body: string[]) => [
    "store no = false",
    "scene start",
    "  choose",
    "    + [Boat.]",
    "      You sail.",
    `    ${header}`,
    "      + [Horse.]",
    ...body,
    "    end",
    "  end",
    "  After.",
    "end",
    "",
  ];

  const textsAndLines = (route: PreviewRoute) =>
    route.decisions.map((d) => [d.kind, d.text, d.location.range.start.line + 1]);

  test.each([
    ["while no do", "no", ["        You ride.", "        & no = false"]],
    ["for i = 1, 0 do", "for i = 1, 0", ["        You ride."]],
    ["for _, v in {} do", "for _, v in {}", ["        You ride."]],
  ])("a forced `%s` standing in a choose is named by its own line", (header, text, body) => {
    const { route } = preview(loopInChoose(header, body), 8);
    expect(textsAndLines(route)).toEqual([
      ["forced", text, 6],
      ["auto", "Horse.", 7],
    ]);
  }, 120_000);

  const forInScene = (items: string, ...body: string[]) => [
    "store k = 0",
    "store no = false",
    "scene start",
    `  for _, v in ${items} do`,
    ...body,
    "  end",
    "  After.",
    "end",
    "",
  ];

  test.each([
    ["with nothing to loop over", forInScene("{}", "    You ride."), 5],
    [
      "after the passes it ran by itself",
      forInScene("{1, 2}", "    & k += 1", "    if k == 3 then", "      Third.", "    end"),
      7,
    ],
  ])("a `for … in` forced into a pass %s is a forced condition", (_, lines, line) => {
    const { route } = preview(lines, line);
    expect(route.decisions.map((d) => [d.kind, d.location.range.start.line + 1, d.verdict, d.passes])).toEqual([
      ["forced", 4, true, undefined],
    ]);
  }, 120_000);

  test.each([
    ["before any pass", forInScene("{1, 2}", "    Loop.", "    done"), 0],
    [
      "in its first pass",
      forInScene("{1, 2}", "    if no then", "      break", "    end", "    Loop.", "    done"),
      1,
    ],
    [
      "in its first pass, after a nested `for … in` ended by itself",
      forInScene(
        "{1, 2}",
        "    for _, w in {1, 2} do",
        "      & k += 1",
        "    end",
        "    if no then",
        "      break",
        "    end",
        "    Loop.",
        "    done",
      ),
      1,
    ],
  ])("a `for … in` the preview stops %s is clipped with the passes it ran", (_, lines, passes) => {
    const { route } = preview(lines, lines.indexOf("  After.") + 1);
    expect(route.decisions.map((d) => [d.kind, d.location.range.start.line + 1, d.passes])).toEqual([
      ["clipped", 4, passes],
    ]);
  }, 120_000);

  test("a `for … in` that never ends by itself is clipped with every pass it ran", () => {
    const lines = forInScene("function() return 1 end", "    & k += 1");
    const { route, count } = preview(lines, lines.indexOf("  After.") + 1, "k");
    expect(route.decisions.map((d) => [d.kind, d.location.range.start.line + 1])).toEqual([["clipped", 4]]);
    expect(route.decisions[0]?.passes).toBeGreaterThan(1);
    expect(route.decisions[0]?.passes).toBe(count);
  }, 120_000);

  const doInChoose = [
    "store no = false",
    "scene start",
    "  choose",
    "    + [Boat.]",
    "      You sail.",
    "    do",
    "      if no then",
    "        & no = true",
    "        + [Horse.]",
    "          You ride.",
    "      end",
    "    end",
    "  end",
    "end",
    "",
  ];

  test("the executed lines hold the header of a `do` standing in a choose, and no statement a branch in it skipped", () => {
    const reached = executedLinesAt(doInChoose, 5);
    expect(reached).toEqual(expect.arrayContaining([3, 4, 5, 6, 7]));
    expect(reached).not.toContain(8);
    expect(reached).not.toContain(9);
  }, 120_000);

  test("a branch forced in a `do` standing in a choose forces every line it ran", () => {
    const { route } = preview(doInChoose, 10);
    const ranges = Object.values(route.forcedLines ?? {}).flat();
    expect(expandLineRanges(ranges).map((l) => l + 1)).toEqual([8, 9, 10]);
  }, 120_000);

  test("a forced loop in an `if` standing in a choose is named by the loop's line", () => {
    const lines = [
      "store no = false",
      "scene start",
      "  choose",
      "    if not no then",
      "      while no do",
      "        + [Horse.]",
      "          You ride.",
      "          & no = false",
      "      end",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 7);
    expect(textsAndLines(route)).toEqual([
      ["forced", "no", 5],
      ["auto", "Horse.", 6],
    ]);
  }, 120_000);

  const skippedLoop = (header: string) => [
    "store no = false",
    "scene start",
    "  choose",
    `    ${header}`,
    "      + [Horse.]",
    "        -> other",
    "    end",
    "  end",
    "  After.",
    "end",
    "scene other",
    "  Other.",
    "end",
    "",
  ];

  test.each([
    ["while not no do", "not no"],
    ["for i = 1, 3 do", "for i = 1, 3"],
    ["for _, v in {1, 2} do", "for _, v in {1, 2}"],
  ])("a `%s` standing in a choose and skipped by the preview is clipped at its own line", (header, text) => {
    const { route } = preview(skippedLoop(header), 9);
    expect(textsAndLines(route)).toEqual([["clipped", text, 4]]);
    expect(route.decisions[0]?.passes).toBe(0);
  }, 120_000);

  test("a loop before the options of a choose is clipped at its own line", () => {
    const lines = [
      "store n = 0",
      "scene start",
      "  choose",
      "    while true do",
      "      & n += 1",
      "    end",
      "    + [Horse.]",
      "      You ride.",
      "  end",
      "end",
      "",
    ];
    const { route } = preview(lines, 8);
    expect(textsAndLines(route)).toEqual([
      ["clipped", "true", 4],
      ["auto", "Horse.", 7],
    ]);
  }, 120_000);

  test("the executed lines hold the header of a loop standing in a choose, and not its option when the loop is skipped", () => {
    const entered = executedLinesAt(
      loopInChoose("while no do", ["        You ride.", "        & no = false"]),
      8,
    );
    expect(entered).toEqual(expect.arrayContaining([3, 6, 7, 8]));
    expect(entered).not.toContain(5);
    const skipped = executedLinesAt(skippedLoop("for i = 1, 3 do"), 9);
    expect(skipped).toEqual(expect.arrayContaining([3, 4, 9]));
    expect(skipped).not.toContain(5);
    expect(skipped).not.toContain(6);
  }, 120_000);

  test("a line the program reaches on its own reports no forced or clipped decision", () => {
    const lines = [
      "store total = 0",
      "",
      "scene start",
      "  for i = 1, 3 do",
      "    total += 1",
      "  end",
      "  if total > 2 then",
      "    Target {total}.",
      "  end",
      "end",
      "",
    ];
    const { route } = preview(lines, 8);
    expect(route.decisions).toEqual([]);
    expect(route.start.scene).toBe("start");
    expect(route.target.range.start.line + 1).toBe(8);
  }, 120_000);
});
