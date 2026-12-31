import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { compileProgram } from "../harness/compileProgram";
import { compileUI } from "../ui/harness/uiTestHarness";
import { beatText } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "inmemory:///main.sd";

const SCRIPT = [
  "store mood = 0",
  "",
  "scene start",
  "  HERO:",
  "    The first line.",
  "  mood = mood + 1",
  "  -> aside ->",
  "  HERO:",
  "    Back in the main line.",
  "end",
  "",
  "scene aside",
  "  local here = 5",
  "",
  "  HERO:",
  "    Inside the tunnel, mood is {mood}.",
  "  ->->",
  "end",
  "",
].join("\n");

const FIRST = "The first line.";
const TUNNEL = "Inside the tunnel, mood is 1.";
const BACK = "Back in the main line.";

const lineOf = (text: string) =>
  SCRIPT.split("\n").findIndex((line) => line.trim() === text);

const TUNNEL_LINE = lineOf("Inside the tunnel, mood is {mood}.");

let program: ReturnType<typeof compileProgram>;

const play = () => {
  const game = gameUnderTest({
    program,
    now: () => 0,
    setTimeout: (handler: Function) => {
      handler();
      return 0;
    },
  } as never);
  const methods: string[] = [];
  let stop: number | undefined;
  let stopBeat: string | undefined;
  game.connection.outgoing.addListener("*", (message) => {
    const { method, params } = message as unknown as {
      method: string;
      params: any;
    };
    methods.push(method);
    if (method === "game/hitBreakpoint" || method === "game/stepped") {
      stop = params?.location?.range?.start?.line;
      stopBeat = params?.beat;
    }
  });
  const internal = game as any;
  const settling = vi.spyOn(Coordinator.prototype, "onSettle");
  const typing = vi.spyOn(Coordinator.prototype, "onExecute");
  const onScreen = () => {
    const coordinator = internal._coordinator;
    const text = Object.values(internal._shownBeatOnScreen?.text ?? {})
      .flat()
      .map((t: any) => t.text)
      .filter((t: string) => t !== "HERO")
      .join("")
      .trim();
    return {
      text,
      settled: settling.mock.contexts.includes(coordinator),
      typed: typing.mock.contexts.includes(coordinator),
    };
  };
  const beats = () => internal._runHistory.run.beats.length as number;
  return {
    game,
    methods,
    onScreen,
    beats,
    stoppedAt: () => stop,
    stopBeat: () => stopBeat,
  };
};

const settledOn = (text: string) => ({ text, settled: true, typed: false });

const stepIntoTunnelBeat = (h: ReturnType<typeof play>) => {
  h.game.setBreakpoints([{ file: MAIN, line: lineOf("-> aside ->") }]);
  h.game.start();
  h.game.clickedToContinue();
  h.game.step("in");
  h.game.step("in");
  h.game.step("in");
  expect(h.stoppedAt()).toBe(TUNNEL_LINE);
  expect(h.game.paused).toBe(true);
};

describe("a debugger stop presents the beat it reaches", () => {
  beforeAll(() => {
    program = compileProgram(SCRIPT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("presents each beat a Step Over reaches, drawn settled while paused", () => {
    const h = play();
    h.game.start();
    h.game.pause();
    const stops: { line?: number; text: string; settled: boolean }[] = [];
    for (let i = 0; i < 4; i += 1) {
      h.game.step("over");
      const { text, settled } = h.onScreen();
      stops.push({ line: h.stoppedAt(), text, settled });
    }
    expect(stops).toEqual([
      { line: lineOf("mood = mood + 1"), text: FIRST, settled: false },
      { line: lineOf("-> aside ->"), text: FIRST, settled: false },
      { line: lineOf(BACK), text: TUNNEL, settled: true },
      { line: lineOf(BACK), text: BACK, settled: true },
    ]);
    expect(h.game.paused).toBe(true);
  });

  it("presents the beat a Step In reaches", () => {
    const h = play();
    h.game.setBreakpoints([{ file: MAIN, line: lineOf("-> aside ->") }]);
    h.game.start();
    h.game.clickedToContinue();
    h.game.step("in");
    expect(h.stoppedAt()).toBe(lineOf("local here = 5"));
    h.game.step("in");
    h.game.step("in");
    expect(h.stoppedAt()).toBe(TUNNEL_LINE);
    expect(h.onScreen()).toEqual(settledOn(TUNNEL));
    expect(h.game.paused).toBe(true);
  });

  it("leaves the tunnel's beat a Step Out passes on screen, settled, at the caller's next line", () => {
    const h = play();
    h.game.setBreakpoints([{ file: MAIN, line: lineOf("local here = 5") }]);
    h.game.start();
    h.game.clickedToContinue();
    const before = h.beats();
    h.game.step("out");
    expect(h.stoppedAt()).toBe(lineOf(BACK));
    expect(h.onScreen()).toEqual(settledOn(TUNNEL));
    expect(h.beats()).toBe(before + 1);
    expect(h.game.paused).toBe(true);
    h.game.step("over");
    expect(h.stoppedAt()).toBe(lineOf(BACK));
    expect(h.onScreen()).toEqual(settledOn(BACK));
    expect(h.game.paused).toBe(true);
  });

  it("resumes on a beat a Step presented without showing it again or skipping it", () => {
    const h = play();
    stepIntoTunnelBeat(h);
    expect(h.onScreen()).toEqual(settledOn(TUNNEL));
    const presented = h.beats();
    h.methods.length = 0;
    expect(h.game.resume()).toBe(false);
    expect(h.game.paused).toBe(false);
    expect(h.beats()).toBe(presented);
    expect(h.onScreen()).toEqual(settledOn(TUNNEL));
    expect(h.methods).not.toContain("game/awaitingInteraction");
    h.game.clickedToContinue();
    expect(h.onScreen().text).toBe(BACK);
    expect(h.beats()).toBe(presented + 1);
  });

  it("moves on with a Step from a beat a Step presented", () => {
    const h = play();
    stepIntoTunnelBeat(h);
    const presented = h.beats();
    h.game.step("over");
    expect(h.stoppedAt()).toBe(lineOf("->->"));
    expect(h.beats()).toBe(presented);
  });

  it("keeps the beat on screen through a Pause and Resume, then advances on a click", () => {
    const h = play();
    h.game.start();
    const shown = h.beats();
    h.game.pause();
    expect(h.beats()).toBe(shown);
    expect(h.game.resume()).toBe(false);
    expect(h.beats()).toBe(shown);
    expect(h.onScreen().text).toBe(FIRST);
    h.game.clickedToContinue();
    expect(h.onScreen().text).toBe(TUNNEL);
    expect(h.beats()).toBe(shown + 1);
  });

  it("changes nothing at a stop on a line with no beat", () => {
    const h = play();
    h.game.setBreakpoints([{ file: MAIN, line: lineOf("mood = mood + 1") }]);
    h.game.start();
    const before = h.beats();
    h.game.clickedToContinue();
    expect(h.stoppedAt()).toBe(lineOf("mood = mood + 1"));
    expect(h.onScreen().text).toBe(FIRST);
    expect(h.beats()).toBe(before);
    expect(h.game.paused).toBe(false);
    expect(h.game.awaitingResume).toBe(true);
  });

  it("open question for the maintainer: a breakpoint on a dialogue line still stops before the line runs, with the previous beat on screen", () => {
    const h = play();
    h.game.setBreakpoints([{ file: MAIN, line: TUNNEL_LINE }]);
    h.game.start();
    const before = h.beats();
    h.game.clickedToContinue();
    expect(h.stoppedAt()).toBe(TUNNEL_LINE);
    expect(h.onScreen().text).toBe(FIRST);
    expect(h.beats()).toBe(before);
    expect(h.game.paused).toBe(false);
    expect(h.game.awaitingResume).toBe(true);
    h.game.resume();
    expect(h.onScreen()).toEqual({ text: TUNNEL, settled: false, typed: true });
    expect(h.beats()).toBe(before + 1);
  });
});

describe("a debugger stop leaves a beat the settled drawing cannot finish to run as it plays", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const CUTSCENE_ASSETS = [
    {
      uri: "inmemory:///intro.webm",
      type: "video",
      name: "intro",
      ext: "webm",
      src: "/intro.webm",
    },
  ];

  const make = (
    source: string,
    assets?: typeof CUTSCENE_ASSETS,
  ): Game => {
    const compiled = assets
      ? compileUI(source, { assets: assets as never }).program
      : compileProgram(source);
    expect(compiled.chunks).toBeDefined();
    return gameUnderTest({
      program: compiled,
      now: () => 0,
      setTimeout: () => 0,
      log: () => {},
    } as never);
  };

  const shown = (game: Game) => (game as any)._shownBeatOnScreen;

  const tick = (game: Game) => game.update({ deltaMS: 0 } as never);

  const stepUntil = (game: Game, reached: () => boolean) => {
    for (let i = 0; i < 80 && !reached() && !game.ending; i += 1) {
      game.step("over");
    }
    expect(reached()).toBe(true);
  };

  it("runs a load a Step reaches, once", () => {
    const game = make(
      "scene start\n  Before.\n  -> load other\nend\nscene other\n  After.\nend\n",
    );
    const settling = vi.spyOn(Coordinator.prototype, "onSettle");
    const load = vi
      .spyOn(game.module.assets, "runLoad")
      .mockReturnValue(null as never);
    game.start();
    game.pause();
    stepUntil(game, () => Boolean(shown(game)?.load));
    expect(settling).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    game.resume();
    tick(game);
    tick(game);
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith([{ name: "other" }]);
  });

  it("opens no loading screen for a load a Step stops on until Resume", () => {
    const source = [
      "store visits = 0",
      "scene start",
      "  Before.",
      "  visits = visits + 10",
      "  -> load other",
      "end",
      "scene other",
      "  Loaded.",
      "end",
      "",
    ].join("\n");
    const game = make(source, CUTSCENE_ASSETS);
    const at = (text: string) =>
      source.split("\n").findIndex((line) => line.trim() === text);
    let stop: number | undefined;
    game.connection.outgoing.addListener("*", (message) => {
      const { method, params } = message as unknown as {
        method: string;
        params: any;
      };
      if (method === "game/hitBreakpoint" || method === "game/stepped") {
        stop = params?.location?.range?.start?.line;
      }
    });
    game.setBreakpoints([{ file: MAIN, line: at("visits = visits + 10") }]);
    game.start();
    for (let i = 0; i < 4 && stop === undefined; i += 1) {
      game.continue();
    }
    expect(stop).toBe(at("visits = visits + 10"));
    const loading = vi.spyOn(game.module.ui, "beginLoading");
    for (let i = 0; i < 4 && !shown(game)?.load; i += 1) {
      game.step("over");
    }
    expect(shown(game)?.load).toEqual([{ name: "other" }]);
    expect(stop).toBe(at("-> load other"));
    expect(game.paused).toBe(true);
    expect(loading).not.toHaveBeenCalled();
    game.resume();
    tick(game);
    expect(loading).toHaveBeenCalledOnce();
  });

  it("starts no cutscene whose assets are ready at a Step's stop until Resume, then plays it once", () => {
    const game = make(
      "scene start\n  Before.\n  [[play intro]]\n  After.\nend\n",
      CUTSCENE_ASSETS,
    );
    vi.spyOn(game.module.assets, "prepareBeat").mockReturnValue(null as never);
    const cutscene = vi.spyOn(game.module.ui, "runCutscene").mockReturnValue(0);
    game.start();
    game.pause();
    stepUntil(game, () => Boolean(shown(game)?.cutscene));
    expect(game.paused).toBe(true);
    expect(cutscene).not.toHaveBeenCalled();
    const coordinator = (game as any)._coordinator;
    expect(game.resume()).toBe(false);
    tick(game);
    tick(game);
    expect((game as any)._coordinator).toBe(coordinator);
    expect(cutscene).toHaveBeenCalledOnce();
    expect(cutscene).toHaveBeenCalledWith({ name: "intro" });
  });

  it("holds a cutscene a Step reaches until Resume, and Resume plays it rather than passing it", () => {
    const game = make(
      "scene start\n  Before.\n  [[play intro]]\n  After.\nend\n",
      CUTSCENE_ASSETS,
    );
    const settling = vi.spyOn(Coordinator.prototype, "onSettle");
    const playing = vi.spyOn(Coordinator.prototype, "onExecute");
    const holding = vi.spyOn(Coordinator.prototype, "onHold");
    vi.spyOn(game.module.ui, "runCutscene").mockReturnValue(0);
    game.start();
    game.pause();
    stepUntil(game, () => Boolean(shown(game)?.cutscene));
    const coordinator = (game as any)._coordinator;
    expect(coordinator._instructions.cutscene).toEqual([{ name: "intro" }]);
    expect(holding.mock.contexts).toContain(coordinator);
    expect(playing.mock.contexts).not.toContain(coordinator);
    expect(settling).not.toHaveBeenCalled();
    expect(game.paused).toBe(true);
    const beats = (game as any)._runHistory.run.beats.length;
    expect(game.resume()).toBe(false);
    expect(game.paused).toBe(false);
    tick(game);
    expect((game as any)._coordinator).toBe(coordinator);
    expect((game as any)._runHistory.run.beats.length).toBe(beats);
  });

  it("keeps a held music beat's loop when history returns to it after Resume", async () => {
    const game = make(
      [
        "define audio.theme {",
        '  src = "https://example.com/theme.wav"',
        "  loop = true",
        "}",
        "scene start",
        "  Before.",
        "  ((play music theme)) With music.",
        "  Later.",
        "end",
        "",
      ].join("\n"),
      CUTSCENE_ASSETS,
    );
    vi.spyOn(game.module.assets, "prepareBeat").mockReturnValue(null as never);
    vi.spyOn(game.module.audio as any, "loadAllAudio").mockResolvedValue(
      undefined,
    );
    game.start();
    game.pause();
    stepUntil(game, () => Boolean(shown(game)?.audio?.music?.length));
    expect(game.module.audio.loopsPlaying().get("music")?.size ?? 0).toBe(0);
    game.resume();
    tick(game);
    await Promise.resolve();
    await Promise.resolve();
    game.update({ deltaMS: 100 } as never);
    expect(game.module.audio.loopsPlaying().get("music")?.size).toBe(1);
    game.clickedToContinue();
    expect(beatText(game.vm).trim()).toBe("Later.");
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(beatText(game.vm)).toContain("With music.");
    expect(game.module.audio.loopsHeld().get("music")?.size ?? 0).toBe(1);
    expect(game.module.audio.loopsPlaying().get("music")?.size ?? 0).toBe(1);
  });

  it("schedules the music a Step reaches and starts it only on Resume", async () => {
    const game = make(
      [
        "define audio.theme {",
        '  src = "https://example.com/theme.wav"',
        "}",
        "",
        "scene start",
        "  Before.",
        "  ((play music theme))",
        "  With music.",
        "end",
        "",
      ].join("\n"),
    );
    const settling = vi.spyOn(Coordinator.prototype, "onSettle");
    vi.spyOn(game.module.assets, "prepareBeat").mockReturnValue(null as never);
    vi.spyOn(game.module.audio as any, "loadAllAudio").mockResolvedValue(
      undefined,
    );
    const schedule = vi.spyOn(game.module.audio, "schedule");
    const start = vi.spyOn(game.module.audio, "triggerAll");
    const started = () =>
      start.mock.calls.filter(([ids]) => ids.length > 0).length;
    game.start();
    game.pause();
    stepUntil(game, () => Boolean(shown(game)?.audio?.music?.length));
    expect(settling).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledWith("music", expect.anything());
    await Promise.resolve();
    await Promise.resolve();
    expect(started()).toBe(0);
    game.resume();
    tick(game);
    expect(started()).toBe(1);
  });

  it("keeps a playing line whose music has not loaded waiting through a Step, and starts it once on Resume", async () => {
    const game = make(
      [
        "define audio.theme {",
        '  src = "https://example.com/theme.wav"',
        "}",
        "store mood = 0",
        "",
        "scene start",
        "  ((play music theme)) With music.",
        "  mood = mood + 1",
        "  mood = mood + 1",
        "  Later.",
        "end",
        "",
      ].join("\n"),
    );
    let loaded!: () => void;
    vi.spyOn(game.module.assets, "prepareBeat").mockReturnValue(null as never);
    vi.spyOn(game.module.audio as any, "loadAllAudio").mockReturnValue(
      new Promise<void>((resolve) => (loaded = resolve)),
    );
    const start = vi.spyOn(game.module.audio, "triggerAll");
    const present = vi.spyOn(game.module.ui, "line");
    const started = () =>
      start.mock.calls.filter(([ids]) => ids.length > 0).length;
    game.start();
    game.pause();
    game.step("over");
    loaded();
    await Promise.resolve();
    await Promise.resolve();
    expect(shown(game)?.audio?.music?.length).toBe(1);
    expect(present).not.toHaveBeenCalled();
    expect(started()).toBe(0);
    game.unpause();
    tick(game);
    tick(game);
    expect(present).toHaveBeenCalledOnce();
    expect(started()).toBe(1);
  });

  it("keeps a held roll on the beat it restored when a beat is still queued there", async () => {
    const game = make(
      "scene start\n  Before. [[play intro]] After.\n  Last.\nend\n",
      CUTSCENE_ASSETS,
    );
    vi.spyOn(game.module.ui, "runCutscene").mockReturnValue(0);
    game.start();
    const first = shown(game);
    expect(game.module.interpreter.hasQueuedBeats).toBe(true);
    game.clickedToContinue();
    game.clickedToContinue();
    await game.rollBack("beat");
    await game.rollBack("beat");
    expect(shown(game)).toEqual(first);
    const count = (game as any)._runHistory.run.beats.length;
    game.pause();
    expect(shown(game)).toEqual(first);
    expect((game as any)._runHistory.run.beats.length).toBe(count);
    expect(game.history.behindLatest).toBe(true);
  });
});

describe("a beat a Step presents joins the page as a new beat", () => {
  const TEXTSTREAM = [
    "override config.ui {",
    '  layouts_initial = { "textstream" }',
    "}",
    "scene start",
    "  First beat.",
    "  Second beat.",
    "  Third beat.",
    "end",
    "",
  ].join("\n");

  const paragraphs = (game: Game) =>
    game.module.ui.page.entries
      .filter((entry) => entry.text)
      .map((entry) => entry.text!.map((event) => event.text).join(""));

  it("keeps the earlier paragraph in a textstream, through the stop and Resume", () => {
    const { program: compiled } = compileUI(TEXTSTREAM);
    const game = gameUnderTest({
      program: compiled,
      now: () => 0,
      setTimeout: () => 0,
      log: () => {},
    } as never);
    game.start();
    expect(paragraphs(game)).toEqual(["First beat."]);
    game.pause();
    for (let i = 0; i < 30 && (game as any)._runHistory.run.beats.length < 2; i += 1) {
      game.step("over");
    }
    expect(game.paused).toBe(true);
    expect(paragraphs(game)).toEqual(["First beat.", "Second beat."]);
    expect(game.resume()).toBe(false);
    expect(paragraphs(game)).toEqual(["First beat.", "Second beat."]);
    game.clickedToContinue();
    expect(paragraphs(game)).toEqual([
      "First beat.",
      "Second beat.",
      "Third beat.",
    ]);
  });
});

describe("a beat a Step presents ends the sound and voice of the beat before it, as a click does", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  for (const channel of ["sound", "voice"] as const) {
    for (const advance of ["click", "step"] as const) {
      it(`stops a looping ${channel} on a ${advance} to a plain beat`, async () => {
        const { program: compiled } = compileUI(
          [
            "define audio.asset {",
            '  src = "https://example.com/a.wav"',
            "  loop = true",
            "}",
            "scene start",
            `  ((play ${channel} asset)) First.`,
            "  Second.",
            "  Third.",
            "end",
            "",
          ].join("\n"),
        );
        const game = gameUnderTest({
          program: compiled,
          now: () => 0,
          setTimeout: () => 0,
          log: () => {},
        } as never);
        vi.spyOn(game.module.audio as any, "loadAllAudio").mockResolvedValue(
          undefined,
        );
        vi.spyOn(game.module.assets, "prepareBeat").mockReturnValue(
          null as never,
        );
        game.start();
        await settle();
        (game as any)._coordinator.onUpdate({ deltaMS: 0 });
        expect(game.module.audio.loopsHeld().get(channel)?.size).toBe(1);
        if (advance === "step") {
          game.pause();
          for (
            let i = 0;
            i < 30 && (game as any)._runHistory.run.beats.length < 2;
            i += 1
          ) {
            game.step("over");
          }
          expect(game.paused).toBe(true);
          expect(game.resume()).toBe(false);
        } else {
          game.clickedToContinue();
        }
        expect(beatText(game.vm).trim()).toBe("Second.");
        await settle();
        expect(game.module.audio.loopsHeld().get(channel)?.size ?? 0).toBe(0);
      });
    }
  }

  it("tells the assets a presented beat is displayed, as a played beat does, and a restored beat does not", async () => {
    const { program: compiled } = compileUI(
      "scene start\n  First.\n  Second.\n  Third.\nend\n",
    );
    const game = gameUnderTest({
      program: compiled,
      now: () => 0,
      setTimeout: () => 0,
      log: () => {},
    } as never);
    game.start();
    const displayed = vi.spyOn(game.module.assets, "onBeatDisplayed");
    game.pause();
    game.step("over");
    expect((game as any)._runHistory.run.beats.length).toBe(1);
    expect(displayed).toHaveBeenCalledOnce();
    displayed.mockClear();
    for (let i = 0; i < 30 && (game as any)._runHistory.run.beats.length < 2; i += 1) {
      game.step("over");
    }
    expect(displayed).toHaveBeenCalledOnce();
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(displayed).toHaveBeenCalledOnce();
  });
});

describe("a stop notification says whether the stopped line's beat is on screen", () => {
  beforeAll(() => {
    program = compileProgram(SCRIPT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports shown where a Step presented the beat and none where the line has not run", () => {
    const h = play();
    h.game.start();
    h.game.pause();
    const stops: { line?: number; beat?: string }[] = [];
    for (let i = 0; i < 4; i += 1) {
      h.game.step("over");
      stops.push({ line: h.stoppedAt(), beat: h.stopBeat() });
    }
    expect(stops).toEqual([
      { line: lineOf("mood = mood + 1"), beat: "none" },
      { line: lineOf("-> aside ->"), beat: "none" },
      { line: lineOf(BACK), beat: "none" },
      { line: lineOf(BACK), beat: "shown" },
    ]);
  });

  it("reports none at a breakpoint on a dialogue line, with the previous beat on screen", () => {
    const h = play();
    h.game.setBreakpoints([{ file: MAIN, line: TUNNEL_LINE }]);
    h.game.start();
    h.game.clickedToContinue();
    expect(h.methods).toContain("game/hitBreakpoint");
    expect(h.stoppedAt()).toBe(TUNNEL_LINE);
    expect(h.onScreen().text).toBe(FIRST);
    expect(h.stopBeat()).toBe("none");
  });

  it("reports held where a Step presented a media beat that waits for Resume", () => {
    const compiled = compileUI(
      "scene start\n  Before.\n  [[play intro]]\n  After.\nend\n",
      {
        assets: [
          {
            uri: "inmemory:///intro.webm",
            type: "video",
            name: "intro",
            ext: "webm",
            src: "/intro.webm",
          },
        ] as never,
      },
    ).program;
    const game = gameUnderTest({
      program: compiled,
      now: () => 0,
      setTimeout: () => 0,
      log: () => {},
    } as never);
    const beats: string[] = [];
    game.connection.outgoing.addListener("game/stepped", (message) => {
      beats.push((message as any).params.beat);
    });
    vi.spyOn(game.module.ui, "runCutscene").mockReturnValue(0);
    game.start();
    game.pause();
    for (
      let i = 0;
      i < 80 && !(game as any)._shownBeatOnScreen?.cutscene;
      i += 1
    ) {
      game.step("over");
    }
    expect((game as any)._shownBeatOnScreen?.cutscene).toBeTruthy();
    expect(beats.at(-1)).toBe("held");
  });
});
