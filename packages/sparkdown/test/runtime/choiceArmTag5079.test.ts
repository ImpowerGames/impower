import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const storyOf = (body: string, context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(`scene start\n${body}\nend\n`, context);
  expect(errorMessages).toEqual([]);
  return story;
};

const play = (option: string, context: RecordingContext) => {
  const story = storyOf(`  Before.\n  choose\n    ${option}\n      After.\n  end`, context);
  const before: string[] = [];
  while (story.canContinue) {
    story.Continue();
    before.push(...story.currentTags!);
  }
  const { text, tags } = story.currentChoices[0]!;
  story.ChooseChoiceIndex(0);
  const line = story.Continue();
  return { before, menu: { text, tags }, line, lineTags: story.currentTags };
};

describe("a tag in an arm of an option's alternator is the menu entry's (I-5079)", () => {
  test("the shown arm's tag is in the menu and on the chosen line, and on nothing before them", (context) => {
    expect(play("+ Go .. cycle |a # t1|b # t2 .. now", context)).toEqual({
      before: [],
      menu: { text: "Go a now", tags: ["t1"] },
      line: "Go a now\n",
      lineTags: ["t1"],
    });
  });

  test("the option's own tag and its arms' tags keep the order they are written in", (context) => {
    expect(play("+ Go .. cycle |a # t1|b .. or .. cycle |c # t2|d .. now # own", context)).toEqual({
      before: [],
      menu: { text: "Go a or c now", tags: ["t1", "t2", "own"] },
      line: "Go a or c now\n",
      lineTags: ["t1", "t2", "own"],
    });
  });

  test("an arm in the brackets gives its tag to the menu alone", (context) => {
    expect(play("+ Go[ to .. cycle |a # t1|b # t2 .. now] there", context)).toEqual({
      before: [],
      menu: { text: "Go to a now", tags: ["t1"] },
      line: "Go there\n",
      lineTags: [],
    });
  });

  test("an arm after the brackets gives its tag to the chosen line alone", (context) => {
    expect(play("+ Go [now] .. cycle |a # t1|b # t2 .. there", context)).toEqual({
      before: [],
      menu: { text: "Go now", tags: [] },
      line: "Go a there\n",
      lineTags: ["t1"],
    });
  });

  test("a plural's arm gives its tag", (context) => {
    expect(play("+ Go .. plural (2)|one=>a # t1|other=>b # t2 .. now", context)).toEqual({
      before: [],
      menu: { text: "Go b now", tags: ["t2"] },
      line: "Go b now\n",
      lineTags: ["t2"],
    });
  });

  test("each offer of the menu has the tag of the arm it shows", (context) => {
    const story = storyOf(
      `  for i = 1, 3 do
    choose
      + Go .. cycle |a # t1|b|c # t3
    end
  end`,
      context,
    );
    const seen: unknown[] = [];
    for (let i = 0; i < 3; i += 1) {
      while (story.canContinue) story.Continue();
      seen.push(story.currentChoices[0]!.tags);
      story.ChooseChoiceIndex(0);
    }
    expect(seen).toEqual([["t1"], [], ["t3"]]);
  });

  test("an arm's tag in a line of the story is that line's", (context) => {
    const story = storyOf("  Go .. cycle |a # t1|b # t2 .. now", context);
    expect(story.Continue()).toBe("Go a now\n");
    expect(story.currentTags).toEqual(["t1"]);
  });
});
