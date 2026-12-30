import { describe, expect, test } from "vitest";
import { SceneObserver } from "../../../src/game/core/execution/SceneObserver";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { sceneTops } from "../../../src/game/core/utils/sceneTops";
import { storyPositions } from "../../../src/game/core/utils/storyPositions";
import { compileSrc, newGame, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "function __helper()",
  "  local x = 1",
  "  return x",
  "end",
  "",
  "scene start",
  "  From start.",
  "  -> __cellar",
  "end",
  "",
  "scene __cellar",
  "  In the cellar.",
  "  branch __inner",
  "    In the inner room.",
  "  end",
  "end",
];

const lineOf = (text: string) => SOURCE.findIndex((line) => line.includes(text));

const observing = () => {
  const view = new ProgramView();
  view.update(compileSrc(SOURCE.join("\n")).program);
  const entered: [string, string | null][] = [];
  const observer = new SceneObserver(view, {
    observes: true,
    recordsArrivals: false,
    positions: {
      current: () => null,
      next: () => undefined,
      resumes: () => [],
      scene: () => null,
      stack: () => [],
    } as never,
    entered: ({ scene, previous }) => entered.push([scene, previous]),
    arrived: () => {},
  });
  const at = (text: string): number => view.locator.addressAt(URI, lineOf(text), { functions: true })!;
  return { view, observer, entered, at };
};

describe("the scenes a game enters (I-4118)", () => {
  test("include a scene whose name starts with two underscores", () => {
    const { observer, entered, at } = observing();
    observer.observe(at("From start."));
    observer.observe(at("In the cellar."));
    expect(entered).toEqual([
      ["start", null],
      ["__cellar", "start"],
    ]);
    expect(observer.current).toBe("__cellar");
  });

  test("include such a scene when it is entered at one of its branches", () => {
    const { observer, entered, at } = observing();
    observer.observe(at("In the inner room."));
    expect(entered).toEqual([["__cellar", null]]);
  });

  test("leave out a function whose name starts with two underscores", () => {
    const { view, observer, entered, at } = observing();
    observer.observe(at("From start."));
    expect(view.sceneOf(at("local x = 1"))).toBe("__helper");
    observer.observe(at("local x = 1"));
    expect(entered).toEqual([["start", null]]);
    expect(observer.current).toBe("start");
  });
});

const MAX_RUNS = 2000;

const observedStory = (lines: readonly string[]) => {
  const { program } = compileSrc(lines.join("\n"));
  const { vm } = newGame(program);
  const root = program.chunks!;
  const view = new ProgramView();
  view.update(program);
  const arrived: string[] = [];
  const observer = new SceneObserver(view, {
    observes: true,
    recordsArrivals: true,
    positions: storyPositions(vm, root),
    entered: () => {},
    arrived: (scene) => arrived.push(scene),
  });
  let passed = vm.standing().previous;
  const run = (pace: "batches" | "steps") => {
    vm.run(pace === "steps" ? { steps: 1 } : { breakpoints: observer.arrivals() });
    const { previous } = vm.standing();
    if (previous != null && previous !== passed) {
      passed = previous;
      observer.observePassed(previous);
    }
  };
  const stepTo = (reached: () => boolean) => {
    for (let runs = 0; runs < MAX_RUNS && !reached(); runs += 1) {
      run("steps");
    }
    expect(reached()).toBe(true);
  };
  const play = (pace: "batches" | "steps"): string[] => {
    for (let runs = 0; runs < MAX_RUNS; runs += 1) {
      const { status } = vm.standing();
      if (status === "stopped") {
        return arrived;
      }
      if (status === "choosing") {
        vm.choose(0);
      }
      run(pace);
    }
    throw new Error(`The story did not end within ${MAX_RUNS} runs.`);
  };
  return { vm, root, view, observer, arrived, play, stepTo };
};

const scene = (name: string, ...lines: string[]) => [`scene ${name}`, ...lines.map((line) => `  ${line}`), "end", ""];

const CASES: readonly [ways: string, lines: readonly string[], arrivals: readonly string[]][] = [
  ["a divert", [...scene("start", "Start.", "-> cellar"), ...scene("cellar", "Cellar.")], ["cellar"]],
  [
    "a divert with arguments",
    [...scene("start", "Start.", "-> cellar(1, 2)"), ...scene("cellar(a, b)", "Cellar {a} {b}.")],
    ["cellar"],
  ],
  [
    "an option's divert",
    [...scene("start", "choose", "  * [Go] -> cellar", "end"), ...scene("cellar", "Cellar.")],
    ["cellar"],
  ],
  [
    "a divert through a variable",
    ["store where = -> cellar", ...scene("start", "Start.", "-> where"), ...scene("cellar", "Cellar.")],
    ["cellar"],
  ],
  [
    "a tunnel call, and not its return",
    [...scene("start", "Start.", "-> hall"), ...scene("hall", "-> cellar ->", "Hall."), ...scene("cellar", "Cellar.", "->->")],
    ["hall", "cellar"],
  ],
  [
    "a tunnel that goes on to another scene",
    [...scene("start", "-> cellar ->", "Start."), ...scene("cellar", "Cellar.", "->-> hall"), ...scene("hall", "Hall.")],
    ["cellar", "hall"],
  ],
  [
    "a tunnel call through a variable, and a tunnel that goes on through one",
    [
      "store way = -> cellar",
      "store onward = -> hall",
      ...scene("start", "Start.", "-> way(1) ->", "Never."),
      ...scene("cellar(a)", "Cellar {a}.", "->-> onward"),
      ...scene("hall", "Hall."),
    ],
    ["cellar", "hall"],
  ],
  [
    "a thread, and not its end",
    [...scene("start", "Start.", "<- cellar", "After."), ...scene("cellar", "Cellar.")],
    ["cellar"],
  ],
  [
    "a scene that diverts to its own top",
    [
      "store laps = 0",
      ...scene("start", "Start.", "-> track(1)"),
      ...scene("track(lap)", "laps += 1", "Lap {lap}.", "if lap < 3 then", "  -> track(lap + 1)", "end", "Done."),
    ],
    ["track", "track", "track"],
  ],
  [
    "a scene that diverts to its own top with nothing shown between",
    [
      "store laps = 0",
      ...scene("start", "Start.", "-> track"),
      ...scene("track", "laps += 1", "if laps < 3 then", "  -> track", "end", "Done."),
    ],
    ["track", "track", "track"],
  ],
  [
    "a scene that begins with a loop, once",
    [
      "store laps = 0",
      ...scene("start", "Start.", "-> track"),
      ...scene("track", "while laps < 3 do", "  laps += 1", "  Lap {laps}.", "end", "Done."),
    ],
    ["track"],
  ],
  [
    "no divert to a branch or a label, though the label opens its scene",
    [
      "store laps = 0",
      ...scene("start", "Start.", "-> hall.side"),
      ...scene("hall", "Hall.", "branch side", "  Side.", "  -> cellar.top", "end"),
      ...scene("cellar", "label top", "Cellar.", "laps += 1", "if laps < 3 then", "  -> cellar.top", "end"),
    ],
    [],
  ],
];

describe("the jumps a recording run stops at (I-4636)", () => {
  test("leave out a tunnel's plain return and an onward divert to a branch", () => {
    const jumpsOf = (last: string): number => {
      const { root } = observedStory([
        ...scene("start", "Start."),
        ...scene("plain", "Plain.", last),
        ...scene("hall", "Hall.", "branch side", "  Side.", "end"),
      ]);
      return sceneTops(root).jumps.size;
    };
    const none = jumpsOf("Last.");
    expect(jumpsOf("->->")).toBe(none);
    expect(jumpsOf("->-> hall.side")).toBe(none);
    expect(jumpsOf("->-> hall")).toBe(none + 1);
  });
});

describe("a scene a run is entering when its program changes (I-4636)", () => {
  const lines = [...scene("start", "Start.", "-> cellar(1, 2)"), ...scene("cellar(a, b)", "Cellar {a} {b}.")];
  const updated = (edited: readonly string[]) => {
    const { view, observer, stepTo } = observedStory(lines);
    stepTo(() => Reflect.get(observer, "_entering") === "cellar");
    const { program } = compileSrc(edited.join("\n"));
    view.update(program);
    return { observer, tops: sceneTops(program.chunks!) };
  };

  test("is waited for at its place in the new program", () => {
    const { observer, tops } = updated([...scene("attic", "Attic."), ...scene("hall", "Hall."), ...lines]);
    expect(observer.arrivals()).toContain(tops.byScene.get("cellar")!.lastBinding);
  });

  test("is waited for no more where the new program has no such scene", () => {
    const { observer, tops } = updated(lines.map((line) => line.replace("cellar", "attic")));
    expect(observer.arrivals()).not.toContain(tops.byScene.get("attic")!.lastBinding);
  });
});

describe.each(["batches", "steps"] as const)("the arrivals at a scene's top, run in %s (I-4636)", (pace) => {
  test.each(CASES)("are reported for %s", (_, lines, arrivals) => {
    expect(observedStory(lines).play(pace)).toEqual(arrivals);
  });

  test("leave out the scene a run starts in", () => {
    const { vm, observer, play } = observedStory([
      ...scene("start", "Start."),
      ...scene("cellar(a, b)", "Cellar.", "-> hall"),
      ...scene("hall", "Hall."),
    ]);
    expect(vm.start({ kind: "flow", name: "cellar", args: [1, 2] }).ok).toBe(true);
    observer.observeStanding();
    expect(play(pace)).toEqual(["hall"]);
  });

  test.each([
    ["divert", ["-> cellar"]],
    ["divert through a variable", ["-> where"]],
    ["tunnel call", ["-> cellar ->", "Start."]],
  ])("leave out a scene a run is placed at the top of, where its first line is a %s", (_, lines) => {
    const { vm, root, observer, play } = observedStory([
      "store where = -> cellar",
      ...scene("start", ...lines),
      ...scene("cellar", "Cellar."),
    ]);
    const { address } = sceneTops(root).byScene.get("start")!;
    expect(vm.start({ kind: "address", address }).ok).toBe(true);
    observer.observe(address);
    expect(play(pace)).toEqual(["cellar"]);
  });

  test("leave out a scene a new run starts in, though the run before stopped as it entered that scene", () => {
    const { vm, observer, arrived, play, stepTo } = observedStory([
      ...scene("start", "Start.", "-> cellar(1, 2)"),
      ...scene("cellar(a, b)", "Cellar {a} {b}."),
    ]);
    stepTo(() => Reflect.get(observer, "_entering") === "cellar");
    expect(arrived).toEqual([]);
    expect(vm.start({ kind: "flow", name: "cellar", args: [9, 8] }).ok).toBe(true);
    observer.forgetEntering();
    observer.observeStanding();
    expect(play(pace)).toEqual([]);
  });

  test("leave out the scene a save resumes in", () => {
    const lines = [
      ...scene("start", "Start.", "-> cellar"),
      ...scene("cellar", "Cellar.", "After.", "-> hall"),
      ...scene("hall", "Hall."),
    ];
    const played = observedStory(lines);
    played.vm.run();
    expect(played.vm.run().stop.kind).toBe("beat");
    expect(played.root.sceneAt(played.vm.standing().previous!)).toBe("cellar");
    const saved = played.vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const { vm, observer, play } = observedStory(lines);
    expect(vm.loadSave(saved.save).ok).toBe(true);
    observer.observeStanding();
    expect(play(pace)).toEqual(["hall"]);
  });
});
