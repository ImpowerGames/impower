import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";

describe("a scene named after a builtin function", () => {
  test("is diverted to, and calls still reach the builtin", (context) => {
    const ctx = makeRuntimeStoryFromSource(`store t = { 5 }

scene start
  {next(t)}
  -> next
end

scene next
  Next.
  fin
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("1\nNext.\n");
  });

  test("a divert to a builtin's name with no such scene is an error on the name", () => {
    const source = `scene start\n  -> next\nend\n`;
    const errors = diagnoseDetailed(source).filter((d) => d.severity === 1);
    expect(errors.map((d) => [d.message, d.range])).toEqual([
      [
        "A function can't be diverted to: call `next` instead, as `& next()` on a line of its own or `{next()}` in a line.",
        { start: { line: 1, character: 5 }, end: { line: 1, character: 9 } },
      ],
    ]);
  });

  test("a function with that name is still an error", (context) => {
    const ctx = makeRuntimeStoryFromSource(`function next(a)
  return 1
end

scene start
  Hello.
end
`, context);
    expect(ctx.errorMessages).toEqual([
      "`next` cannot be used for the name of a function because it's a built in function",
    ]);
  });
});

describe("a parameter diverted to", () => {
  test("needs no divert-target annotation", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> go(-> there)
end

scene go(target)
  -> target
end

scene there
  Arrived.
  fin
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });
});

describe("repeated parameter names", () => {
  test("`_` may repeat", (context) => {
    const ctx = makeRuntimeStoryFromSource(`function f(_, _, b)
  return b
end

scene start
  {f(1, 2, 3)}
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("3\n");
  });

  test("any other repeated name holds the last argument", (context) => {
    const ctx = makeRuntimeStoryFromSource(`function f(a, a)
  return a
end

scene start
  {f(1, 2)}
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("2\n");
  });
});
