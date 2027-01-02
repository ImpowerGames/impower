import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const play = (body: string, context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(`scene start\n${body}\nend\n`, context);
  expect(errorMessages).toEqual([]);
  while (story.canContinue) story.Continue();
  const menu = story.currentChoices.map((choice) => choice.text);
  story.ChooseChoiceIndex(menu.length - 1);
  const chosen: string[] = [];
  while (story.canContinue) chosen.push(story.Continue());
  return { menu, chosen: chosen.join("") };
};

const IF_ARM = "local a = 1 if a == 1 then a = 7 end a";

const BLOCK_ARMS = [
  { block: "if", arm: IF_ARM, value: 7 },
  { block: "do", arm: "local a = 1 do a = 2 end a", value: 2 },
  { block: "while", arm: "local a = 1 while a < 3 do a = a + 1 end a", value: 3 },
  { block: "for", arm: "local a = 1 for i = 1, 2 do a = a + 1 end a", value: 3 },
  { block: "repeat", arm: "local a = 1 repeat a = a + 1 until a > 2 a", value: 3 },
];

describe("a block in an arm of an alternator in braces in an option's text (I-5081)", () => {
  test.for(BLOCK_ARMS)("$block in an option of a choose", ({ arm, value }, context) => {
    const { menu, chosen } = play(
      `  choose
    + Go {cycle | ${arm} | 0 end}.
      Body.
  end`,
      context,
    );
    expect(menu).toEqual([`Go ${value}.`]);
    expect(chosen).toBe(`Go ${value}.\nBody.\n`);
  });

  test.for(BLOCK_ARMS)("$block in an option inside a block of a choose", ({ arm, value }, context) => {
    const { menu, chosen } = play(
      `  choose
    if true then
      + Go {cycle | ${arm} | 0 end}.
        Body.
    end
  end`,
      context,
    );
    expect(menu).toEqual([`Go ${value}.`]);
    expect(chosen).toBe(`Go ${value}.\nBody.\n`);
  });

  test("an if in an arm of a match", (context) => {
    const { menu, chosen } = play(
      `  choose
    + Go {match 1 | 1 => ${IF_ARM} | _ => 0 end}.
      Body.
  end`,
      context,
    );
    expect(menu).toEqual(["Go 7."]);
    expect(chosen).toBe("Go 7.\nBody.\n");
  });

  test("an option that a loop raises works its arm out on each pass", (context) => {
    const { menu, chosen } = play(
      `  choose
    for i = 1, 2 do
      + Take {cycle | local a = i if a == 1 then a = 7 end a | local b = i do b = b * 10 end b end}.
        Took {i}.
    end
    + Leave {cycle | ${IF_ARM} | 0 end}.
      Left.
  then
    After.
  end`,
      context,
    );
    expect(menu).toEqual(["Take 7.", "Take 20.", "Leave 7."]);
    expect(chosen).toBe("Leave 7.\nLeft.\nAfter.\n");
  });

  test("an option inside a block has blocks in its menu text, its chosen text and its body", (context) => {
    const { menu, chosen } = play(
      `  choose
    do
      + Go [{cycle | ${IF_ARM} | 0 end}] {cycle | local b = 1 do b = 2 end b | 0 end}.
        Body {cycle | local c = 1 repeat c = c + 1 until c > 4 c | 0 end}.
    end
  end`,
      context,
    );
    expect(menu).toEqual(["Go 7"]);
    expect(chosen).toBe("Go 2.\nBody 5.\n");
  });

  test("a function value in an option inside a block holds a block", (context) => {
    const { menu, chosen } = play(
      `  choose
    if true then
      + Go {(function() local a = 1 if a == 1 then a = 7 end return a end)()}.
        Body.
    end
  end`,
      context,
    );
    expect(menu).toEqual(["Go 7."]);
    expect(chosen).toBe("Go 7.\nBody.\n");
  });

  test("a local of the arm ends with the arm", (context) => {
    const { menu, chosen } = play(
      `  local a = 4
  choose
    if true then
      + Go {cycle | ${IF_ARM} | 0 end} {a}.
        Body {a}.
    end
  end`,
      context,
    );
    expect(menu).toEqual(["Go 7 4."]);
    expect(chosen).toBe("Go 7 4.\nBody 4.\n");
  });
});
