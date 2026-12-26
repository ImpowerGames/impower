import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const story = (context: RecordingContext, line: string) =>
  makeRuntimeStoryFromSource(
    [
      "scene start",
      "  for i = 1, 4 do",
      `    ${line}`,
      "  end",
      "  After.",
      "  done",
      "end",
      "",
    ].join("\n"), context,
  );

describe("a glued alternator with an empty alternative", () => {
  test.for([
    ["They see .. queue | | a dog .. outside.", "They see .. queue | a cat | a dog .. outside.", ["a cat "]],
    ["They see .. queue | a dog | .. outside.", "They see .. queue | a dog | a cat .. outside.", ["a cat "]],
    ["They see .. queue | | .. outside.", "They see .. queue | a cat | a cow .. outside.", ["a cat ", "a cow "]],
    ["It is .. match(1) | 1 => | 2 => warm .. today.", "It is .. match(1) | 1 => cool | 2 => warm .. today.", ["cool "]],
    ["It is .. cycle | | warm .. today.", "It is .. cycle | cool | warm .. today.", ["cool "]],
    ["It is .. cycle | cool | .. today.", "It is .. cycle | cool | warm .. today.", ["warm "]],
    ["It is .. match(1) | 1 => cool | 2 => .. today.", "It is .. match(1) | 1 => cool | 2 => warm .. today.", []],
  ] as const)("%j plays like %j without its words", ([line, control, words], context) => {
    const empty = story(context, line);
    const written = story(context, control);
    expect(empty.errorMessages).toEqual([]);
    expect(written.errorMessages).toEqual([]);
    expect(empty.warningMessages).toEqual(written.warningMessages);
    const shown = written.story.ContinueMaximally();
    expect(shown).toMatch(/After\.\n$/);
    for (const word of words) expect(shown).toContain(word);
    const expected = words.reduce((text, word) => text.split(word).join(""), shown);
    expect(empty.story.ContinueMaximally()).toBe(expected);
  });
});
