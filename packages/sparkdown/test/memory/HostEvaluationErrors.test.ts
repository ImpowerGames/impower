import { describe, expect, test } from "vitest";
import type { ValueRefRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, run, runText } from "./memoryRecordingHarness";

const NOT_A_STRING = "'__tostring' must return a string";

const STORY = lines(
  "function m_bad(t)",
  "  return {}",
  "end",
  "function m_nested(t)",
  "  return 'nested ' .. tostring(bad)",
  "end",
  "function m_raises(t)",
  "  error('no')",
  "end",
  "store bad = setmetatable({}, { __tostring = m_bad })",
  "store uncallable = setmetatable({}, { __tostring = 5 })",
  "store nested = setmetatable({}, { __tostring = m_nested })",
  "store raises = setmetatable({}, { __tostring = m_raises })",
  "",
  "scene start",
  "  First.",
  "  Got {bad}.",
  "  Done.",
  "end",
  "",
  "function get(which)",
  "  if which == 'bad' then return bad end",
  "  if which == 'uncallable' then return uncallable end",
  "  if which == 'nested' then return nested end",
  "  return raises",
  "end",
  "",
  "function other()",
  "  local a = 1",
  "  local b = 2",
  "  return a + b",
  "end",
  "",
  "function written()",
  "  return tostring(bad)",
  "end",
);

const refOf = (story: CorpusStory, which: string): ValueRefRecord => {
  const called = story.perform({ op: "callTracked", name: "get", args: [{ kind: "value", value: which }], as: which });
  if (!called.ok) {
    throw new Error(`get ${which} failed with ${called.failure.kind}`);
  }
  return called.values[0]!;
};

const raisedAt = (message: unknown, address: unknown) => ({
  ok: false,
  failure: { kind: "raised", diagnostics: [{ severity: "error", message, address }] },
});

describe("an error textTracked raises with no instruction running has no address", () => {
  test("a __tostring that returned no string, after the call that gave the table", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "bad");
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt(NOT_A_STRING, null));
  });

  test("a __tostring that returned no string, after a call of another function", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "bad");
    expect(story.perform({ op: "call", name: "other", args: [] })).toMatchObject({ ok: true, values: [3] });
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt(NOT_A_STRING, null));
  });

  test("a __tostring that returned no string, after a run", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "bad");
    expect(runText(story)).toBe("First.");
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt(NOT_A_STRING, null));
  });

  test("a __tostring that cannot be called", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "uncallable");
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt("attempt to call a number value", null));
  });
});

describe("an error raised while an instruction runs has that instruction's address", () => {
  test("a __tostring that raises", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "raises");
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt("no", expect.stringMatching(/^main\.sd:8:/)));
  });

  test("a __tostring that writes a table whose own returned no string", (context) => {
    const story = memoryStory(STORY, context);
    const value = refOf(story, "nested");
    expect(story.perform({ op: "textTracked", value })).toMatchObject(raisedAt(NOT_A_STRING, expect.stringMatching(/^main\.sd:5:/)));
  });

  test("a called function that writes the table", (context) => {
    const story = memoryStory(STORY, context);
    expect(story.perform({ op: "call", name: "written", args: [] })).toMatchObject(
      raisedAt(NOT_A_STRING, expect.stringMatching(/^main\.sd:35:/)),
    );
  });

  test("a line that writes the table", (context) => {
    const story = memoryStory(STORY, context);
    expect(runText(story)).toBe("First.");
    expect(run(story)).toMatchObject({
      stop: { kind: "ended", ending: "error" },
      diagnostics: [{ severity: "error", message: NOT_A_STRING, address: expect.stringMatching(/^main\.sd:17:/) }],
    });
  });
});
