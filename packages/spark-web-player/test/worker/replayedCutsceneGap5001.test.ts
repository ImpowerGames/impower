import { SkipCutsceneMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/SkipCutsceneMessage";
import { afterEach, describe, expect, it, vi } from "vitest";
import UIManager from "../../src/app/managers/UIManager";
import { stubMedia } from "../ui/mediaStubs";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  harnesses.splice(0).forEach((h) => h.dispose());
  vi.restoreAllMocks();
});

const story = (play: string, look: string[] = []) =>
  [
    "define video.intro {",
    '  src = "https://example.com/intro.webm"',
    "}",
    "",
    ...look,
    "",
    "scene start",
    "  Before.",
    `  ${play}`,
    "  After.",
    "end",
    "",
  ].join("\n");

const OWN_ARRIVAL = [
  "override style.cutscene {",
  "  (@initial) { opacity = 0 }",
  '  (@show) { transition = "opacity 1s linear" }',
  "}",
];

function holdDrawing() {
  let holding: Promise<void> | undefined;
  const proto = UIManager.prototype as any;
  const draw = proto.drawBatch;
  vi.spyOn(proto, "drawBatch").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const later = draw.apply(this, args);
    const held = holding;
    return held
      ? {
          layers: [],
          pictures: new Map(),
          waits: new Set(),
          srcs: [],
          notes: new Set(),
          late: new Set(),
          overdue: new Set(),
          release: () => {},
          ...later,
          paints: [{ drawn: false, whenDrawn: () => held }],
        }
      : later;
  });
  return () => {
    let drawn = () => {};
    const held = new Promise<void>((resolve) => (drawn = resolve));
    holding = held;
    return () => {
      holding = holding === held ? undefined : holding;
      drawn();
    };
  };
}

async function previewed(play = "[[play intro]]", look: string[] = []) {
  const text = story(play, look);
  const at = text.split("\n").indexOf(`  ${play}`);
  const audio = createStandInAudio();
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: at },
    manualClock: true,
    audio,
  });
  harnesses.push(h);
  stubMedia(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  await h.compile();
  await h.controller.handleSetPlayAudio({ jsonrpc: "2.0", id: 1, method: "preview/setPlayAudio", params: { enabled: true } });
  await h.select(at);
  await settle(60);
  const hold = holdDrawing();
  const all = new Set<HTMLVideoElement>();
  const videos = () => Array.from(h.overlay.querySelectorAll<HTMLVideoElement>(".cutscene video"));
  const shown = () => (h.overlay.style.getPropertyValue("--cutscene-shown") === "visible" ? videos() : []);
  const heard = () => [...all].filter((video) => audio.movieSounding(video));
  const watch = async (tasks = 60) => {
    const seen: { shown: number; heard: number }[] = [];
    for (let task = 0; task < tasks; task += 1) {
      await settle(1);
      videos().forEach((video) => all.add(video));
      seen.push({ shown: shown().length, heard: heard().length });
    }
    return seen;
  };
  const press = async () => {
    let played: boolean | undefined;
    h.controller.playBeat().then((result: boolean) => (played = result));
    const seen = await watch();
    expect(played).toBe(true);
    return seen;
  };
  const playing = async () => {
    await press();
    expect(videos()).toHaveLength(1);
    expect(heard()).toEqual(videos());
    return videos()[0]!;
  };
  const change = async (to: string) => {
    await h.edit([{ range: { start: { line: at, character: 2 }, end: { line: at, character: 2 + play.length } }, text: to }]);
    const load = h.controller.loadProgram.bind(h.controller);
    let compiled: Promise<unknown> = Promise.resolve();
    await new Promise<void>((loading) => {
      h.controller.loadProgram = (program: unknown) => {
        const loaded = load(program);
        loading();
        return loaded;
      };
      compiled = h.compile();
    });
    h.controller.loadProgram = load;
    return { compiled };
  };
  const arrivals = () => {
    const win = h.overlay.ownerDocument.defaultView as any;
    const ends: (() => void)[] = [];
    const Plain = win.Animation;
    const Held = class extends Plain {
      finished = new Promise((resolve) => ends.push(() => resolve(this)));
    };
    vi.stubGlobal("Animation", Held);
    win.Animation = Held;
    return () => ends.splice(0).forEach((end) => end());
  };
  return { h, at, hold, arrivals, videos, shown, heard, watch, press, playing, change };
}

describe("a cutscene whose beat is played again while the page still draws it (I-5001)", () => {
  it.each([
    ["plain", "[[play intro]]", []],
    ["`using fade`", "[[play intro using fade]]", []],
    ["with the author's own arrival", "[[play intro]]", OWN_ARRIVAL],
  ])("%s, leaves the one before on the screen, silent, until the next takes its place", async (_what, play, look) => {
    const { h, hold, videos, shown, heard, watch, press } = await previewed(play, look);
    await press();
    await h.tick(100, 20);
    let last = videos()[0]!;
    expect(heard()).toEqual([last]);
    for (let again = 0; again < 2; again += 1) {
      const land = hold();
      const waiting = await press();
      expect(waiting.map((each) => each.shown)).not.toContain(0);
      expect(shown()).toEqual([last]);
      expect(last.paused).toBe(true);
      expect(heard()).toEqual([]);
      land();
      const placed = await watch();
      await h.tick(100, 20);
      expect(Math.max(...placed.map((each) => each.heard))).toBeLessThanOrEqual(1);
      expect(videos()).toHaveLength(1);
      expect(videos()[0]).not.toBe(last);
      expect(last.isConnected).toBe(false);
      expect(last.hasAttribute("src")).toBe(false);
      last = videos()[0]!;
      expect(last.paused).toBe(false);
      expect(heard()).toEqual([last]);
    }
  });

  it("does not start the one before when its arrival ends in the meantime", async () => {
    const { hold, arrivals, videos, heard, watch, press } = await previewed("[[play intro using fade]]");
    const arrive = arrivals();
    await press();
    const first = videos()[0]!;
    expect(first.paused).toBe(true);
    const land = hold();
    await press();
    arrive();
    await watch();
    expect(videos()).toEqual([first]);
    expect(first.paused).toBe(true);
    expect(heard()).toEqual([]);
    land();
    await watch();
    expect(videos()).toHaveLength(1);
    expect(videos()[0]).not.toBe(first);
  });

  it.each([
    ["no longer plays a cutscene", "Changed."],
    ["plays a video that is not defined", "[[play lost]]"],
  ])("leaves nothing of the one before when a press comes right after an edit, and the beat %s", async (_what, to) => {
    const { hold, videos, shown, heard, watch, press, playing, change } = await previewed();
    const first = await playing();
    const { compiled } = await change(to);
    expect(videos()).toEqual([first]);
    const land = hold();
    await press();
    expect(shown()).toEqual([]);
    expect(heard()).toEqual([]);
    expect(first.paused).toBe(true);
    land();
    await compiled;
    await watch();
    expect(videos()).toEqual([]);
    expect(first.hasAttribute("src")).toBe(false);
  });

  it("leaves nothing of either when another line is shown before the next is placed", async () => {
    const { h, at, hold, videos, shown, heard, watch, press, playing } = await previewed();
    const first = await playing();
    const land = hold();
    await press();
    await h.select(at + 1);
    await watch();
    expect(first.isConnected).toBe(false);
    expect(shown()).toEqual([]);
    land();
    await watch();
    expect(videos()).toEqual([]);
    expect(heard()).toEqual([]);
  });

  it("keeps the one before through a third press, and ends with the last one alone", async () => {
    const { hold, videos, shown, heard, watch, press, playing } = await previewed();
    const first = await playing();
    const landSecond = hold();
    await press();
    const landThird = hold();
    await press();
    expect(shown()).toEqual([first]);
    expect(heard()).toEqual([]);
    landSecond();
    const between = await watch();
    expect(between.map((each) => each.shown)).not.toContain(0);
    landThird();
    const placed = await watch();
    expect(placed.map((each) => each.shown)).not.toContain(0);
    expect(Math.max(...[...between, ...placed].map((each) => each.heard))).toBeLessThanOrEqual(1);
    expect(videos()).toHaveLength(1);
    expect(videos()[0]).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(heard()).toEqual(videos());
  });

  it("takes the one before down when the next is skipped before it is placed", async () => {
    const { h, hold, videos, shown, heard, watch, press, playing } = await previewed();
    const first = await playing();
    const land = hold();
    await press();
    h.controller._previewOutputApp.ui.onReceiveNotification(SkipCutsceneMessage.type.notification({}));
    expect(first.isConnected).toBe(false);
    expect(shown()).toEqual([]);
    land();
    await watch();
    expect(videos()).toEqual([]);
    expect(heard()).toEqual([]);
  });
});
