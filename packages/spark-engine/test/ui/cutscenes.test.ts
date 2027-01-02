import { describe, expect, test } from "vitest";
import { Cutscenes } from "../../src/game/modules/ui/channels/Cutscenes";
import { flushMicrotasks } from "./harness/uiTestHarness";

function cutscenesOf() {
  const did: unknown[] = [];
  const now = {
    system: {} as { previewing?: unknown; simulating?: string; transitions?: boolean },
    root: "cutscene-1" as string | undefined,
    composing: undefined as (() => void)[] | undefined,
    movie: undefined as { stop_music?: boolean } | undefined,
    still: false,
    arrivesByStyle: false,
  };
  const answers: (() => void)[] = [];
  let mounted = () => {};
  let last = 0;
  const cutscenes = new Cutscenes(
    {
      getVideoSrcByName: (name) => (name === "intro" ? "intro.webm" : ""),
      getMovieMixer: () => ({ mixer: "film", mixerGain: 0.25 }),
    },
    { showsMovieStill: () => now.still },
    {
      get root() {
        return now.root;
      },
      get arrivesByStyle() {
        return now.arrivesByStyle;
      },
      keep: () => void did.push("keep"),
      open: (instant) => {
        did.push(["open", instant]);
        return now.root === undefined ? new Promise<void>((resolve) => (mounted = resolve)) : undefined;
      },
      close: (instant) => void did.push(["close", instant]),
    },
    {
      context: () =>
        ({
          system: now.system,
          config: { movie: now.movie },
          animation: { fadein: { $name: "fadein" }, fadeout: { $name: "fadeout" } },
          transition: { fade: { $name: "fade", on_show: { $name: "fadein" }, on_hide: { $name: "fadeout" } } },
        }) as never,
      nextTriggerId: () => (last += 1),
      enableTrigger: (id) => void did.push(["ready", id]),
      stopMusic: (over) => void did.push(["music stops", over]),
      closeHeldScreen: () => {},
      afterSent: (work) => (now.composing ? void now.composing.push(work) : work()),
      emit: ({ method, params }) => void did.push([method, params]),
      emitSettled: ({ method, params }) => {
        did.push([method, params]);
        return new Promise((resolve) => void answers.push(() => resolve(undefined)));
      },
    },
  );
  return { cutscenes, now, taken: () => did.splice(0), answer: (index = answers.length - 1) => answers[index]?.(), mount: () => mounted() };
}

describe("the layout that stands when a cutscene is played again", () => {
  test.each([
    ["is kept for the play", { name: "intro" }, {}, ["keep"], true],
    ["is not kept for a beat without a cutscene", undefined, {}, [], false],
    ["is not kept for a video that is not defined", { name: "lost" }, {}, [], false],
    ["is not kept when its own style makes it arrive", { name: "intro" }, { arrivesByStyle: true }, [], true],
    ["is kept when `using` replaces that arrival", { name: "intro", using: "fade" }, { arrivesByStyle: true }, ["keep"], true],
    ["is kept when transitions are off", { name: "intro" }, { arrivesByStyle: true, system: { transitions: false } }, ["keep"], true],
  ])("%s, and says whether a video will play", (_what, cutscene, state, expected, plays) => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system = { transitions: true };
    Object.assign(now, state);
    expect(cutscenes.keepFor(cutscene)).toBe(plays);
    expect(taken()).toEqual(expected);
  });
});

const BARE = { element: "cutscene-1", src: "intro.webm", loop: false, muted: false, mixer: "film", mixerGain: 0.25 };

describe("a cutscene", () => {
  test("in play stops the music, asks the page for the video, and is ready once the page answers", async () => {
    const { cutscenes, taken, answer } = cutscenesOf();
    const id = cutscenes.run({ name: "intro" });
    expect(taken()).toEqual([
      ["music stops", 0.5],
      ["open", true],
      ["ui/play-cutscene", BARE],
    ]);
    await flushMicrotasks(10);
    expect(taken()).toEqual([]);
    answer();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["close", true], ["ready", id]]);
  });

  test("sends how it loops, whether it is muted, which play it belongs to and how it enters and leaves", () => {
    const { cutscenes, taken } = cutscenesOf();
    cutscenes.run({ name: "intro", loop: true, mute: true, using: "fade", playId: 0 });
    expect(taken().at(-1)).toEqual([
      "ui/play-cutscene",
      {
        ...BARE,
        loop: true,
        muted: true,
        playId: 0,
        with: "fade",
        enter: expect.objectContaining({ $name: "fadein" }),
        exit: expect.objectContaining({ $name: "fadeout" }),
      },
    ]);
  });

  test("names a transition that no animation carries, without a motion", () => {
    const { cutscenes, taken } = cutscenesOf();
    cutscenes.run({ name: "intro", using: "nowhere" });
    expect(taken().at(-1)).toEqual(["ui/play-cutscene", { ...BARE, with: "nowhere" }]);
  });

  test("in a still preview keeps the music, sends no motion and carries the preview flag", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system.previewing = "0.3";
    now.still = true;
    cutscenes.run({ name: "intro", using: "fade" });
    expect(taken()).toEqual([["open", true], ["ui/play-cutscene", { ...BARE, with: "fade", preview: true }]]);
  });

  test("in a still preview stays on the screen once the page has shown it", async () => {
    const { cutscenes, now, taken, answer } = cutscenesOf();
    now.system.previewing = "0.3";
    now.still = true;
    const id = cutscenes.run({ name: "intro" });
    taken();
    answer();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["ready", id]]);
  });

  test("with transitions on, lets its layout arrive and leave by its own style, unless `using` names how", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system.transitions = true;
    cutscenes.run({ name: "intro" });
    expect(taken()).toContainEqual(["open", false]);
    cutscenes.run({ name: "intro", using: "fade" });
    expect(taken()).toContainEqual(["open", true]);
  });

  test("asks for the video only once the page has its layout", async () => {
    const { cutscenes, now, taken, mount } = cutscenesOf();
    now.root = undefined;
    now.composing = [];
    cutscenes.run({ name: "intro" });
    now.root = "cutscene-1";
    mount();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["music stops", 0.5], ["open", true]]);
    now.composing.forEach((work) => work());
    expect(taken()).toEqual([["ui/play-cutscene", BARE]]);
  });

  test("skipped before its layout is there, never plays", async () => {
    const { cutscenes, now, taken, mount } = cutscenesOf();
    now.root = undefined;
    const id = cutscenes.run({ name: "intro" });
    taken();
    cutscenes.skip();
    expect(taken()).toEqual([["close", true], ["ready", id], ["ui/skip-cutscene", {}]]);
    now.root = "cutscene-1";
    mount();
    await flushMicrotasks(10);
    expect(taken()).toEqual([]);
  });

  test("lets the story go on when its layout never shows", async () => {
    const { cutscenes, now, taken, mount } = cutscenesOf();
    now.root = undefined;
    const id = cutscenes.run({ name: "intro" });
    taken();
    mount();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["close", true], ["ready", id]]);
  });

  test("replaced by another, leaves that one on the screen", async () => {
    const { cutscenes, taken, answer } = cutscenesOf();
    const first = cutscenes.run({ name: "intro" });
    answer();
    const second = cutscenes.run({ name: "intro", loop: true });
    await flushMicrotasks(10);
    expect(taken().filter((did) => ["close", "ready"].includes((did as string[])[0]!))).toEqual([["ready", first]]);
    answer();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["close", true], ["ready", second]]);
  });

  test("replaced before the page was asked for it, is never asked for", async () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.composing = [];
    const first = cutscenes.run({ name: "intro" });
    cutscenes.run({ name: "intro", loop: true });
    expect(taken().filter((did) => ["close", "ready"].includes((did as string[])[0]!))).toEqual([["ready", first]]);
    now.composing.forEach((work) => work());
    expect(taken()).toEqual([["ui/play-cutscene", { ...BARE, loop: true }]]);
  });

  test("played again over one that is still playing, leaves the layout to whichever lasts", async () => {
    const { cutscenes, taken, answer } = cutscenesOf();
    const first = cutscenes.run({ name: "intro", playId: 1 });
    const second = cutscenes.run({ name: "intro", playId: 2 });
    taken();
    answer(1);
    await flushMicrotasks(10);
    expect(taken()).toEqual([["ready", second]]);
    answer(0);
    await flushMicrotasks(10);
    expect(taken()).toEqual([["close", true], ["ready", first]]);
  });

  test("replaced by a still, leaves the still on the screen", async () => {
    const { cutscenes, now, taken, answer } = cutscenesOf();
    now.system.previewing = true;
    const played = cutscenes.run({ name: "intro" });
    now.still = true;
    const still = cutscenes.run({ name: "intro" });
    taken();
    answer(1);
    await flushMicrotasks(10);
    answer(0);
    await flushMicrotasks(10);
    expect(taken()).toEqual([["ready", still], ["ready", played]]);
  });

  test("in a preview that plays the beat keeps the music and moves", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system.previewing = true;
    cutscenes.run({ name: "intro", using: "fade" });
    const sent = taken();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(["ui/play-cutscene", expect.objectContaining({ enter: expect.anything(), exit: expect.anything() })]);
    expect(sent[1]).not.toEqual(["ui/play-cutscene", expect.objectContaining({ preview: true })]);
  });

  test("while a route is simulated only stops the music, and is ready at once", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system.simulating = "start";
    const id = cutscenes.run({ name: "intro" });
    expect(taken()).toEqual([["music stops", 0.5], ["ready", id]]);
    cutscenes.skip();
    expect(taken()).toEqual([]);
  });

  test("leaves the music alone when the movie config says so", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.movie = { stop_music: false };
    cutscenes.run({ name: "intro" });
    expect(taken()).toEqual([["open", true], ["ui/play-cutscene", BARE]]);
  });

  test("without its video touches nothing and is ready at once", () => {
    const { cutscenes, taken } = cutscenesOf();
    const id = cutscenes.run({ name: "missing" });
    expect(taken()).toEqual([["ready", id]]);
  });

  test("skipped, tells the page to end it", () => {
    const { cutscenes, taken } = cutscenesOf();
    cutscenes.skip();
    expect(taken()).toEqual([["ui/skip-cutscene", {}]]);
  });
});
