import { describe, expect, test } from "vitest";
import type { BeatSpeech } from "../../src/game/core/types/Instructions";
import { BeatPlayback } from "../../src/game/modules/ui/channels/BeatPlayback";
import { NO_SWAPS } from "./harness/noSwaps";

function playbackOf() {
  const log: unknown[][] = [];
  const now = {
    system: {} as Record<string, unknown>,
    context: true,
    answer: undefined as Promise<unknown> | undefined,
  };
  const playback = new BeatPlayback(
    {
      onBeat: ((message: { params: unknown }, timed: boolean) => {
        log.push(["on beat", timed]);
        return message;
      }) as never,
    },
    { wordsTime: ((time: number) => time + 100) as never },
    {
      swaps: () => NO_SWAPS,
      context: () => (now.context ? ({ system: now.system } as never) : undefined),
      emit: ({ method, params }) => {
        log.push([method, params]);
        return Promise.resolve();
      },
      emitSettled: async ({ method }) => {
        log.push([method]);
        await now.answer;
        return undefined;
      },
    },
  );
  return { playback, now, taken: () => log.splice(0) };
}

const SPEECH: BeatSpeech = { character: "mia", spans: [[0, 1]], beeps: [{ time: 0 }] as never };

describe("a beat's playback", () => {
  test("tells the page when it begins, and not when it stops", () => {
    const { playback, taken } = playbackOf();
    expect(playback.playing).toBe(false);
    playback.setBeatPlaying(true);
    expect(playback.playing).toBe(true);
    expect(taken()).toEqual([["ui/motion-begin", {}]]);
    playback.setBeatPlaying(false);
    expect(playback.playing).toBe(false);
    expect(taken()).toEqual([]);
  });

  test("waits for the page to say that its motions have ended", async () => {
    const { playback, now, taken } = playbackOf();
    let answer = () => {};
    now.answer = new Promise<void>((resolve) => (answer = resolve));
    let ended = false;
    const waiting = playback.motionEnded().then((value) => {
      ended = true;
      return value;
    });
    await Promise.resolve();
    expect(taken()).toEqual([["ui/motion-ended"]]);
    expect(ended).toBe(false);
    answer();
    expect(await waiting).toBeUndefined();
  });

  test("a movie is a still only in a preview that is not playing", () => {
    const { playback, now } = playbackOf();
    expect(playback.showsMovieStill()).toBe(false);
    now.system["previewing"] = false;
    expect(playback.showsMovieStill()).toBe(false);
    now.system["previewing"] = { line: 0 };
    expect(playback.showsMovieStill()).toBe(true);
    playback.setBeatPlaying(true);
    expect(playback.showsMovieStill()).toBe(false);
    playback.setBeatPlaying(false);
    now.context = false;
    expect(playback.showsMovieStill()).toBe(false);
  });
});

describe("a beat's speech", () => {
  test("goes with the beat at the time its words start", () => {
    const { playback, taken } = playbackOf();
    playback.speak(SPEECH, false, 5);
    expect(taken()).toEqual([
      ["on beat", true],
      ["morph/speech", { character: "mia", spans: [[0, 1]], beeps: [{ time: 0 }], time: 105 }],
    ]);
    playback.speak({ character: "", spans: [[0, 2]] });
    expect(taken()).toEqual([
      ["on beat", false],
      ["morph/speech", { spans: [[0, 2]] }],
    ]);
  });

  test("ends once, when a beat with no speech follows or the words are shown at once", () => {
    const { playback, taken } = playbackOf();
    playback.speak(undefined);
    expect(taken()).toEqual([]);
    playback.speak(SPEECH);
    taken();
    playback.speak(SPEECH, true, 5);
    expect(taken()).toEqual([
      ["on beat", false],
      ["morph/speech", { character: "mia", spans: [], time: 105 }],
    ]);
    playback.speak(undefined);
    expect(taken()).toEqual([]);
  });

  test("a clip keeps speaking when its own line is shown at once, and not when another's is", () => {
    const { playback, taken } = playbackOf();
    const voiced: BeatSpeech = { character: "mia", spans: [[0, 1]], voiced: true };
    playback.speak(voiced);
    expect(taken()[1]).toEqual(["morph/speech", { character: "mia", spans: [[0, 1]], voiced: true }]);
    playback.speak(voiced, true);
    expect(taken()[1]).toEqual(["morph/speech", { character: "mia", spans: [], voiced: true, revealed: true }]);
    playback.speak({ ...voiced }, true);
    expect(taken()[1]).toEqual(["morph/speech", { character: "mia", spans: [] }]);
    playback.speak(voiced, true);
    expect(taken()).toEqual([]);
  });

  test("is not sent while the story is simulated", () => {
    const { playback, now, taken } = playbackOf();
    now.system["simulating"] = true;
    playback.speak(SPEECH);
    expect(taken()).toEqual([]);
    now.system["simulating"] = undefined;
    playback.speak(undefined);
    expect(taken()).toEqual([]);
  });
});
