import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const play = (context: RecordingContext, line: string) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(
    [
      "scene start",
      `  ${line}`,
      "  done",
      "end",
      "scene t",
      "  In t.",
      "  ->->",
      "end",
      "scene c",
      "  In c.",
      "  done",
      "end",
      "",
    ].join("\n"), context,
  );
  expect(errorMessages).toEqual([]);
  let text = "";
  const tags: string[] = [];
  while (story.canContinue) {
    text += story.Continue();
    tags.push(...(story.currentTags ?? []));
  }
  return { text, tags };
};

describe("a tag after an alternator arm's divert", () => {
  test.for([
    ["inline", "x .. queue|-> c # tag|b .. z", "x In c.\n"],
    ["block", "queue\n    | queue | -> c # tag | b end\n  end", "In c.\n"],
    ["inline tunnel chain", "x .. queue|-> t -> c # tag|b .. z", "x In t.\nIn c.\n"],
    ["block tunnel chain", "queue\n    | queue | -> t -> c # tag | b end\n  end", "In t.\nIn c.\n"],
  ] as const)("%s form loads, plays the divert and keeps the tag", ([_form, line, expected], context) => {
    const untagged = play(context, line.replace(" # tag", ""));
    const tagged = play(context, line);
    expect(tagged.text).toBe(untagged.text);
    expect(tagged.text).toBe(expected);
    expect(tagged.tags).toContain("tag");
  });
});
