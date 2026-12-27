import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const play = (lines: string[], context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(`${lines.join("\n")}\n`, context);
  const text = ctx.story.ContinueMaximally();
  return { text, errors: ctx.errorMessages };
};

describe("a define's method whose `end` stands left of its name (I-4058)", () => {
  test("runs when the story calls it", (context) => {
    expect(
      play(
        [
          "define X {",
          "    f()",
          "      return 1",
          "  end",
          "    g(a)",
          "      return a + 1",
          "  end",
          "  y = 5",
          "}",
          "scene start",
          "  Got {X:f()}, {X:g(2)} and {X.y}.",
          "  done",
          "end",
        ],
        context,
      ),
    ).toEqual({ text: "Got 1, 3 and 5.\n", errors: [] });
  });
});

describe("a define key in brackets ends at the first `)` that `=` or `{` follows (I-4058)", () => {
  test("a value in brackets and a key after it on one line are one key", (context) => {
    expect(
      play(
        [
          "define hero {",
          "  t { (1 + 2) * 3, (k) = 5 }",
          "}",
          "scene start",
          '  Got {tostring(hero.t["k"])}, {tostring(hero.t[1])} and {hero.t["1 + 2) * 3, (k"]}.',
          "  done",
          "end",
        ],
        context,
      ),
    ).toEqual({ text: "Got nil, nil and 5.\n", errors: [] });
  });

  test("on two lines they are a value and a key", (context) => {
    expect(
      play(
        [
          "define hero {",
          "  t {",
          "    (1 + 2) * 3",
          "    (k) = 5",
          "  }",
          "}",
          "scene start",
          '  Got {hero.t["k"]} and {hero.t[1]}.',
          "  done",
          "end",
        ],
        context,
      ),
    ).toEqual({ text: "Got 5 and 9.\n", errors: [] });
  });
});
