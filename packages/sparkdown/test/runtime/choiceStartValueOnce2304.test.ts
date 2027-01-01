import { describe, expect, test } from "vitest";
import type { StoryPart } from "../../src/display/storyParts";
import { makeRuntimeStoryFromSource, shownParts, type RecordingContext } from "./runtimeRecordingHarness";

const PRELUDE = `store n = 0
function bump()
  n += 1
  return n
end
`;

const storyOf = (body: string, context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(`${PRELUDE}\nscene start\n${body}\nend\n`, context);
  expect(errorMessages).toEqual([]);
  return story;
};

const offering = (option: string, context: RecordingContext) => {
  const story = storyOf(`  choose\n    ${option}\n      Body {n}.\n  end`, context);
  story.Continue();
  return story;
};

const menuOf = (story: { currentChoices: readonly { text: string }[] }) => story.currentChoices.map((c) => c.text);

describe("a choice's start text is worked out once, for the menu (I-2304)", () => {
  test("an alternator in braces keeps its arm in the chosen line", (context) => {
    const story = offering("+ Go {cycle | 'a' | 'b' end} now", context);
    expect(menuOf(story)).toEqual(["Go a now"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go a now\n");
  });

  test("a glued alternator keeps its arm in the chosen line", (context) => {
    const story = offering("+ Go .. cycle |a|b .. now", context);
    expect(menuOf(story)).toEqual(["Go a now"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go a now\n");
  });

  test("a function called in the start text runs once", (context) => {
    const story = offering("+ Go {bump()} [maybe] now", context);
    expect(menuOf(story)).toEqual(["Go 1 maybe"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go 1 now\n");
    expect(story.Continue()).toBe("Body 1.\n");
  });

  test("the chosen line takes the tag of the arm the menu showed", (context) => {
    const story = offering("+ Go .. cycle |a # first|b # second .. now", context);
    expect(menuOf(story)).toEqual(["Go a now"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go a now\n");
    expect(story.currentTags).toEqual(["first"]);
  });

  test("a value in an option's own tag is the one the menu's tag has", (context) => {
    const story = offering("+ Go {bump()} # {n}", context);
    expect(story.currentChoices[0]!.tags).toEqual(["1"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go 1\n");
    expect(story.currentTags).toEqual(["1"]);
  });

  test("styling around and inside a value stays in the chosen line", (context) => {
    const story = offering("+ Go *{bump()}* .. cycle |/a/|b .. {'*x*'}", context);
    const offered = story.currentChoices[0]!;
    expect(offered.text).toBe("Go 1 a *x*");
    const shown = shownParts(offered.parts as StoryPart[]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go 1 a *x*\n");
    expect(shownParts(story.currentParts)).toBe(`${shown}\n`);
  });

  test("the menu advances the alternator once each time it is offered", (context) => {
    const story = storyOf(
      `  for i = 1, 3 do
    choose
      + Go {cycle | 'a' | 'b' | 'c' end}
    end
  end`,
      context,
    );
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      while (story.canContinue) story.Continue();
      seen.push(...menuOf(story));
      story.ChooseChoiceIndex(0);
      seen.push(story.Continue().trim());
    }
    expect(seen).toEqual(["Go a", "Go a", "Go b", "Go b", "Go c", "Go c"]);
  });

  test("each option a loop raises keeps its own value", (context) => {
    const story = storyOf(
      `  choose
    for i = 1, 3 do
      if i ~= 2 then
        + Take {bump()} of {i}
      end
    end
    + Leave {bump()}
  end`,
      context,
    );
    story.Continue();
    expect(menuOf(story)).toEqual(["Take 1 of 1", "Take 2 of 3", "Leave 3"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Take 1 of 1\n");
  });

  test("a save of a beat that holds a raised choice keeps the choice's value", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `${PRELUDE}
scene start
  <- side
  Hello.
  done
end

scene side
  choose
    + Go .. cycle |a # first|b # second .. {bump()}
  end
end
`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(story.Continue()).toBe("Hello.\n");
    story.perform({ op: "toSave", gameVersion: "", as: "beat" });
    story.perform({ op: "reset" });
    story.perform({ op: "loadSave", save: "beat" });
    while (story.canContinue) story.Continue();
    expect(menuOf(story)).toEqual(["Go a 1"]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe("Go a 1\n");
    expect(story.currentTags).toEqual(["first"]);
  });
});
