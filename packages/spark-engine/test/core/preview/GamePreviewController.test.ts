import { describe, expect, test } from "vitest";
import {
  GamePreviewController,
  type PreviewHost,
} from "../../../src/game/core/preview/GamePreviewController";
import type { Instructions } from "../../../src/game/core/types/Instructions";

const LINES: Record<number, number> = { 3: 30, 4: 40 };

const beat = (text: string): Instructions =>
  ({ text: { line: [{ text }] } }) as unknown as Instructions;

const previewOf = (options: { shows?: Instructions | null; loads?: boolean; host?: Partial<PreviewHost> } = {}) => {
  const calls: string[] = [];
  const call =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args.filter((arg) => arg !== undefined)].map(String).join(" "));
  const gates: { settle: () => void; abandoned: boolean; released: boolean }[] = [];
  const context = { system: { previewing: undefined as unknown } };
  let given: any;
  const audio = {
    settlePreview: call("settle audio"),
    recordBeat: call("record audio"),
    restartPending: call("restart audio"),
    silence: call("silence"),
    forgetHeard: call("forget heard"),
  };
  const module = {
    ui: {
      reveal: call("reveal"),
      setWaitingIndicator: () => {},
      openLayoutsAfter: () => [],
      streams: { end: () => {} },
      setBeatPlaying: call("beat playing"),
      holdForPlay: (cutscene?: { name: string }) => {
        call(cutscene ? `hold screen for ${cutscene.name}` : "hold screen")();
        return cutscene?.name === "intro";
      },
      afterCompose: (run: () => void) => run(),
      beatOnlyRefusal: () => null,
      standing: null,
    },
    audio,
    assets: {
      releaseAbandonedGates: call("release abandoned"),
      onPreviewAudioChanged: () => {},
      gatePreviewBeat: () => {
        if (!options.loads) {
          return null;
        }
        let settle = () => {};
        const settled = new Promise<void>((resolve) => (settle = resolve));
        const gate = { settle, abandoned: false, released: false };
        gates.push(gate);
        return {
          settled,
          release: () => void (gate.released = true),
          abandon: () => void (gate.abandoned = true),
        };
      },
    },
    interpreter: { clearQueuedBeats: () => {} },
  };
  const planner = {
    simulation: undefined,
    startAddress: undefined as number | undefined,
    forgetRoute: call("forget route"),
    routeOfProgram: () => undefined,
  };
  const host: PreviewHost = {
    stage: { context, module, program: {}, startingDisplayMode: "textbox" } as never,
    running: false,
    destroyed: false,
    clock: { add: call("clock add"), remove: call("clock remove"), start: call("clock start"), stop: call("clock stop") } as never,
    reporter: {
      awaitingInteraction: call("awaiting"),
      executed: call("executed"),
      executedParams: () => "params" as never,
      playedBeat: call("played"),
      previewed: call("previewed"),
    },
    coordinator: null,
    present: (instructions, options) => {
      given = options;
      call("present")(instructions.text!["line"]![0]!.text);
      host.coordinator = { shouldContinue: () => false, settle: call("settle beat"), release: call("release beat") } as never;
      return host.coordinator!;
    },
    dropCoordinator: () => void (host.coordinator = null),
    enterPreviewing: () => {},
    beginExecution: () => {},
    forgetExecution: () => {},
    observeScene: call("scene"),
    jumpTo: call("jump"),
    play: () => {
      if (options.shows !== null) {
        preview.hold(options.shows ?? beat("Hello."));
      }
    },
    clearChoices: () => {},
    noteShownChoices: () => {},
    checkpoint: call("checkpoint"),
    replaceCheckpoint: call("replace checkpoint"),
    showEndingOnPage: () => {},
    previewShown: () => {},
    update: () => {},
    reset: call("reset"),
    connect: async () => call("connect")(),
    ...options.host,
  };
  const view = {
    program: {},
    locator: { addressAt: (_: string, line: number) => LINES[line] ?? null },
    sceneOf: () => "main",
    locationOf: () => undefined,
  };
  const preview = new GamePreviewController(view as never, planner as never, host);
  return { preview, host, calls, gates, context, planner, finishPlay: () => given.played() };
};

describe("the preview of a line", () => {
  test("runs from its address and shows the beat it holds at once when nothing has to load", async () => {
    const { preview, calls, planner, context } = previewOf();
    expect(await preview.preview("main.sd", 3)).toBe(30);
    expect(planner.startAddress).toBe(30);
    expect(context.system.previewing).toBe(30);
    expect(preview.previewShowsBeat).toBe(true);
    expect(preview.holdingFlush).toBe(false);
    expect(calls).toEqual([
      "scene 30",
      "jump 30",
      "present Hello.",
      "awaiting false",
      "record audio",
      "settle audio",
      "checkpoint",
      "executed params",
      "previewed 30",
    ]);
  });

  test("does nothing while the game runs", async () => {
    const { preview, calls } = previewOf({ host: { running: true } });
    expect(await preview.preview("main.sd", 3)).toBeNull();
    expect(calls).toEqual([]);
  });

  test("of a line with no address reveals the page and shows no beat", async () => {
    const { preview, calls } = previewOf();
    await preview.preview("main.sd", 3);
    calls.length = 0;
    expect(await preview.preview("main.sd", 99)).toBeNull();
    expect(preview.previewShowsBeat).toBe(false);
    expect(preview.previewedAddress).toBeUndefined();
    expect(calls).toEqual(["release abandoned", "reveal"]);
  });

  test("already shown is not run again", async () => {
    const { preview, calls } = previewOf();
    await preview.preview("main.sd", 3);
    calls.length = 0;
    expect(await preview.preview("main.sd", 3)).toBe(30);
    expect(calls).toEqual([]);
  });

  test("waits for the beat's assets, and a newer preview abandons the wait and shows only its own beat", async () => {
    const { preview, calls, gates } = previewOf({ loads: true });
    const first = preview.preview("main.sd", 3);
    expect(calls).not.toContain("present Hello.");
    const second = preview.preview("main.sd", 4);
    expect(gates[0]!.abandoned).toBe(true);
    expect(await first).toBeNull();
    expect(gates[0]!.released).toBe(true);
    expect(calls).not.toContain("present Hello.");
    gates[1]!.settle();
    expect(await second).toBe(40);
    expect(gates[1]!).toMatchObject({ abandoned: false, released: true });
    expect(calls.filter((call) => /^(present|previewed)/.test(call))).toEqual(["present Hello.", "previewed 40"]);
  });

  test("of a point that shows nothing reports it without presenting a beat", async () => {
    const { preview, calls } = previewOf({ shows: null });
    expect(await preview.preview("main.sd", 3)).toBe(30);
    expect(preview.previewShowsBeat).toBe(false);
    expect(preview.previewShownDescription).toBeNull();
    expect(calls).toEqual(["scene 30", "jump 30", "settle audio", "executed params", "previewed 30"]);
  });
});

describe("a beat played in the preview", () => {
  test("runs the clock until it has played, then replaces its checkpoint and reports the play", async () => {
    const { preview, host, calls, finishPlay } = previewOf();
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(preview.playingBeat).toBe(true);
    expect(preview.plays(host.coordinator!)).toBe(true);
    expect(calls.filter((call) => call.startsWith("clock"))).toEqual([expect.stringMatching(/^clock add/), "clock start"]);
    calls.length = 0;
    finishPlay();
    expect(preview.playingBeat).toBe(false);
    expect(host.coordinator).toBeNull();
    expect(calls).toEqual([
      "replace checkpoint",
      "beat playing false",
      "release beat",
      expect.stringMatching(/^clock remove/),
      "clock stop",
      "played 7",
    ]);
  });

  test("counts as shown once it has played, and a still at once", async () => {
    let shown = 0;
    const { preview, finishPlay } = previewOf({ host: { previewShown: () => void (shown += 1) } });
    await preview.preview("main.sd", 3);
    expect(shown).toBe(1);
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(shown).toBe(1);
    finishPlay();
    expect(shown).toBe(2);
  });

  test("holds the screen for the beat, and holds nothing when there is no beat to draw", async () => {
    const playing = previewOf();
    await playing.preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(playing.calls.filter((call) => /^(hold screen|present)/.test(call))).toEqual(["hold screen", "present Hello."]);
    const still = previewOf();
    await still.preview.preview("main.sd", 3);
    expect(still.calls).not.toContain("hold screen");
    const empty = previewOf({ shows: null });
    await empty.preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(empty.calls).not.toContain("hold screen");
  });

  test("holds the screen for the cutscene that the beat plays, and says so until it has played", async () => {
    const shows = { ...beat("Watch."), cutscene: [{ name: "intro" }] } as unknown as Instructions;
    const { preview, calls, finishPlay } = previewOf({ shows });
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(calls.filter((call) => /^(hold screen|present)/.test(call))).toEqual(["hold screen for intro", "present Watch."]);
    expect(preview.playingBeatCutscene).toBe(true);
    finishPlay();
    expect(preview.playingBeatCutscene).toBe(false);
  });

  test.each([
    ["has none", beat("Hello.")],
    ["names a video that is not defined", { ...beat("Watch."), cutscene: [{ name: "lost" }] } as unknown as Instructions],
  ])("plays no cutscene when the beat %s", async (_what, shows) => {
    const { preview } = previewOf({ shows });
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(preview.playingBeat).toBe(true);
    expect(preview.playingBeatCutscene).toBe(false);
  });

  test("shows the story's ending once it has played, and a still shows it at once", async () => {
    const endings: unknown[] = [];
    const { preview, finishPlay } = previewOf({ host: { showEndingOnPage: (kind) => void endings.push(kind) } });
    preview.previewEnding = { kind: "out", location: null };
    await preview.preview("main.sd", 3);
    expect(endings).toEqual(["out"]);
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    expect(endings).toEqual(["out", null]);
    finishPlay();
    expect(endings).toEqual(["out", null, "out"]);
  });

  test("is ended by a newer preview", async () => {
    const { preview, calls } = previewOf();
    await preview.preview("main.sd", 3, undefined, undefined, { playId: 7 });
    await preview.preview("main.sd", 4);
    expect(preview.playingBeat).toBe(false);
    expect(calls).toContain("played 7");
  });
});

describe("a preview of nothing", () => {
  test("forgets the previewed line and reports only while it is still wanted", async () => {
    const { preview, calls } = previewOf();
    await preview.preview("main.sd", 3);
    calls.length = 0;
    expect(await preview.previewNothing(() => {}, () => true)).toBe(false);
    expect(preview.previewFrom).toBeUndefined();
    expect(preview.previewAddress).toBeUndefined();
    expect(calls).toEqual(["reset", "forget route", "connect"]);
  });
});
