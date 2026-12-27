import { describe, expect, test } from "vitest";
import { Cutscenes } from "../../src/game/modules/ui/channels/Cutscenes";
import { flushMicrotasks } from "./harness/uiTestHarness";

function cutscenesOf() {
  const did: unknown[] = [];
  const now = {
    system: {} as { previewing?: unknown; simulating?: string },
    movie: undefined as { stop_music?: boolean } | undefined,
    still: false,
  };
  let answer = () => {};
  let last = 0;
  const cutscenes = new Cutscenes(
    {
      getVideoSrcByName: (name) => (name === "intro" ? "intro.webm" : ""),
      getMovieMixer: () => ({ mixer: "film", mixerGain: 0.25 }),
    },
    { showsMovieStill: () => now.still },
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
      emit: ({ method, params }) => void did.push([method, params]),
      emitSettled: ({ method, params }) => {
        did.push([method, params]);
        return new Promise((resolve) => (answer = () => resolve(undefined)));
      },
    },
  );
  return { cutscenes, now, taken: () => did.splice(0), answer: () => answer() };
}

const BARE = { src: "intro.webm", loop: false, muted: false, mixer: "film", mixerGain: 0.25 };

describe("a cutscene", () => {
  test("in play stops the music, asks the page for the video, and is ready once the page answers", async () => {
    const { cutscenes, taken, answer } = cutscenesOf();
    const id = cutscenes.run({ name: "intro" });
    expect(taken()).toEqual([
      ["music stops", 0.5],
      ["ui/play-cutscene", BARE],
    ]);
    await flushMicrotasks(10);
    expect(taken()).toEqual([]);
    answer();
    await flushMicrotasks(10);
    expect(taken()).toEqual([["ready", id]]);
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
    expect(taken()).toEqual([["ui/play-cutscene", { ...BARE, with: "fade", preview: true }]]);
  });

  test("in a preview that plays the beat keeps the music and moves", () => {
    const { cutscenes, now, taken } = cutscenesOf();
    now.system.previewing = true;
    cutscenes.run({ name: "intro", using: "fade" });
    const sent = taken();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual(["ui/play-cutscene", expect.objectContaining({ enter: expect.anything(), exit: expect.anything() })]);
    expect(sent[0]).not.toEqual(["ui/play-cutscene", expect.objectContaining({ preview: true })]);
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
    expect(taken()).toEqual([["ui/play-cutscene", BARE]]);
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
