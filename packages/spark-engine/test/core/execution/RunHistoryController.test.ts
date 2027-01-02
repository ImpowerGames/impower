import { describe, expect, test } from "vitest";
import type { CheckpointHost } from "../../../src/game/core/classes/CheckpointStore";
import {
  RunHistoryController,
  type RollHost,
} from "../../../src/game/core/execution/RunHistoryController";
import type { Instructions } from "../../../src/game/core/types/Instructions";

const beat = (text: string, rest: Partial<Instructions> = {}): Instructions =>
  ({ text: { line: [{ text }] }, ...rest }) as unknown as Instructions;

const historyOf = (
  options: { byteBudget?: number; baseInterval?: number; host?: Partial<RollHost> } = {},
) => {
  let snapshots = 0;
  const released: number[] = [];
  const checkpointHost: CheckpointHost = {
    captureBeat: () => ++snapshots,
    releaseSnapshot: (snapshot) => {
      released.push(snapshot);
      return true as never;
    },
    snapshotNeeds: () => [],
    snapshotsSize: () => 0,
    snapshotRuntime: () => ({ pe: [], ce: [], cde: [] }),
    drainRuntime: () => ({ pe: [], ce: [], cde: [] }),
    saveWithoutStory: () => ({ json: "{}", parts: [] }),
    saveOf: () => null,
    durableExecuted: (executed) => executed,
  };
  const calls: string[] = [];
  const sent: any[] = [];
  const stage = { before: {} as Record<string, unknown>, after: {} as Record<string, unknown> };
  let state = stage.before;
  let finishRestore = () => {};
  const held = { restoring: false };
  const ui = {
    get state() {
      return state;
    },
    scopes: { due: (shown: Instructions) => shown },
    joinPassing: () => false,
    setMotion: (motion: boolean) => void calls.push(`motion ${motion}`),
    onRestore: () =>
      held.restoring
        ? new Promise<void>((resolve) => {
            finishRestore = resolve;
          })
        : Promise.resolve(),
    heldTextElements: () => new Set(),
    textElements: () => [],
    text: { change: async (_: string, targets: string[]) => void calls.push(`text ${targets.join(",")}`) },
    image: {
      clear: async (target: string) => void calls.push(`image ${target}`),
      clearFilled: async (target: string) => void calls.push(`filled ${target}`),
    },
    style: { applyChanges: async (target: string, unset: object) => void calls.push(`style ${target} ${JSON.stringify(unset)}`) },
    attributes: { applyChanges: async (target: string) => void calls.push(`attributes ${target}`) },
    showingsAfter: () => ((state as any).layout ?? []).map(({ path }: any) => path.join("/")),
    closeShowings: async (places: string[]) => places.forEach((place) => calls.push(`close ${place}`)),
    unobserve: (event: string, target: string) => void calls.push(`unobserve ${event} ${target}`),
    clearChoices: (reason: string, targets: string[]) => void calls.push(`clear ${reason}: ${targets.join(",")}`),
  };
  const host: RollHost = {
    destroyed: false,
    ended: false,
    whenDestroyed: new Promise(() => {}),
    connection: {
      beginEpoch: () => calls.push("epoch"),
      emit: async (message: any) => {
        sent.push(message);
        return undefined as never;
      },
    },
    ui: ui as never,
    audio: {
      loopsPlaying: () => new Map(),
      settleLoops: () => ({ loops: [], stoppedLoops: [] }),
      restartPending: () => void calls.push("restartPending"),
    },
    assets: { onRestore: async () => {} },
    interpreter: { plainText: (parts) => parts.join("") },
    stoppedDepth: () => 1,
    restoreCheckpoint: (index) => {
      calls.push(`restore ${index}`);
      state = stage.after;
      return true;
    },
    rerunToMenu: () => [{ parts: ["Left"] }, { parts: ["Right"] }] as never,
    leaveShownBeat: () => void calls.push("leave"),
    standOnRestored: () => null,
    showRestored: (shown) => void calls.push(`show ${JSON.stringify(shown.text)}`),
    ...options.host,
  };
  const history = new RunHistoryController(checkpointHost, host, options);
  const play = (shown: Instructions) => {
    history.checkpoints.capture();
    history.recordBeat(shown);
  };
  return { history, play, calls, sent, stage, ui, held, released, finishRestore: () => finishRestore() };
};

const checkpointsOf = (history: RunHistoryController) => history.run.beats.map((b) => b.checkpoint);

describe("the beats of a run", () => {
  test("are dropped from the run when the byte budget folds their checkpoints", () => {
    const { history, play } = historyOf({ byteBudget: 1, baseInterval: 2 });
    for (let i = 0; i < 4; i += 1) {
      play(beat(`Line ${i}`));
    }
    expect(checkpointsOf(history)).toEqual([0, 2, 3]);
    expect(history.checkpoints.isFolded(1)).toBe(true);
    expect(history.run.current?.checkpoint).toBe(3);
  });

  test("after the one stood on are forgotten when the run forks, with their checkpoints and menus", async () => {
    const { history, play, released } = historyOf();
    expect(history.forkRun()).toBe(false);
    play(beat("A"));
    history.notePlayedMenu({ sources: ["1"], taken: "1" });
    play(beat("B"));
    history.notePlayedMenu({ sources: ["2"], taken: "2" });
    play(beat("C"));
    await history.rollBack("beat");
    expect(history.history).toMatchObject({ canRollBack: true, canRollForward: true, behindLatest: true });
    expect(history.forkRun()).toBe(true);
    expect(checkpointsOf(history)).toEqual([0, 1]);
    expect(history.checkpoints.length).toBe(2);
    expect(released).toEqual([3]);
    expect(history.playedMenus).toEqual([{ sources: ["1"], taken: "1" }]);
    expect(history.history.behindLatest).toBe(false);
  });

  test("keep the menus and arrivals of the latest one when the run rolls back, and drop what came after it", async () => {
    const { history, play } = historyOf();
    play(beat("A"));
    history.notePlayedMenu({ sources: ["1"], taken: "1" });
    history.noteArrival("cellar", {} as never);
    play(beat("B"));
    history.notePlayedMenu({ sources: ["2"], taken: "2" });
    history.noteArrival("attic", {} as never);
    await history.rollBack("beat");
    expect(history.playedMenus).toEqual([{ sources: ["1"], taken: "1" }]);
    expect([...history.sceneArrivals.keys()]).toEqual(["cellar"]);
  });

  test("are forgotten when a new run begins, with their menus and the scenes it arrived in", () => {
    const { history, play } = historyOf();
    history.noteArrival("cellar", {} as never);
    history.notePlayedMenu({ sources: ["1"], taken: "1" });
    play(beat("A"));
    history.beginRun();
    expect(history.run.beats).toEqual([]);
    expect(history.playedMenus).toEqual([]);
    expect(history.sceneArrivals.size).toBe(0);
  });

  test("tell what the player can do, and why not", () => {
    const { history } = historyOf({ host: { stoppedDepth: () => 2 } });
    expect(history.history).toMatchObject({
      canRollBack: false,
      canRollForward: false,
      canStepOut: true,
      stepOutRefusal: null,
      heldChoices: [],
    });
    expect(history.history.rollBackRefusal).not.toBeNull();
  });

  test("let a skip go on from the newest line, but not from a menu, an ending or a run with no line", () => {
    const { history, play } = historyOf();
    const refusal = () => history.history.skipForwardRefusal;
    expect(refusal()).toBe("No later played beat. Continue the story to play more.");
    play(beat("One"));
    expect(refusal()).toBeNull();
    play(beat("Pick", { choices: ["a"] }));
    expect(refusal()).toBe("Make a choice to skip on.");
    history.run.moveTo(0);
    expect(refusal()).toBeNull();
    const over = historyOf({ host: { ended: true } });
    over.play(beat("Last"));
    expect(over.history.history.skipForwardRefusal).toBe("The story has ended.");
  });
});

describe("rolling to a beat", () => {
  test("restores its checkpoint, clears the screen, stands on it and tells the host, in that order", async () => {
    const { history, play, calls, sent } = historyOf();
    play(beat("A"));
    play(beat("B"));
    history.noteShownChoices(beat("B", { choices: ["choice_0"] }));
    const rolled = await history.rollBack("beat");
    expect(rolled).toMatchObject({ moved: true, restored: { beat: 0, choices: [], chosen: null } });
    expect(calls).toEqual([
      "restore 0",
      "epoch",
      "leave",
      "motion false",
      "unobserve click choice_0",
      "clear rollback cleanup: choice_0",
      "text ",
      'show {"line":[{"text":"A"}]}',
    ]);
    expect(sent.map((message) => message.method)).toEqual(["game/rolled"]);
    expect(sent[0].params.history).toEqual(history.history);
    expect(await history.rollForward("beat")).toMatchObject({ moved: true, restored: { beat: 1 } });
  });

  test("shows the beat its scopes make due, with that beat's menu and choices", async () => {
    const { history, play, calls, ui } = historyOf();
    ui.scopes.due = (shown) => ({ ...shown, ...beat("Due", { choices: ["choice_1"] }) });
    play(beat("A"));
    play(beat("B"));
    const rolled = await history.rollBack("beat");
    expect(rolled).toMatchObject({ moved: true, restored: { choices: ["Left", "Right"] } });
    expect(calls.at(-1)).toBe('show {"line":[{"text":"Due"}]}');
    history.clearChoices("leave choices");
    expect(calls.slice(-2)).toEqual(["unobserve click choice_1", "clear leave choices: choice_1"]);
    history.clearChoices("leave choices");
    expect(calls.at(-1)).toBe("clear leave choices: ");
  });

  test("takes off the screen what the beat rolled to does not have", async () => {
    const { history, play, calls, stage } = historyOf();
    Object.assign(stage.before, {
      text: { line: [] },
      image: { backdrop: [], portrait: [] },
      style: { box: { color: "red", width: "1px" } },
      attributes: { box: { title: "x" } },
      layout: [{ path: ["main"] }, { path: ["menu"] }],
    });
    Object.assign(stage.after, {
      image: { backdrop: [{}] },
      style: { box: { width: "1px" } },
      attributes: { box: { title: "x" } },
      layout: [{ path: ["main"] }],
    });
    play(beat("A"));
    play(beat("B"));
    await history.rollBack("beat");
    expect(calls.slice(calls.indexOf("text line"), -1)).toEqual([
      "text line",
      "filled backdrop",
      "image portrait",
      'style box {"color":null}',
      "close menu",
    ]);
  });

  test("answers with the reason when there is no such beat, and moves nothing", async () => {
    const { history, play, calls } = historyOf();
    play(beat("A"));
    const back = await history.rollBack("beat");
    const forward = await history.rollForward("beat");
    const choice = await history.rollBack("choice", 7);
    for (const refused of [back, forward, choice]) {
      expect(refused).toMatchObject({ moved: false, reason: expect.anything() });
    }
    expect(calls).toEqual([]);
  });

  test("throws when its checkpoint cannot be restored", async () => {
    const { history, play, sent } = historyOf({ host: { restoreCheckpoint: () => false } });
    play(beat("A"));
    play(beat("B"));
    await expect(history.rollBack("beat")).rejects.toThrow("This beat can no longer be restored.");
    expect(history.run.at).toBe(1);
    expect(sent).toEqual([]);
  });

  test("shows and reports nothing once play goes on while it is drawing", async () => {
    const { history, play, calls, sent, held, finishRestore } = historyOf();
    play(beat("A"));
    play(beat("B"));
    held.restoring = true;
    const rolling = history.rollBack("beat");
    history.supersedeRolls();
    expect(calls.slice(-2)).toEqual(["epoch", "restartPending"]);
    finishRestore();
    expect(await rolling).toMatchObject({ moved: false, superseded: true });
    expect(calls.some((call) => call.startsWith("show"))).toBe(false);
    expect(sent).toEqual([]);
    const count = calls.length;
    history.supersedeRolls();
    expect(calls).toHaveLength(count);
  });

  test("ends without waiting for the drawing when the game is destroyed", async () => {
    const { history, play, sent, held } = historyOf({
      host: { destroyed: true, whenDestroyed: Promise.resolve() },
    });
    play(beat("A"));
    play(beat("B"));
    held.restoring = true;
    expect(await history.rollBack("beat")).toMatchObject({ moved: false, superseded: true });
    expect(sent).toEqual([]);
  });
});
