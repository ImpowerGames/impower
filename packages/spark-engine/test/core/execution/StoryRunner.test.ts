import { describe, expect, it } from "vitest";
import type { Vm } from "@impower/sparkdown/src/vm";
import { ErrorType } from "../../../src/game/core/enums/ErrorType";
import {
  MAIN_URI,
  firstDifference,
  lineOf,
  playAcrossEdits,
  playThrough,
  reachLine,
  recordGame,
  withAnotherScene,
  type PlayOptions,
  type Played,
  type RecordedGame,
} from "../../harness/runRecords";
import {
  CALLBACKS,
  CALLBACK_ERROR,
  CLOSURES,
  DEFAULT_CHOICE,
  ENDLESS_CALLBACK,
  ENDLESS_HELD_CALLBACK,
  HELD_CALLBACKS,
  LOOP,
  MENUS,
  PLAIN_ERROR,
  RECURSION,
  RECURSIVE_CALLBACKS,
  RECURSIVE_WARNING,
  REPEATED_WARNING,
  SCENES,
  SHOWN_IN_FUNCTIONS,
  STREAM_ENTRIES,
  STREAM_HURRIES,
  STREAM_SLOWS,
  STREAMS,
  THREADS,
  WARNINGS,
} from "../../harness/runScripts";

const playedBothWays = (
  source: Parameters<typeof recordGame>[0],
  drive: (played: Played) => void,
  options: PlayOptions = {},
): { batched: Played; single: Played } => {
  const [batched, single] = (["batched", "single"] as const).map((stepping) => {
    const played = recordGame(source, { ...options, stepping });
    drive(played);
    return played;
  }) as [Played, Played];
  return { batched, single };
};

const inBothWays = (
  ...asked: Parameters<typeof playedBothWays>
): { batched: Played; single: Played } => {
  const { batched, single } = playedBothWays(...asked);
  expect(firstDifference(batched.records, single.records)).toBeNull();
  return { batched, single };
};

const breakOn =
  (source: string, ...texts: string[]) =>
  (game: RecordedGame): void => {
    const set = game.setBreakpoints(
      texts.map((text) => ({ file: MAIN_URI, line: lineOf(source, text) })),
    );
    expect(set.map(({ verified }) => verified)).toEqual(texts.map(() => true));
  };

const sent = (played: Played, method: string): any[] =>
  played.records
    .filter((record: any) => record.method === method)
    .map((record: any) => record.params);

const entered = (played: Played): unknown[] =>
  played.records.flatMap((record: any) => record.entered?.scene ?? []);

const playWith =
  (options: Parameters<typeof playThrough>[1]) =>
  (played: Played): void =>
    playThrough(played, options);

const PLAYS: Record<string, string> = {
  CALLBACKS,
  CALLBACK_ERROR,
  CLOSURES,
  DEFAULT_CHOICE,
  HELD_CALLBACKS,
  LOOP,
  MENUS,
  PLAIN_ERROR,
  RECURSION,
  RECURSIVE_CALLBACKS,
  RECURSIVE_WARNING,
  REPEATED_WARNING,
  SCENES,
  SHOWN_IN_FUNCTIONS,
  STREAM_ENTRIES,
  STREAM_HURRIES,
  STREAM_SLOWS,
  STREAMS,
  THREADS,
  WARNINGS,
};

const shallow = (game: RecordedGame): void => {
  (game as any)._runner._callDepthLimit = 40;
};

const ROUTE_LINES: [name: string, source: string, text: string][] = [
  ["behind a choice", MENUS, "Stayed {trust}."],
  ["in another scene", MENUS, "Outside {trust}."],
  ["past a loop", MENUS, "Step {i}."],
  ["past a tunnel", SCENES, "After {mark}."],
  ["inside a tunnel", SCENES, "Inside {mood}."],
  ["past library callbacks", CALLBACKS, "Added {out}."],
  ["past a thread", THREADS, "Last {seen}."],
  ["past a default choice", DEFAULT_CHOICE, "Last {seen}."],
  ["past another scene's closure", CLOSURES, "Again {total}."],
  ["past a stream's live entry props", STREAM_ENTRIES, "MIA: Eight {seen}."],
  ["inside a stream's run", STREAMS, "MIA: Four {slower()}."],
  ["after a stream's run", STREAMS, "MIA: Seven {seen}."],
  ["past a stream in a choice", STREAMS, "MIA: Count {i}."],
  ...[STREAM_SLOWS, STREAM_HURRIES].flatMap((source) =>
    [
      "MIA: Three {seen}.",
      "MIA: Six {second()} then {seen}.",
      "MIA: Eleven {second()}.",
      "MIA: Thirteen {seen}.",
      "MIA: Sixteen {second()}.",
    ].map((text): [string, string, string] => [
      `where a stream's pace changes, to ${text}`,
      source,
      text,
    ]),
  ),
];

describe("a beat run in one batch leaves what running it instruction by instruction leaves", () => {
  it.each(Object.entries(PLAYS))("while %s plays", (_, source) => {
    const { batched, single } = inBothWays(source, playThrough, {
      executionStepLimit: 5_000,
    });
    expect(batched.runs.length).toBeLessThan(single.runs.length);
  });

  it.each([[[1, 1]], [[1, 0]], [[0, 1]]])(
    "while the menus play with the picks %j",
    (picks) => {
      inBothWays(MENUS, playWith({ picks }));
    },
  );

  it.each(ROUTE_LINES)(
    "when a route is replayed to a line %s, and played on",
    (_, source, text) => {
      const { batched, single } = inBothWays(source, (played) => {
        reachLine(played, lineOf(source, text));
        expect(played.game.simulation).toBe("success");
        playThrough(played, { turns: 4 });
      });
      expect(batched.runs.length).toBeLessThan(single.runs.length);
    },
  );

  it("when a second route goes on from the checkpoints of the first", () => {
    inBothWays(MENUS, (played) => {
      reachLine(played, lineOf(MENUS, "Step {i}."));
      reachLine(played, lineOf(MENUS, "Stayed {trust}."));
      reachLine(played, lineOf(MENUS, "GUARD: Come in."));
      playThrough(played, { turns: 3 });
    });
  });
});

describe("what a beat reports", () => {
  it("comes in the order the beats ran", () => {
    const { batched } = inBothWays(WARNINGS, playThrough);
    expect(sent(batched, "game/runtimeError").map(({ type }) => type)).toEqual([
      ErrorType.Warning,
      ErrorType.Error,
    ]);
  });

  it.each([
    [
      "an instruction that warned before",
      REPEATED_WARNING,
      [ErrorType.Warning, ErrorType.Error, ErrorType.Warning],
    ],
    [
      "a library call inside itself",
      RECURSIVE_WARNING,
      [ErrorType.Error, ErrorType.Warning],
    ],
  ])(
    "comes as one instruction at a time reports it, for %s",
    (_, source, types) => {
      const { batched } = inBothWays(source, playThrough);
      expect(
        sent(batched, "game/runtimeError").map(({ type }) => type),
      ).toEqual(types);
    },
  );

  it("keeps earlier instructions' warnings first, and the last one's error before its own warnings", () => {
    const played = recordGame(MENUS);
    const { vm } = played.game as { vm: Pick<Vm, "run"> };
    const run = vm.run.bind(vm);
    vm.run = (options) => {
      const result = run(options);
      const said = (
        severity: "error" | "warning",
        message: string,
        address: number,
      ) => ({ severity, message, address });
      const first = result.executed[0]!;
      const last = result.executed.at(-1)!;
      const starts = result.instructionStarts;
      return {
        ...result,
        instructionStarts: {
          executed: starts.executed,
          diagnostics: starts.diagnostics.with(-1, 1),
        },
        diagnostics: [
          said("warning", "earlier", first),
          said("warning", "its warning", last),
          said("error", "its error", last),
        ],
      };
    };
    played.game.start();
    expect(
      sent(played, "game/runtimeError")
        .slice(0, 3)
        .map(({ message }) => message),
    ).toEqual(["earlier", "its error", "its warning"]);
  });
});

describe("a route's target", () => {
  it("is watched for writes from the step before it", () => {
    const { batched } = inBothWays(MENUS, (played) => {
      for (const text of ["Stayed {trust}.", "Step {i}.", "GUARD: Go away."]) {
        reachLine(played, lineOf(MENUS, text));
        const { routeTargetWrote, routeTargetVisits } = (played.game as any)
          ._planner;
        played.records.push({
          watched: { routeTargetWrote, routeTargetVisits },
        });
      }
    });
    const watched = batched.records.flatMap(
      (record: any) => record.watched ?? [],
    );
    expect(watched.map(({ routeTargetWrote }) => typeof routeTargetWrote)).toEqual(
      ["boolean", "boolean", "boolean"],
    );
  });
});

describe("a scene entered inside a beat", () => {
  it.each([
    ["SCENES", SCENES, ["start", "helper", "start", "later"]],
    [
      "THREADS",
      THREADS,
      ["start", "offer", "start", "fallback", "start", "offer", "last"],
    ],
    ["DEFAULT_CHOICE", DEFAULT_CHOICE, ["start", "offer", "start", "offer", "last"]],
    [
      "CLOSURES",
      CLOSURES,
      ["start", "maker", "start", "maker", "start", "maker", "start"],
    ],
  ])("is announced after its first instruction in %s", (_, source, scenes) => {
    const { batched } = inBothWays(source, playThrough);
    expect(entered(batched)).toEqual(scenes);
  });

  it.each(Object.entries(PLAYS))(
    "is announced at the same instruction when %s is edited and loaded between its beats",
    (_, source) => {
      const programs = withAnotherScene(source);
      const { batched } = inBothWays(
        programs[0],
        (played) => playAcrossEdits(played, programs),
        { executionStepLimit: 5_000 },
      );
      expect(entered(batched).length).toBeGreaterThan(1);
    },
  );

  it("is the scene a function returns to, after an edit and a save made at that function's last beat", () => {
    const programs = withAnotherScene(SHOWN_IN_FUNCTIONS);
    const { batched } = inBothWays(programs[0], (played) =>
      playAcrossEdits(played, programs),
    );
    expect(
      batched.records.flatMap((record: any) =>
        record.entered ? [[record.entered.scene, record.entered.previous]] : [],
      ),
    ).toEqual([
      ["start", null],
      ["start", null],
      ["start", null],
      ["start", null],
      ["start", null],
      ["later", "start"],
      ["later", null],
      ["last", "later"],
      ["last", null],
    ]);
  });
});

describe("a breakpoint inside a beat", () => {
  it.each([
    ["on a statement between two beats", SCENES, ["& mark = mark + 10"]],
    [
      "on the first statement of a scene",
      SCENES,
      ["& mark = mark + 100", "& mark = 0"],
    ],
    ["before a tunnel's return", SCENES, ["& mark = mark + 1000"]],
    ["in a function", PLAIN_ERROR, ["n = n + 1", "local missing = nil"]],
    [
      "on a line with a callback",
      CALLBACKS,
      ["& table.sort(t, less)", "& out = v + 1"],
    ],
    ["in a loop", LOOP, ["n = n + i"]],
    ["on a recursive call", RECURSION, ["return deeper(k + 1)"]],
    ["on a choice", MENUS, ["& trust = trust + 1", "+ [Stay]"]],
    ["in a closure", CLOSURES, ["total = total + n * step"]],
  ])("stops at its instruction %s", (_, source, texts) => {
    const { batched } = inBothWays(source, playWith({ turns: 14 }), {
      executionStepLimit: 5_000,
      prepare: breakOn(source, ...texts),
    });
    const hits = sent(batched, "game/hitBreakpoint");
    expect(
      [...new Set(hits.map((hit) => hit.location.range.start.line))].sort(),
    ).toEqual(texts.map((text) => lineOf(source, text)).sort());
  });

  it("stops after the call that ran it when it is in a callback", () => {
    const { batched } = inBothWays(CALLBACKS, playWith({ turns: 14 }), {
      prepare: breakOn(CALLBACKS, "return first < b"),
    });
    const stopped = sent(batched, "game/hitBreakpoint");
    expect(stopped.length).toBeGreaterThan(3);
  });

  it("does not stop a route's replay, and stops the play after it", () => {
    const { batched } = inBothWays(
      MENUS,
      (played) => {
        reachLine(played, lineOf(MENUS, "Step {i}."));
        played.records.push("replayed");
        playThrough(played, { turns: 4 });
      },
      { prepare: breakOn(MENUS, "& trust = trust + i") },
    );
    const replayed = batched.records.indexOf("replayed");
    const hits = batched.records.flatMap((record: any, i) =>
      record.method === "game/hitBreakpoint" ? [i] : [],
    );
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((i) => i > replayed)).toBe(true);
  });

  it("is stepped on from in every direction", () => {
    for (const traversal of ["in", "over", "out"] as const) {
      const { batched } = inBothWays(
        SCENES,
        (played) => {
          playThrough(played, { turns: 1 });
          for (let i = 0; i < 6; i += 1) {
            played.game.step(traversal);
            played.note(`${traversal} ${i}`);
          }
          playThrough(played, { turns: 3 });
        },
        { prepare: breakOn(SCENES, "& mood = 1", "& mark = mark + 100") },
      );
      expect(sent(batched, "game/stepped").length).toBeGreaterThan(0);
    }
  });
});

describe("a watched variable written inside a beat", () => {
  it.each([
    ["a stored value", SCENES, "mark"],
    ["a value a callback writes", CALLBACK_ERROR, "n"],
    ["a value a closure writes", CLOSURES, "total"],
    ["a local value", MENUS, "trust"],
  ])("stops at the write: %s", (_, source, dataId) => {
    const { batched } = inBothWays(source, playWith({ turns: 14 }), {
      prepare: (game) => {
        const [set] = game.setDataBreakpoints([{ dataId }]);
        expect(set!.verified).toBe(true);
      },
    });
    expect(sent(batched, "game/hitBreakpoint").length).toBeGreaterThan(0);
  });

  it("does not stop a route's replay", () => {
    const { batched } = inBothWays(
      MENUS,
      (played) => reachLine(played, lineOf(MENUS, "Stayed {trust}.")),
      {
        prepare: (game) => {
          game.setDataBreakpoints([{ dataId: "trust" }]);
        },
      },
    );
    expect(sent(batched, "game/hitBreakpoint")).toEqual([]);
    expect(batched.game.simulation).toBe("success");
  });
});

describe("the step budget", () => {
  const limits = Array.from({ length: 60 }, (_, i) => i + 1);

  it("runs out at the same instruction, whatever the limit", () => {
    let ranOut = 0;
    for (const executionStepLimit of limits) {
      const { batched } = inBothWays(LOOP, playWith({ turns: 2 }), {
        executionStepLimit,
      });
      ranOut += sent(batched, "game/runtimeError").length;
    }
    expect(ranOut).toBeGreaterThan(limits.length / 2);
  });

  it("runs out at the same instruction of a route's replay", () => {
    let failed = 0;
    for (const executionStepLimit of limits.map((limit) => limit * 5)) {
      const { batched } = inBothWays(
        MENUS,
        (played) => reachLine(played, lineOf(MENUS, "Stayed {trust}.")),
        { executionStepLimit },
      );
      failed += batched.game.simulation === "fail" ? 1 : 0;
    }
    expect(failed).toBeGreaterThan(0);
    expect(failed).toBeLessThan(limits.length);
  });

  it("counts the instructions a library function calls back", () => {
    let ranOut = 0;
    for (
      let executionStepLimit = 1;
      executionStepLimit < 260;
      executionStepLimit += 7
    ) {
      const { batched, single } = playedBothWays(
        CALLBACKS,
        playWith({ turns: 3 }),
        { executionStepLimit },
      );
      expect(sent(batched, "game/runtimeError")).toEqual(
        sent(single, "game/runtimeError"),
      );
      expect(batched.game.ending).toEqual(single.game.ending);
      ranOut += sent(batched, "game/runtimeError").length;
    }
    expect(ranOut).toBeGreaterThan(0);
  });
});

describe("a step budget that ends inside a library function's callback", () => {
  it("ends the story with the same error at the same place, after at most the instructions the batch ran before the call", () => {
    const { batched, single } = playedBothWays(CALLBACKS, playThrough, {
      executionStepLimit: 37,
    });
    const errors = sent(batched, "game/runtimeError");
    expect(errors).toHaveLength(1);
    expect(errors).toEqual(sent(single, "game/runtimeError"));
    expect(batched.game.ending).toEqual(single.game.ending);
    expect(batched.game.ending?.kind).toBe("error");
    const batch = batched.results.at(-1)!;
    const before = batch.instructionStarts.executed.at(-1)!;
    const beats = batched.results.length - 1;
    const beatSteps = batched.results
      .slice(0, beats)
      .reduce((sum, { steps }) => sum + steps, 0);
    const singleSteps =
      single.results.reduce((sum, { steps }) => sum + steps, 0) - beatSteps;
    expect(batch.steps).toBeGreaterThan(singleSteps);
    expect(batch.steps - singleSteps).toBeLessThanOrEqual(before);
  });
});

describe("a callback that never ends", () => {
  it.each([
    ["called by name", ENDLESS_CALLBACK],
    ["called through a variable", ENDLESS_HELD_CALLBACK],
  ])(
    "is reported where the story stood before the library function %s",
    (_, source) => {
      const { batched, single } = playedBothWays(source, playThrough, {
        executionStepLimit: 400,
      });
      const errors = sent(batched, "game/runtimeError");
      expect(errors).toHaveLength(1);
      expect(errors).toEqual(sent(single, "game/runtimeError"));
      expect(errors[0].location.range.start.line).toBe(
        lineOf(source, "local t = {2, 1}") + 1,
      );
    },
  );
});

describe("the call depth limit", () => {
  it("ends the story at the call that passed it", () => {
    const { batched } = inBothWays(RECURSION, playWith({ turns: 2 }), {
      prepare: shallow,
    });
    expect(sent(batched, "game/runtimeError")).toHaveLength(1);
    expect(batched.game.ending?.kind).toBe("error");
  });

  it("ends the story at the same call when a breakpoint is set on it", () => {
    inBothWays(
      RECURSION,
      (played) => {
        reachLine(played, lineOf(RECURSION, "Never."));
        playThrough(played, { turns: 6 });
      },
      {
        prepare: (game) => {
          shallow(game);
          breakOn(RECURSION, "return deeper(k + 1)")(game);
        },
      },
    );
  });
});

describe("StoryRunner calls Vm.run", () => {
  const LONG = [
    "store n = 0",
    "",
    "scene start",
    "  First.",
    ...Array.from({ length: 40 }, (_, i) => `  & n = n + ${i}`),
    "  Second {n}.",
    "  Third.",
    "end",
    "",
  ].join("\n");

  const continued = (source: string, options: PlayOptions = {}): Played => {
    const played = recordGame(source, options);
    playThrough(played, { turns: 0 });
    played.runs.length = 0;
    played.game.continue();
    return played;
  };

  it("once for a beat of many instructions, with the whole step budget", () => {
    const played = continued(LONG);
    expect(played.runs.map(({ steps }) => steps)).toEqual([2_000_000]);
    expect(played.game.vm.standing().status).toBe("ready");
    expect(continued(LONG, { stepping: "single" }).runs.length).toBeGreaterThan(
      100,
    );
  });

  it("with the steps left in the budget when a beat takes more than one run", () => {
    const { runs } = continued(SCENES, { executionStepLimit: 900 });
    const steps = runs.map((run) => run.steps!);
    expect(steps.length).toBeGreaterThan(1);
    expect(steps[0]).toBe(900);
    expect(steps).toEqual([...steps].sort((a, b) => b - a));
    expect(steps.at(-1)).toBeGreaterThan(1);
  });

  it("for whole beats of a route's replay", () => {
    const replayed = (options: PlayOptions): Played => {
      const played = recordGame(MENUS, options);
      reachLine(played, lineOf(MENUS, "Stayed {trust}."));
      expect(played.game.simulation).toBe("success");
      return played;
    };
    const { runs, game } = replayed({});
    expect(runs.every(({ steps }) => steps! > 1)).toBe(true);
    expect(runs).toHaveLength(10);
    expect(game.plannedRoute!.steps.length).toBeGreaterThan(200);
    expect(replayed({ stepping: "single" }).runs.length).toBeGreaterThan(200);
  });

  it.each(["in", "over", "out"] as const)(
    "for one instruction at a time when a debugger steps %s",
    (traversal) => {
      const played = recordGame(SCENES);
      playThrough(played, { turns: 0 });
      played.game.pause();
      played.runs.length = 0;
      played.game.step(traversal);
      played.game.step(traversal);
      expect(played.runs.length).toBeGreaterThan(0);
      expect(new Set(played.runs.map(({ steps }) => steps))).toEqual(
        new Set([1]),
      );
    },
  );
});
