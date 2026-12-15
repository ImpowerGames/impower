import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

const source = "scene start\n  -> s(10)\nend\n\nscene s(a)\n  First {a}.\n  Second {a}.\nend\n";

const start = (context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.Continue()).toBe("First 10.\n");
  return ctx;
};

describe("a scene entered with its argument saves across its lines", () => {
  test("the session save writes, loads and runs on with the argument bound", () => {
    const ctx = internal.makeRuntimeStoryFromSource(source);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("First 10.\n");
    const saved = ctx.story.state.ToJson() as string;
    const other = internal.makeRuntimeStoryFromSource(source);
    other.story.state.LoadJson(saved);
    expect(other.story.Continue()).toBe("Second 10.\n");
  });

  test("the durable save writes, loads and runs on with the argument bound", (context) => {
    const ctx = start(context);
    const standing = ctx.story.perform({ op: "standing" });
    const saved = ctx.story.state.ToJson();
    const other = makeRuntimeStoryFromSource(source, context);
    const name = other.story.store("durable", saved);
    expect(other.story.perform({ op: "loadSave", save: name })).toMatchObject({
      ok: true,
      report: { exact: true, chosen: null },
    });
    expect(other.story.perform({ op: "standing" })).toMatchObject({
      status: standing.status,
      at: standing.at,
      restsAfter: standing.restsAfter,
      callDepth: standing.callDepth,
    });
    expect(other.story.Continue()).toBe("Second 10.\n");
  });
});
