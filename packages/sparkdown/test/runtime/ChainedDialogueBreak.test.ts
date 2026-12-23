import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

describe("chained dialogue `>` break", () => {
  test("a mid-line break splits dialogue into two separate beats, each re-cued", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start
  RAFFLES:
    Different rope! >
    ...I think.
end
`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    const beats = continueBeats(ctx.story);
    expect(beats.length).toBe(2);
    expect(beats[0]).toEqual({
      text: "Different rope!\n",
      routing: "dialogue:RAFFLES",
    });
    expect(beats[1]).toEqual({
      text: "...I think.\n",
      routing: "dialogue:RAFFLES",
    });
  });

  test("a non-chained multi-line dialogue block stays a single beat", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start
  O:
    A meteor.
    Make a wish.
end
`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    const beats = continueBeats(ctx.story);
    expect(beats.length).toBe(1);
    expect(beats[0]).toEqual({
      text: "A meteor.\nMake a wish.\n",
      routing: "dialogue:O",
    });
  });

  test("three-way chain produces three beats", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start
  BUNNY:
    One. >
    Two. >
    Three.
end
`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    const beats = continueBeats(ctx.story);
    expect(beats).toEqual([
      { text: "One.\n", routing: "dialogue:BUNNY" },
      { text: "Two.\n", routing: "dialogue:BUNNY" },
      { text: "Three.\n", routing: "dialogue:BUNNY" },
    ]);
  });

  test("a trailing break (no content after) stays one beat", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  N: one line >\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    const beats = continueBeats(ctx.story);
    expect(beats.length).toBe(1);
    expect(beats[0]).toEqual({
      text: "one line\n",
      routing: "dialogue:N",
    });
  });
});
