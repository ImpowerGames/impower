import { describe, expect, test, vi } from "vitest";
import type { RestorePoint, StoredCheckpoint } from "../../../src/game/core/classes/CheckpointStore";
import { RuntimeState } from "../../../src/game/core/classes/RuntimeState";
import { BreakpointRegistry } from "../../../src/game/core/debug/BreakpointRegistry";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { GameSaveStore, type SaveHost } from "../../../src/game/core/saves/GameSaveStore";
import type { GameSave } from "../../../src/game/core/types/GameSave";
import type { SaveData } from "../../../src/game/core/types/SaveData";
import { compileSrc, newGame, URI } from "../../harness/startingValuesGame";

const SOURCE = ["store gold = 1", "scene start", "  Gold {gold}.", "  After.", "end"];

const { program } = compileSrc(SOURCE.join("\n"));

const LOCATION = {
  uri: URI,
  range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
};

const storeOf = (options: { savesSceneEntries?: boolean; host?: Partial<SaveHost> } = {}) => {
  const { vm } = newGame(program);
  const view = new ProgramView();
  view.update(program);
  const calls: string[] = [];
  const saves: GameSave[] = [];
  const logged: unknown[] = [];
  const states: Record<string, unknown> = {
    ui: { text: { line: "shown" }, image: {} },
    interpreter: { queue: "live" },
  };
  const checkpoints = {
    points: new Map<number, RestorePoint>(),
    json: null as string | null,
    restorePointAt: (index: number) => checkpoints.points.get(index) ?? null,
    jsonOf: (_checkpoint: StoredCheckpoint) => checkpoints.json,
  };
  let runtime = new RuntimeState();
  const host: SaveHost = {
    connection: {
      emit: async (message: any) => {
        saves.push(message.params.save);
        return undefined as never;
      },
    },
    ui: {
      carryReportedStyleImages: () => void calls.push("carry"),
      keepThroughConnect: (targets) => void calls.push(`keep ${targets.join(",")}`),
      trackStyleReports: () => void calls.push("track"),
      untrackStyleReports: () => void calls.push("untrack"),
      withStyleReports: (records) => records,
    },
    previewing: false,
    scene: "start",
    shown: null,
    simulatedFrom: undefined,
    consoleOpen: undefined,
    ending: null,
    endingError: null,
    beatStartInterpreter: { queue: "beat start" },
    get runtimeState() {
      return runtime;
    },
    restoreExecuted: (restored) => void (runtime = restored),
    modules: () =>
      Object.keys(states).map((name) => [
        name,
        {
          get state() {
            return states[name];
          },
          heldState: () => ({ state: states[name], parts: [] }),
          load: (state) => {
            calls.push(`load ${name}`);
            states[name] = state;
          },
        },
      ]),
    lastExecutedAddress: () => undefined,
    lastExecutedLocation: () => LOCATION,
    targetsKeptThroughMenu: () => ["line"],
    cancelPreview: () => void calls.push("cancelPreview"),
    sendPassingLines: () => void calls.push("sendPassingLines"),
    discardOpenStoryLine: () => void calls.push("discardOpenStoryLine"),
    awaitLastExecuted: () => void calls.push("awaitLastExecuted"),
    noteChoiceTaken: () => void calls.push("noteChoiceTaken"),
    reportDiagnostics: () => {},
    reportUnsavable: (message) => void logged.push(message),
    restoreStory: (ended, simulatedFrom) =>
      void calls.push(`restoreStory ${ended} ${simulatedFrom ?? "-"}`),
    log: (message) => void logged.push(message),
    ...options.host,
  };
  const store = new GameSaveStore(vm, view, new BreakpointRegistry(view, vm), checkpoints, host, {
    version: "1.2",
    savesSceneEntries: options.savesSceneEntries,
  });
  const gold = () => vm.global("gold");
  const setGold = (value: number) =>
    expect(vm.setVariable({ kind: "globals" }, "gold", value).ok).toBe(true);
  return { store, vm, host, calls, saves, logged, states, checkpoints, gold, setGold };
};

const parsed = (save: string): SaveData => JSON.parse(save);

describe("a save of the game", () => {
  test("loads into another game with its story, its modules and the error it ended on", () => {
    const endingError = { message: "broken", location: LOCATION };
    const from = storeOf({ host: { ending: "error", endingError } });
    from.vm.run();
    from.setGold(7);
    const save = from.store.buildSave();
    expect(parsed(save)).toMatchObject({ ending: "error", endingError });

    const into = storeOf({ host: { ending: "error" } });
    expect(into.store.errorEnding).toBeNull();
    expect(into.store.loadProgramSave(save)).toBe(true);
    expect(into.gold()).toEqual({ ok: true, value: 7 });
    expect(into.states["ui"]).toEqual(from.states["ui"]);
    expect(into.calls).toEqual([
      "sendPassingLines",
      "cancelPreview",
      "load ui",
      "load interpreter",
      "awaitLastExecuted",
      "restoreStory error -",
    ]);
    expect(into.store.errorEnding).toEqual(endingError);
    expect(parsed(into.store.buildSave()).endingError).toEqual(endingError);
    into.store.forgetErrorEnding();
    expect(parsed(into.store.buildSave()).endingError).toBeUndefined();
  });

  test("holds the interpreter as the beat started while the story is paused in it, and as it is before the story runs", () => {
    const { store, vm } = storeOf();
    expect(parsed(store.buildSave()).modules["interpreter"]).toEqual({ queue: "live" });
    expect(vm.run({ steps: 1 }).stop.kind).toBe("stepLimit");
    expect(vm.standing().status).toBe("paused");
    expect(parsed(store.buildSave()).modules["interpreter"]).toEqual({ queue: "beat start" });
  });

  test("that lacks a module's state is refused before anything is loaded", () => {
    const { store, vm, calls, logged, gold } = storeOf();
    vm.run();
    const save = parsed(store.buildSave());
    delete save.modules["ui"];
    expect(store.loadProgramSave(JSON.stringify(save))).toBe(false);
    expect(String(logged[0])).toContain("The save holds no state for the module ui");
    expect(calls).toEqual([]);
    expect(gold()).toEqual({ ok: true, value: 1 });
  });

  test("made here is null without a scene or a line that ran", () => {
    expect(storeOf({ host: { scene: null } }).store.saveHere()).toBeNull();
    expect(storeOf({ host: { lastExecutedLocation: () => null } }).store.saveHere()).toBeNull();
  });
});

describe("the save made when a scene is entered", () => {
  test("goes out once, with the values the scene was entered with", () => {
    const { store, vm, saves, gold, setGold } = storeOf({ savesSceneEntries: true });
    vm.run();
    store.noteSceneEntry("start");
    setGold(9);
    store.writeSceneSave();
    store.writeSceneSave();
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ scene: "start", uri: URI, line: 2 });
    expect(saves[0]!.entry?.values["store:gold"]).toBe("1");
    expect(gold()).toEqual({ ok: true, value: 9 });
  });

  test("is dropped when the scene has changed or the entry is withdrawn", () => {
    const { store, vm, saves } = storeOf({ savesSceneEntries: true });
    vm.run();
    store.noteSceneEntry("elsewhere");
    store.writeSceneSave();
    store.noteSceneEntry("start");
    store.noteSceneEntry(null);
    store.writeSceneSave();
    expect(saves).toEqual([]);
  });

  test("is made for the first scene only when the game saves scene entries", () => {
    for (const savesSceneEntries of [true, false]) {
      const { store, vm, saves } = storeOf({ savesSceneEntries });
      vm.run();
      store.noteFirstScene();
      store.writeSceneSave();
      expect(saves).toHaveLength(savesSceneEntries ? 1 : 0);
    }
  });
});

describe("resuming a save", () => {
  const savedOn = (shown: boolean) => {
    const from = storeOf({
      host: shown ? { shown: { instructions: { text: {} } as never } } : {},
    });
    from.vm.run();
    return from.store.saveHere()!.data;
  };

  test("hands over the beat it was saved on once, and keeps that beat's targets through the connect", () => {
    const { store, calls } = storeOf();
    expect(store.takeResumeShown()).toBeUndefined();
    expect(store.loadToResume(savedOn(true))).toBe(true);
    expect(calls.slice(-2)).toEqual(["track", "keep line"]);
    expect(store.resumeImageRecords).toBeDefined();
    expect(store.resumeStyleImageRecords).toBeDefined();
    expect(store.takeResumeShown()).toEqual({ text: {} });
    expect(store.takeResumeShown()).toBeUndefined();
    store.noteResumeRequeued();
    expect(store.takeResumeRequeued()).toBe(true);
    expect(store.resumeRequeued).toBe(false);
    store.forgetResumedBeat();
    expect(store.resumeImageRecords).toBeUndefined();
    expect(store.resumeStyleImageRecords).toBeUndefined();
  });

  test("made on no beat resumes with none and keeps nothing", () => {
    const { store, calls } = storeOf();
    expect(store.loadToResume(savedOn(false))).toBe(true);
    expect(store.takeResumeShown()).toBeNull();
    expect(store.resumeImageRecords).toBeUndefined();
    expect(calls.slice(-2)).toEqual(["untrack", "keep "]);
  });
});

describe("a checkpoint", () => {
  test("restores the story, the modules, what ran and the start the route was simulated from", () => {
    const { store, vm, host, calls, states, checkpoints, gold, setGold } = storeOf({
      host: { simulatedFrom: "start" },
    });
    vm.run();
    const snapshot = vm.captureBeat("keyframe");
    checkpoints.points.set(0, {
      snapshot,
      body: store.buildCheckpoint(),
      executed: new Set([5, 6]),
      ce: [{ options: ["A", "B"], selected: 1 }],
      cde: [{ selected: true }],
    });
    setGold(4);
    states["ui"] = { text: {} };
    expect(store.restoreCheckpoint(0)).toBe(true);
    expect(gold()).toEqual({ ok: true, value: 1 });
    expect(states["ui"]).toEqual({ text: { line: "shown" }, image: {} });
    expect(host.runtimeState.pathsExecutedThisFrame.toArray()).toEqual([5, 6]);
    expect(host.runtimeState.choicesEncountered).toEqual([{ options: ["A", "B"], selected: 1 }]);
    expect(calls).toEqual([
      "cancelPreview",
      "discardOpenStoryLine",
      "sendPassingLines",
      "load ui",
      "load interpreter",
      "restoreStory null start",
    ]);
  });

  describe("loaded as a save", () => {
    const stored = () => {
      const game = storeOf();
      game.vm.run();
      const checkpoint: StoredCheckpoint = {
        snapshot: game.vm.captureBeat("keyframe"),
        body: game.store.buildCheckpoint(),
        runtime: { pe: [], ce: [], cde: [{ selected: true }] },
      };
      const json = game.store.buildSave();
      game.setGold(4);
      game.states["ui"] = { text: {} };
      return { ...game, checkpoint, json };
    };
    const refuseSnapshots = (vm: ReturnType<typeof stored>["vm"]) =>
      vi.spyOn(vm, "loadSnapshot").mockReturnValue({ ok: false } as ReturnType<typeof vm.loadSnapshot>);

    test("puts back its snapshot, its modules and what ran", () => {
      const { store, host, states, checkpoint, gold } = stored();
      expect(store.loadCheckpoint(checkpoint)).toBe(true);
      expect(gold()).toEqual({ ok: true, value: 1 });
      expect(states["ui"]).toEqual({ text: { line: "shown" }, image: {} });
      expect(host.runtimeState.conditionsEncountered).toEqual([{ selected: true }]);
    });

    test("loads from its written form when the VM no longer takes its snapshot", () => {
      const { store, vm, states, checkpoints, checkpoint, json, gold } = stored();
      checkpoints.json = json;
      refuseSnapshots(vm);
      expect(store.loadCheckpoint(checkpoint)).toBe(true);
      expect(gold()).toEqual({ ok: true, value: 1 });
      expect(states["ui"]).toEqual({ text: { line: "shown" }, image: {} });
    });

    test("is refused, changing nothing, when it has no written form either", () => {
      const { store, vm, states, calls, checkpoint, gold } = stored();
      refuseSnapshots(vm);
      expect(store.loadCheckpoint(checkpoint)).toBe(false);
      expect(gold()).toEqual({ ok: true, value: 4 });
      expect(states["ui"]).toEqual({ text: {} });
      expect(calls).toEqual([]);
    });
  });

  test("that is gone or asked for by a negative index leaves the game as it is", () => {
    const { store, vm, calls, checkpoints } = storeOf();
    vm.run();
    checkpoints.points.set(-1, {
      snapshot: vm.captureBeat("keyframe"),
      body: store.buildCheckpoint(),
      executed: new Set(),
      ce: [],
      cde: [],
    });
    expect(store.restoreCheckpoint(3)).toBe(false);
    expect(store.restoreCheckpoint(-1)).toBe(false);
    expect(calls).toEqual([]);
  });
});
