import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile } from "./runtimeRecordingHarness";

describe("Multiflow (ported from inkjs)", () => {
  test("two scenes run on in turn, each from its own save", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromFile("multiflow", "multi-flow-basics", context);
    expect(errorMessages).toEqual(["no scene named start; the story starts in a scene named start"]);

    story.ChoosePathString("knot1");
    expect(story.Continue()).toBe("knot 1 line 1\n");
    const first = story.state.ToJson();

    story.ChoosePathString("knot2");
    expect(story.Continue()).toBe("knot 2 line 1\n");
    const second = story.state.ToJson();

    story.state.LoadJson(first);
    expect(story.ContinueMaximally()).toBe("knot 1 line 2\n");

    story.state.LoadJson(second);
    expect(story.ContinueMaximally()).toBe("knot 2 line 2\n");
  });
});
