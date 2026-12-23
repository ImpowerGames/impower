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
    ["-> a -> c > After", "-> a -> c", "In a.\nIn c.\n", "> After", "target"],
    ["-> a -> c // note", "-> a -> c", "In a.\nIn c.\n", null, "target"],
    ["-> a -> b -> > After", "-> a -> b ->", "In a.\nIn b.\n", "> After", "arrow"],
    ["-> a -> > After", "-> a ->", "In a.\n", "> After", "arrow"],
    ["A -> a -> c > y", "A -> a -> c", "A In a.\nIn c.\n", "> y", "target"],
    ["HERO: Go -> a -> c > y", "HERO: Go -> a -> c", "Go In a.\nIn c.\n", "> y", "target"],
    ["queue | -> c >end", "queue | -> c end", "In c.\n", ">", "target"],
    [
      "queue\n| -> a -> c > y\n| b\nend",
      "queue\n| -> a -> c\n| b\nend",
      "In a.\nIn c.\n",
      "> y",
      "target",
    ],
    ["x .. queue|-> c > y|b .. z", "x .. queue|-> c|b .. z", "x In c.\n", "> y", "target"],
    [
      "x .. queue|-> a -> c > y|b .. z",
      "x .. queue|-> a -> c|b .. z",
      "x In a.\nIn c.\n",
      "> y",
      "target",
    ],
    ["queue | -> c > y | b end", "queue | -> c | b end", "In c.\n", "> y", "target"],
    ["queue | -> c > blend x | b end", "queue | -> c | b end", "In c.\n", "> blend x", "target"],
    [
      "queue | -> a -> c > y | b end",
      "queue | -> a -> c | b end",
      "In a.\nIn c.\n",
      "> y",
      "target",
    ],
    ["queue | -> c -- note | b end", "queue | -> c | b end", "In c.\n", null, "target"],
    ["queue | -> c // note | b end", "queue | -> c | b end", "In c.\n", null, "target"],
    ["queue | -> c /* note */ | b end", "queue | -> c | b end", "In c.\n", null, "target"],
  ] as const)("%j plays like %j", ([line, control, shown, stray, after], context) => {
    const withText = story(context, line);
    const without = story(context, control);
    expect(withText.errorMessages).toEqual(
      stray === null
        ? []
        : [expect.stringContaining(`Unexpected \`${stray}\` after this divert's ${after}.`)],
    );
    expect(without.errorMessages).toEqual([]);
    expect(withText.warningMessages).toEqual(without.warningMessages);
    expect(withText.story.ContinueMaximally()).toBe(shown);
    expect(without.story.ContinueMaximally()).toBe(shown);
  });
});
