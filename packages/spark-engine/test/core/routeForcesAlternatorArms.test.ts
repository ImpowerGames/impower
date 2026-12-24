import { describe, expect, test } from "vitest";
import {
  lastSearchStats,
  planRoute,
  planRouteFallback,
  type RoutePlan,
} from "@impower/sparkdown/src/route";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { countedPlaces } from "@impower/sparkdown/src/program/rootStartingValues";
import { globalOf } from "@impower/sparkdown/test/vmReads";
import type { PreviewRouteDecision } from "../../src/game/core/types/PreviewRoute";
import { compileSrc, newGame, shown, URI } from "../harness/startingValuesGame";

const TIMEOUT = 120_000;

const lineOf = (lines: readonly string[], label: string) =>
  lines.findIndex((line) => line.includes(label));

let compiled: { text: string; result: ReturnType<typeof compileSrc> } | undefined;

const compiledOnce = (text: string) => {
  if (compiled?.text !== text) {
    compiled = { text, result: compileSrc(text) };
  }
  return compiled.result;
};

const gameAt = (lines: readonly string[], label: string) => {
  const { compiler, program } = compiledOnce(lines.join("\n"));
  const game: any = newGame(program);
  game.setStartFrom({ file: URI, line: lineOf(lines, label) });
  return { game, compiler, root: program.chunks! };
};

const routesTo = (lines: readonly string[], label: string) => {
  const { game, root } = gameAt(lines, label);
  const to = game.startAddress!;
  const faithful = planRoute(game.vm, root, "start", to);
  const endReason = lastSearchStats.endReason;
  const fallback = planRouteFallback(game.vm, root, "start", to);
  return { to, faithful, fallback, endReason };
};

const forcedSites = (route: RoutePlan) =>
  route.decisions.filter((d) => d.kind === "condition" && d.departs);

const expectRouted = (lines: readonly string[], label: string) => {
  const { to, faithful, fallback } = routesTo(lines, label);
  expect(faithful).not.toBeNull();
  expect(faithful!.fallback).toBeUndefined();
  expect(faithful!.steps.at(-1)?.address).toBe(to);
  expect(fallback).not.toBeNull();
  expect(fallback!.steps.at(-1)?.address).toBe(to);
  const { game } = gameAt(lines, label);
  game.simulate();
  expect(game.simulation).toBe("success");
  expect(game.plannedRoute.from).toBe("start");
  expect(globalOf(game.vm, "gold")).toBe(5);
  return faithful!;
};

const expectUnrouted = (lines: readonly string[], label: string) => {
  const { faithful, fallback, endReason } = routesTo(lines, label);
  expect(faithful).toBeNull();
  expect(endReason).toBe("exhausted");
  expect(fallback).toBeNull();
};

const entries = (lines: readonly string[], label: string) => {
  const { game, compiler } = gameAt(lines, label);
  game.simulate();
  expect(game.simulation).toBe("success");
  const { decisions } = game.previewRouteOf(game.plannedRoute, {
    lineText: (uri: string, at: number) =>
      compiler.documents.get(uri)?.getLineText(at),
    structure: (uri: string) => compiler.structureOf(uri),
    alternator: (uri: string, line: number, column: number) =>
      alternatorAt(compiler.documents, uri, line, column),
  });
  return decisions.map((d: PreviewRouteDecision) => [
    d.kind,
    d.text,
    d.arm ?? d.verdict,
    lines[d.location.range.start.line]!.trim(),
  ]);
};

const scene = (...body: string[]) => [
  "store gold = 1",
  "store never = false",
  "store mood = 9",
  "",
  "scene start",
  "  gold = 5",
  ...body,
  "end",
  "",
];

const alternator = (head: string, arms: readonly string[]) => [
  `  ${head}`,
  ...arms.map((arm) => `    | ${arm}`),
  "  end",
];

const THREE = ["First arm {gold}.", "Second arm {gold}.", "Third arm {gold}."];

const KEYWORDS = ["queue", "cycle", "chain", "shuffle"];

const DOORS = [
  "  -> door",
  "  branch hall",
  "    The hall is empty.",
  "  end",
  "  branch vault",
  "    Raffles waits with {gold}.",
  "  end",
  "  branch study",
  "    Bunny reads with {gold}.",
  "  end",
];

describe("the route search forces any arm of an alternator from the scene's top", () => {
  for (const keyword of KEYWORDS) {
    test(`each arm of a ${keyword}`, () => {
      for (const arm of THREE) {
        expectRouted(scene(...alternator(keyword, THREE)), arm);
      }
    }, TIMEOUT);

    test(`an arm of a ${keyword} inside another one's arm`, () => {
      const lines = scene(
        "  cycle",
        "    | Outer.",
        "    |",
        `      ${keyword}`,
        ...THREE.map((arm) => `        | ${arm}`),
        "      end",
        "    | Last.",
        "  end",
      );
      for (const arm of THREE) {
        expectRouted(lines, arm);
      }
    }, TIMEOUT);

    test(`an arm of a ${keyword} inside an if that is false`, () => {
      const lines = scene(
        "  if never then",
        ...alternator(keyword, THREE).map((line) => `  ${line}`),
        "  end",
      );
      for (const arm of THREE) {
        expectRouted(lines, arm);
      }
    }, TIMEOUT);

    test(`a ${keyword} whose value picks a branch`, () => {
      const lines = scene(
        `  local door = ${keyword} | -> hall | -> vault | -> study end`,
        ...DOORS,
      );
      for (const line of ["The hall", "Raffles waits", "Bunny reads"]) {
        expectRouted(lines, line);
      }
    }, TIMEOUT);
  }

  test("an alternator in a function isn't forced", () => {
    expectUnrouted(
      [
        ...scene("  local door = pick()", ...DOORS),
        "function pick()",
        "  return cycle | -> hall | -> vault | -> study end",
        "end",
        "",
      ],
      "Raffles waits",
    );
  }, TIMEOUT);

  test("an alternator in the condition of an if leaves the if to be forced", () => {
    const lines = scene(
      "  if (cycle | false | true end) then",
      "    Inside {gold}.",
      "  end",
    );
    const route = expectRouted(lines, "Inside");
    expect(route.decisions).toHaveLength(1);
    expect(entries(lines, "Inside")).toEqual([
      ["forced", "(cycle | false | true end)", true, lines[6]!.trim()],
    ]);
  }, TIMEOUT);
});

describe("an arm the scene gets to by itself is not forced", () => {
  test("on a later pass of a loop", () => {
    const lines = scene(
      "  for i = 1, 3 do",
      ...alternator("cycle", THREE).map((line) => `  ${line}`),
      "  end",
    );
    expect(forcedSites(expectRouted(lines, "Third arm"))).toEqual([]);
    expect(entries(lines, "Third arm")).toEqual([]);
  }, TIMEOUT);

  test("when Visits in the Starting values sets the count", () => {
    const lines = scene(...alternator("cycle", THREE));
    const { game, root } = gameAt(lines, "Third arm");
    const [place] = countedPlaces(root).filter((p) => p.kind === "alternator" && p.uri === URI);
    game.setStartingValues({ start: { [place!.key]: "2" } });
    game.simulate();
    expect(game.simulation).toBe("success");
    expect(shown(game).trim()).toBe("Third arm 5.");
    expect(forcedSites(game.plannedRoute)).toEqual([]);
  }, TIMEOUT);
});

describe("an alternator whose arms all go elsewhere", () => {
  const lines = (keyword: string) =>
    scene(
      `  ${keyword}`,
      "    | -> hall",
      "    | -> vault",
      "  end",
      "  After {gold}.",
      "  branch hall",
      "    Hall.",
      "  end",
      "  branch vault",
      "    Vault.",
      "  end",
    );

  for (const keyword of ["cycle", "chain", "shuffle"]) {
    test(`leaves no route past a ${keyword}`, () => {
      expectUnrouted(lines(keyword), "After");
    }, TIMEOUT);
  }

  test("leaves a route past a queue, which can run out of arms", () => {
    expectRouted(lines("queue"), "After");
    expect(entries(lines("queue"), "After")).toEqual([
      ["forced", "queue", "past", "queue"],
    ]);
  }, TIMEOUT);
});

test("a forced arm counts as one visit, so the next visit shows the arm the game would show", () => {
  const lines = scene(
    "  -> ask",
    "  branch ask",
    "    local again = false",
    "    cycle",
    "      | First.",
    "      | Second.",
    "      |",
    "        again = true",
    "        Third.",
    "    end",
    "    if again then",
    "      -> ask",
    "    end",
    "  end",
  );
  const { game } = gameAt(lines, "Third.");
  game.simulate();
  expect(game.simulation).toBe("success");
  expect(shown(game).trim()).toBe("Third.");
  game.vm.run();
  expect(shown(game).trim()).toBe("Second.");
}, TIMEOUT);

describe("the route list names the arm the preview forced", () => {
  const block = (head: string, arms: readonly string[], label: string) => () => {
    const lines = scene(...alternator(head, arms));
    const at = arms.findIndex((arm) => arm.includes(label));
    expect(entries(lines, label)).toEqual([
      ["forced", head, at + 1, `| ${arms[at]}`],
    ]);
  };

  const KEYED = ["1 => One.", "2 => Two.", "3 => Three."];

  test("the middle arm of a cycle", block("cycle", THREE, "Second"), TIMEOUT);
  test("the last arm of a chain", block("chain", THREE, "Third"), TIMEOUT);
  test("the last arm of a queue", block("queue", THREE, "Third"), TIMEOUT);
  test("the middle arm of a match", block("match mood", KEYED, "Two"), TIMEOUT);
  test("the last arm of a match", block("match mood", KEYED, "Three"), TIMEOUT);
  test(
    "the arm of a match that takes any other value",
    () => {
      const lines = scene(
        "  mood = 1",
        ...alternator("match mood", ["1 => One.", "2 => Two.", "other => Rest."]),
      );
      expect(entries(lines, "Rest")).toEqual([
        ["forced", "match mood", 3, "| other => Rest."],
      ]);
    },
    TIMEOUT,
  );
  test(
    "a match past all its arms",
    () => {
      const lines = scene(
        "  mood = 1",
        "  match mood",
        "    | 1 => -> hall",
        "    | 2 => -> hall",
        "  end",
        "  After {gold}.",
        "  branch hall",
        "    Hall.",
        "  end",
      );
      expect(entries(lines, "After")).toEqual([
        ["forced", "match mood", "past", "match mood"],
      ]);
    },
    TIMEOUT,
  );
  test("an arm of a plural", block("plural mood", ["one => Single.", "other => Many."], "Single"), TIMEOUT);

  for (const head of [
    "match mood + 1",
    'match mood .. ""',
    "match (mood + 1) * 2",
    "match math.max(mood, 1)",
    "plural mood + 1",
  ]) {
    test(`the whole value of ${head}`, block(head, ["4 => Four.", "other => Rest."], "Four"), TIMEOUT);
  }

  test("the whole value of a match used as a value", () => {
    const lines = scene(
      "  local door = match mood + 1 | 1 => -> hall | 2 => -> vault | 9 => -> study end",
      ...DOORS,
    );
    expect(entries(lines, "Raffles waits")).toEqual([
      ["forced", "match mood + 1", 2, lines[6]!.trim()],
    ]);
  }, TIMEOUT);

  test("the value of a match without the comment after it", () => {
    const lines = scene(
      "  match mood + 1 -- how the day feels",
      "    | 4 => Four.",
      "    | 5 => Five.",
      "  end",
    );
    expect(entries(lines, "Four.")).toEqual([
      ["forced", "match mood + 1", 1, "| 4 => Four."],
    ]);
  }, TIMEOUT);

  test("an alternator far down another one's arm", () => {
    const lines = scene(
      "  cycle",
      "    | Outer.",
      "    |",
      ...Array.from({ length: 40 }, (_, i) => `      gold = gold + ${i % 2 ? 1 : -1}`),
      "      chain",
      "        | One.",
      "        | Two.",
      "      end",
      "  end",
    );
    expect(entries(lines, "Two.")).toEqual([
      ["forced", "cycle", 2, "|"],
      ["forced", "chain", 2, "| Two."],
    ]);
  }, TIMEOUT);

  test("an arm of a shuffle, under its whole keyword", () => {
    const lines = scene(...alternator("shuffle chain", THREE));
    const listed = THREE.flatMap((arm) => entries(lines, arm));
    expect(listed.length).toBeGreaterThanOrEqual(2);
    for (const [kind, text, arm, line] of listed) {
      expect([kind, text]).toEqual(["forced", "shuffle chain"]);
      expect(line).toBe(`| ${THREE[(arm as number) - 1]}`);
    }
  }, TIMEOUT);

  test("the alternator that was forced where two stand on one line", () => {
    const lines = scene(
      "  local first, door = cycle | 1 | 2 | 3 end, match mood | 1 => -> hall | 2 => -> vault | 9 => -> study end",
      ...DOORS,
    );
    expect(entries(lines, "Raffles waits")).toEqual([
      ["forced", "match mood", 2, lines[6]!.trim()],
    ]);
    const swapped = scene(
      "  local first, door = cycle | 1 | 2 | 3 end, chain | -> hall | -> vault | -> study end",
      ...DOORS,
    );
    expect(entries(swapped, "Bunny reads")).toEqual([
      ["forced", "chain", 3, swapped[6]!.trim()],
    ]);
  }, TIMEOUT);

  test("the alternator that was forced where two stand in one statement of several lines", () => {
    const lines = scene(
      "  local doors = {",
      "    a = cycle | 1 | 2 end,",
      "    b = chain | -> hall | -> vault end,",
      "  }",
      "  local door = doors.b",
      ...DOORS,
    );
    expect(entries(lines, "Raffles waits")).toEqual([
      ["forced", "chain", 2, lines[8]!.trim()],
    ]);
  }, TIMEOUT);

  test("one entry for each alternator forced, the outer one first", () => {
    const lines = scene(
      "  cycle",
      "    | Outer.",
      "    |",
      "      match mood",
      "        | 1 => One.",
      "        | 2 => Two.",
      "      end",
      "  end",
    );
    expect(entries(lines, "One.")).toEqual([
      ["forced", "cycle", 2, "|"],
      ["forced", "match mood", 1, "| 1 => One."],
    ]);
  }, TIMEOUT);

  test("a forced arm that leaves a loop is a clipped loop", () => {
    const lines = scene(
      "  while true do",
      "    match mood",
      "      | 1 => One.",
      "      | 2 =>",
      "        break",
      "    end",
      "  end",
      "  After {gold}.",
    );
    expect(entries(lines, "After").map(([kind]: string[]) => kind)).toEqual([
      "clipped",
    ]);
  }, TIMEOUT);
});
