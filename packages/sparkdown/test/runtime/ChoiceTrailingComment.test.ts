import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const choiceTexts = (context: RecordingContext, choiceLine: string) => {
  const source = `scene start
  -> main
end
scene main
  choose
    ${choiceLine}
      Hi.
      done
  end
end
`;
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  ctx.story.Continue();
  return ctx.story.currentChoices.map((c) => c.text);
};

describe("trailing `//` comment after a choice's text", () => {
  test("is dropped from the choice text", (context) => {
    expect(choiceTexts(context, "+ Go left // note")).toEqual(["Go left"]);
  });

  test("is dropped after suppressed text", (context) => {
    expect(choiceTexts(context, "+ Go [left] now // note")).toEqual(["Go left"]);
  });

  test("is dropped from the output after picking a suppressed-text choice", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  choose
    + Go [left] now // note
      Hi.
      done
  end
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).not.toContain("note");
  });

  test("is dropped before a divert-free end with no space after the marks", (context) => {
    expect(choiceTexts(context, "+ Go left //")).toEqual(["Go left"]);
  });

  test("leaves `//` with no surrounding space as text", (context) => {
    expect(choiceTexts(context, "+ Go this//that")).toEqual(["Go this//that"]);
  });

  test("leaves floor division inside an interpolation as code", (context) => {
    expect(choiceTexts(context, "+ Take {7 // 2} apples")).toEqual(["Take 3 apples"]);
  });

  test("leaves `//` inside an interpolated string as text", (context) => {
    expect(choiceTexts(context, '+ Say {"a // b"}')).toEqual(["Say a // b"]);
  });
});
