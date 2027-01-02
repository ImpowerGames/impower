import { describe, expect, it } from "vitest";
import { Instructions } from "../../../../src/game/core/types/Instructions";
import { Clock } from "../../../../src/game/core/classes/Clock";
import { BEAT_LEAD_MS } from "../../../../src/game/core/utils/sharedClock";
import { Coordinator } from "../../../../src/game/core/classes/Coordinator";
import type { Game } from "../../../../src/game/core/classes/Game";
import { EventMessage } from "../../../../src/game/core/classes/messages/EventMessage";

const NOW = 5000;

const STAY = 0;
const AUTO_ADVANCED = 1;
const INTERACTED = 2;

interface Calls {
  clickedToContinue: number;
  autoAdvancedToContinue: number;
  chosePathToContinue: number[];
  textWrites: { target: string; instant: boolean; time?: number }[];
  audioTriggerTimes: (number | undefined)[];
  loadedWorlds: string[];
  cutscenes: string[];
  skippedCutscenes: number;
}

const createGame = (
  overrides: {
    autoAdvanceDelay?: number;
    previewing?: boolean;
    outputLatency?: number;
    now?: () => number;
  } = {},
) => {
  const calls: Calls = {
    clickedToContinue: 0,
    autoAdvancedToContinue: 0,
    chosePathToContinue: [],
    textWrites: [],
    audioTriggerTimes: [],
    loadedWorlds: [],
    cutscenes: [],
    skippedCutscenes: 0,
  };
  const game = {
    replaying: false,
    shownBeat: () => {},
    context: {
      system: {
        previewing: overrides.previewing,
        simulating: undefined,
        now: overrides.now ?? (() => NOW),
        setTimeout: (handler: Function) => {
          handler();
          return 0;
        },
      },
      preferences: {
        flow: { auto_advance_delay: overrides.autoAdvanceDelay ?? 0 },
      },
    },
    module: {
      interpreter: { queuedBeats: [] },
      world: {
        loadWorld: (name: string) => calls.loadedWorlds.push(name),
      },
      ui: {
        initialLayoutsOpened: true,
        premountOpened: () => {},
        page: { shown: () => {} },
        streams: { shown: () => {}, record: () => {}, show: () => {}, typed: () => {} },
        casts: { shown: () => {}, record: () => {}, show: () => {}, showText: () => {} },
        clears: { show: (_beat: unknown, routed: unknown) => routed },
        openedLayoutsAfter: () => ["main"],
        openLayoutsAfter: () => [],
        showingsAfter: () => ["main"],
        showingsClosedBy: () => new Set(),
        textElements: () => [],
        whenLayoutsSettled: () => null,
        setMotion: () => {},
        startBeat: () => 1,
        beginBeat: () => undefined,
        wordsTime: (time: number) => time,
        closeBeat: () => {},
        settleBeatPictures: () => {},
        passing: false,
        joinPassing: () => false,
        endPassing: () => false,
        turning: false,
        line: () => {},
        noteImageRecordsBeforeWrite: () => {},
        takeImageRecordsBeforeWrite: () => undefined,
        noteSearchedConditions: () => undefined,
        beginPresentation: () => 0,
        layoutHolds: () => true,
        getTransientTargets: () => [],
        restoreClearedText: () => {},
        applyLayoutInstructions: () => {},
        refreshLayouts: () => {},
        speak: () => {},
        beginCompose: () => false,
        composeSource: () => {},
        composeWait: () => {},
        endCompose: async () => {},
        afterCompose: (work: () => void) => work(),
        reveal: () => {},
        hideAll: () => {},
        observe: () => {},
        unobserve: () => {},
        text: {
          change: (
            reason: string,
            target: string | string[],
            _events?: unknown,
            instant?: boolean,
            time?: number,
          ) => {
            if (reason === "line write" && typeof target === "string") {
              calls.textWrites.push({
                target,
                instant: Boolean(instant),
                ...(time != null ? { time } : {}),
              });
            }
          },
        },
        image: {
          clearAll: () => {},
          clearMarked: () => {},
          restoreCleared: () => {},
          write: () => {},
        },
        redrawStylePictures: () => {},
        style: { update: () => {}, updateWaiting: () => {} },
        setWaitingIndicator: () => {},
        cutsceneEnded: false,
        runCutscene(cutscene: { name: string }) {
          calls.cutscenes.push(cutscene.name);
          return 7;
        },
        skipCutscene: () => {
          calls.skippedCutscenes += 1;
        },
        isReady(id: number) {
          return id !== 7 || this.cutsceneEnded;
        },
        trigger: () => {},
      },
      audio: {
        stopChannel: () => {},
        schedule: () => 0,
        isReady: () => true,
        triggerAll: (_ids: number[], time?: number) =>
          calls.audioTriggerTimes.push(time),
        awaitStart: () => {},
        endTurn: () => {},
        outputLatency: overrides.outputLatency ?? 0,
      },
      assets: {
        prepareBeat: () => null,
        runLoad: (loads: Array<{ name: string }>) => {
          for (const load of loads) {
            calls.loadedWorlds.push(load.name);
          }
          return 0;
        },
        isReady: () => true,
        trigger: () => {},
        onBeatDisplayed: () => {},
        countShownLine: () => {},
        onBeatSettled: () => {},
      },
    },
    clickedToContinue: () => {
      calls.clickedToContinue += 1;
    },
    autoAdvancedToContinue: () => {
      calls.autoAdvancedToContinue += 1;
    },
    chosePathToContinue: (index: number) =>
      calls.chosePathToContinue.push(index),
  };
  return { game: game as unknown as Game, calls };
};

const tick = (deltaMS: number) => ({ deltaMS }) as Clock;

class ProbeCoordinator extends Coordinator<Game> {
  get finishedExecution(): boolean {
    return this._finishedExecution;
  }
  get startedExecution(): boolean {
    return this._startedExecution;
  }
}

const textBeat = (extra: Partial<Instructions> = {}): Instructions => ({
  text: { textbox: [{ text: "Hello." }] as never },
  end: 1,
  ...extra,
});

const midReveal = (instructions: Instructions = textBeat()) => {
  const { game, calls } = createGame();
  const coordinator = new ProbeCoordinator(game, instructions);
  return { coordinator, calls };
};

const finishedBeat = (
  instructions: Instructions = textBeat(),
  gameOverrides: Parameters<typeof createGame>[0] = {},
) => {
  const { game, calls } = createGame(gameOverrides);
  const coordinator = new ProbeCoordinator(game, instructions);
  coordinator.onUpdate(tick(instructions.end * 1000 + BEAT_LEAD_MS));
  return { coordinator, calls };
};

const pointerdown = (button = 0) =>
  EventMessage.type.notification({ type: "pointerdown", button } as never);

const keydown = (key: string, modifiers: Record<string, boolean> = {}) =>
  EventMessage.type.notification({
    type: "keydown",
    key,
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  } as never);

const ADVANCE_INPUTS = [
  ["tap", () => pointerdown(0)],
  ["Enter", () => keydown("Enter")],
  ["Space", () => keydown(" ")],
] as const;

describe("Coordinator", () => {
  describe("advancing a finished beat", () => {
    for (const [name, event] of ADVANCE_INPUTS) {
      it(`advances on ${name}`, () => {
        const { coordinator } = finishedBeat();
        coordinator.onMessage(event());
        expect(coordinator.shouldContinue()).toBe(INTERACTED);
      });
    }

    it("stays put with no interaction", () => {
      const { coordinator } = finishedBeat();
      expect(coordinator.shouldContinue()).toBe(STAY);
    });

    it("consumes the interaction so one press advances one beat", () => {
      const { coordinator } = finishedBeat();
      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(INTERACTED);
      expect(coordinator.shouldContinue()).toBe(STAY);
    });

    it("calls clickedToContinue through onUpdate", () => {
      const { coordinator, calls } = finishedBeat();
      coordinator.onMessage(keydown("Enter"));
      coordinator.onUpdate(tick(16));
      expect(calls.clickedToContinue).toBe(1);
      expect(calls.autoAdvancedToContinue).toBe(0);
    });
  });

  describe("instant reveal mid-type", () => {
    for (const [name, event] of ADVANCE_INPUTS) {
      it(`reveals the rest of the beat on ${name} instead of advancing`, () => {
        const { coordinator, calls } = midReveal();
        expect(calls.textWrites).toEqual([
          { target: "textbox", instant: false, time: NOW + BEAT_LEAD_MS },
        ]);
        expect(calls.audioTriggerTimes).toEqual([NOW + BEAT_LEAD_MS]);

        coordinator.onMessage(event());

        expect(coordinator.shouldContinue()).toBe(STAY);
        expect(calls.textWrites).toContainEqual({
          target: "textbox",
          instant: true,
        });
        expect(calls.clickedToContinue).toBe(0);
      });
    }

    it("advances on the second interaction, once revealed", () => {
      const { coordinator } = midReveal();
      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(STAY);
      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(INTERACTED);
    });
  });

  describe("choices block advancing", () => {
    const withChoices = () => textBeat({ choices: ["choice_0", "choice_1"] });

    for (const [name, event] of ADVANCE_INPUTS) {
      it(`does not advance past choices on ${name}`, () => {
        const { coordinator, calls } = finishedBeat(withChoices());
        coordinator.onMessage(event());
        expect(coordinator.shouldContinue()).toBe(STAY);
        expect(calls.clickedToContinue).toBe(0);
      });
    }

    it("does not instant-reveal past choices mid-type", () => {
      const { coordinator, calls } = midReveal(withChoices());
      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(STAY);
      expect(calls.textWrites).not.toContainEqual({
        target: "textbox",
        instant: true,
      });
    });

    for (const [name, event] of ADVANCE_INPUTS) {
      it(`keeps the beat marked finished after an ignored ${name}`, () => {
        const { coordinator } = finishedBeat(withChoices());
        expect(coordinator.finishedExecution).toBe(true);

        coordinator.onMessage(event());
        coordinator.shouldContinue();

        expect(coordinator.finishedExecution).toBe(true);
      });
    }

    it("keeps the beat marked finished across repeated ignored interactions", () => {
      const { coordinator } = finishedBeat(withChoices());
      for (let i = 0; i < 3; i += 1) {
        coordinator.onMessage(pointerdown(0));
        expect(coordinator.shouldContinue()).toBe(STAY);
      }
      expect(coordinator.finishedExecution).toBe(true);
    });
  });

  describe("execution flag hygiene", () => {
    it("clears the finished flag only when the interaction advances", () => {
      const { coordinator } = finishedBeat();
      expect(coordinator.finishedExecution).toBe(true);

      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(INTERACTED);
      expect(coordinator.finishedExecution).toBe(false);
    });

    it("leaves the finished flag alone for keys that never advance", () => {
      const { coordinator } = finishedBeat();
      coordinator.onMessage(keydown("Escape"));
      expect(coordinator.shouldContinue()).toBe(STAY);
      expect(coordinator.finishedExecution).toBe(true);
    });

    it("marks the beat finished after an instant reveal", () => {
      const { coordinator } = midReveal();
      expect(coordinator.startedExecution).toBe(true);
      expect(coordinator.finishedExecution).toBe(false);

      coordinator.onMessage(keydown("Enter"));
      expect(coordinator.shouldContinue()).toBe(STAY);
      expect(coordinator.finishedExecution).toBe(true);
    });
  });

  describe("keys that must not advance", () => {
    const ignored: [string, ReturnType<typeof keydown>][] = [
      ["auto-repeat Enter", keydown("Enter", { repeat: true })],
      ["auto-repeat Space", keydown(" ", { repeat: true })],
      ["Ctrl+Enter", keydown("Enter", { ctrlKey: true })],
      ["Alt+Enter", keydown("Enter", { altKey: true })],
      ["Meta+Enter", keydown("Enter", { metaKey: true })],
      ["Shift+Space", keydown(" ", { shiftKey: true })],
      ["Escape", keydown("Escape")],
      ["a letter key", keydown("a")],
      ["Tab", keydown("Tab")],
    ];

    for (const [name, event] of ignored) {
      it(`ignores ${name}`, () => {
        const { coordinator } = finishedBeat();
        coordinator.onMessage(event);
        expect(coordinator.shouldContinue()).toBe(STAY);
      });
    }

    it("ignores non-primary pointer buttons", () => {
      const { coordinator } = finishedBeat();
      coordinator.onMessage(pointerdown(2));
      expect(coordinator.shouldContinue()).toBe(STAY);
    });

    it("ignores keyup", () => {
      const { coordinator } = finishedBeat();
      coordinator.onMessage(
        EventMessage.type.notification({
          type: "keyup",
          key: "Enter",
        } as never),
      );
      expect(coordinator.shouldContinue()).toBe(STAY);
    });
  });

  describe("auto advance", () => {
    it("advances without interaction once the delay elapses", () => {
      const { calls } = finishedBeat(textBeat({ auto: true }), {
        autoAdvanceDelay: 0,
      });
      expect(calls.autoAdvancedToContinue).toBe(1);
      expect(calls.clickedToContinue).toBe(0);
    });

    it("waits for the delay before auto advancing", () => {
      const { coordinator, calls } = finishedBeat(textBeat({ auto: true }), {
        autoAdvanceDelay: 5,
      });
      expect(calls.autoAdvancedToContinue).toBe(0);
      expect(coordinator.shouldContinue()).toBe(STAY);
    });

    it("advances a beat with nothing to show once its duration is up", () => {
      const { game } = createGame();
      const coordinator = new Coordinator(game, { end: 0 });
      expect(coordinator.shouldContinue()).toBe(AUTO_ADVANCED);
    });
  });

  describe("readiness between ticks (#2814)", () => {
    const twoSounds = (gameOverrides: Parameters<typeof createGame>[0] = {}, text = true) => {
      const { game, calls } = createGame(gameOverrides);
      const audio = (game.module as any).audio;
      const pending = new Set([1, 2]);
      let next = 0;
      audio.schedule = () => [1, 2][next++];
      audio.isReady = (id: number) => !pending.has(id);
      const audioOnly = { audio: { music: [], sound: [] } as never, end: 0 };
      const instructions = text ? textBeat(audioOnly) : audioOnly;
      const coordinator = new ProbeCoordinator(game, instructions);
      return { coordinator, calls, pending };
    };

    it("becomes ready when its last load completes, with no tick in between", () => {
      const { coordinator, calls, pending } = twoSounds();
      expect(calls.audioTriggerTimes).toEqual([]);

      pending.delete(1);
      coordinator.recheckReadiness();
      expect(calls.audioTriggerTimes).toEqual([]);
      expect(calls.textWrites).toEqual([]);
      expect(coordinator.startedExecution).toBe(false);

      pending.delete(2);
      coordinator.recheckReadiness();
      expect(calls.audioTriggerTimes).toEqual([NOW + BEAT_LEAD_MS]);
      expect(calls.textWrites).toEqual([
        { target: "textbox", instant: false, time: NOW + BEAT_LEAD_MS },
      ]);
      expect(coordinator.startedExecution).toBe(true);
    });

    it("presents once when a completion is noticed by both a re-check and a tick", () => {
      const { coordinator, calls, pending } = twoSounds();
      pending.clear();
      coordinator.recheckReadiness();
      coordinator.onUpdate(tick(16));
      coordinator.recheckReadiness();
      expect(calls.audioTriggerTimes).toHaveLength(1);
      expect(calls.textWrites).toHaveLength(1);

      const other = twoSounds();
      other.pending.clear();
      other.coordinator.onUpdate(tick(16));
      other.coordinator.recheckReadiness();
      expect(other.calls.audioTriggerTimes).toHaveLength(1);
      expect(other.calls.textWrites).toHaveLength(1);
    });

    it("counts the beat's time from the moment it became ready, not from the tick before", () => {
      let now = NOW;
      const { coordinator, pending } = twoSounds({ now: () => now }, false);
      coordinator.onUpdate(tick(16));
      now += 5;
      pending.clear();
      coordinator.recheckReadiness();
      now += BEAT_LEAD_MS - 1;
      coordinator.onUpdate(tick(1000));
      expect(coordinator.finishedExecution).toBe(false);
      now += 1;
      coordinator.onUpdate(tick(1));
      expect(coordinator.finishedExecution).toBe(true);
    });

    it("does nothing for a beat that is shown at once", () => {
      const { game, calls } = createGame({ previewing: true });
      const coordinator = new ProbeCoordinator(game, textBeat());
      const writes = calls.textWrites.length;
      coordinator.recheckReadiness();
      expect(calls.textWrites).toHaveLength(writes);
      expect(calls.audioTriggerTimes).toEqual([]);
    });

    const onScaledClock = (speed: number, end: number) => {
      let now = NOW;
      let nextFrame: (() => void) | undefined;
      const { game, calls } = createGame({ now: () => now });
      const audio = (game.module as any).audio;
      let resident = false;
      audio.schedule = () => 1;
      audio.isReady = () => resident;
      const coordinator = new ProbeCoordinator(game, {
        audio: { voice: [] } as never,
        end,
      });
      const clock = new Clock(
        {
          get currentTime() {
            return now / 1000;
          },
        },
        (callback) => {
          nextFrame = callback as () => void;
          return 1;
        },
      );
      clock.speed = speed;
      (game as any).clock = clock;
      clock.add((time) => coordinator.onUpdate(time));
      clock.start();
      return {
        coordinator,
        calls,
        clock,
        advance(ms: number, frame = false) {
          now += ms;
          if (frame) nextFrame?.();
        },
        complete() {
          resident = true;
          coordinator.recheckReadiness();
        },
      };
    };

    it("counts the time since a between-tick readiness at the clock's speed, at half speed", () => {
      const h = onScaledClock(0.5, 0.005);
      h.advance(20);
      h.complete();
      h.advance(40, true);
      expect(h.clock.deltaMS).toBeCloseTo(30);
      expect(h.calls.audioTriggerTimes).toEqual([NOW + 20 + BEAT_LEAD_MS]);
      expect(h.coordinator.finishedExecution).toBe(false);
    });

    it("counts the time since a between-tick readiness at the clock's speed, at double speed", () => {
      const h = onScaledClock(2, 0.01);
      h.advance(20);
      h.complete();
      h.advance(20, true);
      expect(h.clock.deltaMS).toBeCloseTo(80);
      expect(h.coordinator.finishedExecution).toBe(true);
    });
  });

  describe("loading", () => {
    it("stays put until the load has finished, then advances on its own", () => {
      const { game, calls } = createGame();
      const assets = (game.module as any).assets;
      assets.isReady = () => false;
      const coordinator = new Coordinator(game, {
        load: [{ name: "world" }] as never,
        end: 0,
      });
      expect(coordinator.shouldContinue()).toBe(STAY);
      expect(calls.loadedWorlds).toEqual(["world"]);
      coordinator.onUpdate(tick(0));
      coordinator.onUpdate(tick(0));
      expect(coordinator.shouldContinue()).toBe(STAY);
      assets.isReady = () => true;
      coordinator.onUpdate(tick(100));
      expect(coordinator.shouldContinue()).toBe(STAY);
      coordinator.onUpdate(tick(BEAT_LEAD_MS - 1));
      expect(coordinator.shouldContinue()).toBe(STAY);
      coordinator.onUpdate(tick(1));
      expect(coordinator.shouldContinue()).toBe(AUTO_ADVANCED);
    });

    it("counts the duration from the page's display, output latency included", () => {
      const { game } = createGame({ outputLatency: 0.04 });
      const assets = (game.module as any).assets;
      assets.isReady = () => false;
      const coordinator = new Coordinator(game, {
        load: [{ name: "world" }] as never,
        end: 0,
      });
      assets.isReady = () => true;
      coordinator.onUpdate(tick(0));
      coordinator.onUpdate(tick(BEAT_LEAD_MS + 39));
      expect(coordinator.shouldContinue()).toBe(STAY);
      coordinator.onUpdate(tick(1));
      expect(coordinator.shouldContinue()).toBe(AUTO_ADVANCED);
    });
  });

  describe("cutscenes", () => {
    const cutsceneBeat = (extra: Partial<Instructions> = {}): Instructions => ({
      cutscene: [{ name: "intro" }],
      end: 0,
      ...extra,
    });

    it("starts the cutscene once the beat's assets are resident", () => {
      const { game, calls } = createGame();
      const assets = (game.module as any).assets;
      assets.prepareBeat = () => 1;
      assets.isReady = () => false;
      const coordinator = new Coordinator(game, cutsceneBeat());
      coordinator.onUpdate(tick(0));
      expect(calls.cutscenes).toEqual([]);
      assets.isReady = () => true;
      coordinator.onUpdate(tick(0));
      expect(calls.cutscenes).toEqual(["intro"]);
      coordinator.onUpdate(tick(BEAT_LEAD_MS));
      coordinator.onUpdate(tick(1000));
      expect(calls.cutscenes).toEqual(["intro"]);
    });

    it("advances on its own once the cutscene has ended, and not before", () => {
      const { game, calls } = createGame();
      const ui = (game.module as any).ui;
      const coordinator = new Coordinator(game, cutsceneBeat());
      expect(calls.cutscenes).toEqual(["intro"]);
      coordinator.onUpdate(tick(BEAT_LEAD_MS));
      coordinator.onUpdate(tick(60_000));
      expect(coordinator.shouldContinue()).toBe(STAY);
      expect(calls.autoAdvancedToContinue).toBe(0);
      ui.cutsceneEnded = true;
      coordinator.onUpdate(tick(0));
      expect(calls.autoAdvancedToContinue).toBe(1);
      expect(calls.clickedToContinue).toBe(0);
    });

    for (const [name, input] of ADVANCE_INPUTS) {
      it(`skips the cutscene on ${name} instead of advancing`, () => {
        const { game, calls } = createGame();
        const ui = (game.module as any).ui;
        const coordinator = new Coordinator(game, cutsceneBeat());
        coordinator.onUpdate(tick(BEAT_LEAD_MS));
        coordinator.onMessage(input());
        coordinator.onUpdate(tick(16));
        expect(calls.skippedCutscenes).toBe(1);
        expect(calls.clickedToContinue).toBe(0);
        expect(calls.autoAdvancedToContinue).toBe(0);
        ui.cutsceneEnded = true;
        coordinator.onUpdate(tick(16));
        expect(calls.autoAdvancedToContinue).toBe(1);
        expect(calls.clickedToContinue).toBe(0);
        expect(calls.skippedCutscenes).toBe(1);
      });
    }

    it("drops a click that lands before the cutscene starts", () => {
      const { game, calls } = createGame();
      const assets = (game.module as any).assets;
      assets.prepareBeat = () => 1;
      assets.isReady = () => false;
      const coordinator = new Coordinator(game, cutsceneBeat());
      coordinator.onMessage(pointerdown());
      coordinator.onUpdate(tick(0));
      expect(calls.skippedCutscenes).toBe(0);
      assets.isReady = () => true;
      coordinator.onUpdate(tick(0));
      coordinator.onUpdate(tick(BEAT_LEAD_MS));
      expect(calls.cutscenes).toEqual(["intro"]);
      expect(calls.skippedCutscenes).toBe(0);
      expect(coordinator.shouldContinue()).toBe(STAY);
    });

    it("does not take a click from before the start for a skip when the gate opens on the next tick", () => {
      const { game, calls } = createGame();
      const assets = (game.module as any).assets;
      assets.prepareBeat = () => 1;
      assets.isReady = () => false;
      const coordinator = new Coordinator(game, cutsceneBeat());
      coordinator.onMessage(pointerdown());
      assets.isReady = () => true;
      coordinator.onUpdate(tick(16));
      expect(calls.cutscenes).toEqual(["intro"]);
      expect(calls.skippedCutscenes).toBe(0);
      coordinator.onMessage(pointerdown());
      coordinator.onUpdate(tick(16));
      expect(calls.skippedCutscenes).toBe(1);
    });

    it("does not wait for a cutscene while a route is simulated", () => {
      const { game, calls } = createGame();
      (game.context.system as any).simulating = true;
      const coordinator = new Coordinator(game, cutsceneBeat());
      expect(calls.cutscenes).toEqual(["intro"]);
      expect(coordinator.shouldContinue()).toBe(AUTO_ADVANCED);
    });

    it("asks a preview for the first frame without waiting for it", () => {
      const { game, calls } = createGame({ previewing: true });
      const coordinator = new Coordinator(game, cutsceneBeat());
      expect(calls.cutscenes).toEqual(["intro"]);
      expect(coordinator.shouldContinue()).toBe(AUTO_ADVANCED);
    });

    it("waits for a choice after the cutscene, as a load beat does", () => {
      const { game, calls } = createGame();
      const ui = (game.module as any).ui;
      const coordinator = new Coordinator(
        game,
        cutsceneBeat({ choices: ["choice 0"] }),
      );
      coordinator.onUpdate(tick(BEAT_LEAD_MS));
      coordinator.onMessage(pointerdown());
      coordinator.onUpdate(tick(0));
      expect(calls.skippedCutscenes).toBe(1);
      ui.cutsceneEnded = true;
      coordinator.onUpdate(tick(0));
      coordinator.onMessage(pointerdown());
      coordinator.onUpdate(tick(0));
      expect(calls.skippedCutscenes).toBe(1);
      expect(calls.autoAdvancedToContinue).toBe(0);
      expect(calls.clickedToContinue).toBe(0);
    });
  });
});
