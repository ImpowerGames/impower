import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const story = (context: RecordingContext, line: string) =>
  makeRuntimeStoryFromSource(
    [
      "scene start",
      `  ${line.replace(/\n/g, "\n  ")}`,
      "  done",
      "",
      "end",
      "scene a",
      "  In a.",
      "  ->->",
      "end",
      "scene b",
      "  In b.",
      "  ->->",
      "end",
      "scene c",
      "  In c.",
      "  done",
      "end",
      "",
    ].join("\n"), context,
  );

describe("text after a tunnel chain or an arm divert", () => {
  test.for([
    ["-> a -> c > After", "-> a -> c", "In a.\nIn c.\n"],
    ["-> a -> c // note", "-> a -> c", "In a.\nIn c.\n"],
    ["-> a -> b -> > After", "-> a -> b ->", "In a.\nIn b.\n"],
    ["-> a -> > After", "-> a ->", "In a.\n"],
    ["A -> a -> c > y", "A -> a -> c", "A In a.\nIn c.\n"],
    ["HERO: Go -> a -> c > y", "HERO: Go -> a -> c", "Go In a.\nIn c.\n"],
    ["queue | -> c >end", "queue | -> c end", "In c.\n"],
    [
      "queue\n| -> a -> c > y\n| b\nend",
      "queue\n| -> a -> c\n| b\nend",
      "In a.\nIn c.\n",
    ],
    ["x .. queue|-> c > y|b .. z", "x .. queue|-> c|b .. z", "x In c.\n"],
    [
      "x .. queue|-> a -> c > y|b .. z",
      "x .. queue|-> a -> c|b .. z",
      "x In a.\nIn c.\n",
    ],
    ["queue | -> c > y | b end", "queue | -> c | b end", "In c.\n"],
    ["queue | -> c > blend x | b end", "queue | -> c | b end", "In c.\n"],
    [
      "queue | -> a -> c > y | b end",
      "queue | -> a -> c | b end",
      "In a.\nIn c.\n",
    ],
  ] as const)("%j plays like %j", ([line, control, shown], context) => {
    const withText = story(context, line);
    const without = story(context, control);
    expect(withText.errorMessages).toEqual([]);
    expect(withText.errorMessages).toEqual(without.errorMessages);
    expect(withText.warningMessages).toEqual(without.warningMessages);
    expect(withText.story.ContinueMaximally()).toBe(shown);
    expect(without.story.ContinueMaximally()).toBe(shown);
  });
});
