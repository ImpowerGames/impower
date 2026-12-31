import { describe, expect, test } from "vitest";
import {
  collectDiagnostics,
  makeRuntimeStoryFromSource,
  runToEnd,
} from "./runtimeRecordingHarness";
import { isCoded } from "../reportText";

const SHOUT = `function shout()
  return "HEY"
end

`;

const FMT = `function fmt(a, b)
  return a .. "/" .. b
end

`;

describe("{{fn}} function-call shorthand", () => {
  test("display text: {{fn}} calls the function and outputs its return", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  The hero yells {{shout}}!\nend\n\n" + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("The hero yells HEY!\n");
  });

  test("display text: {{fn(args)}} passes arguments", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  You have {{fmt(3, 7)}} left.\nend\n\n" + FMT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("You have 3/7 left.\n");
  });

  test("whitespace inside the braces is tolerated ({{ fn }})", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  Yell {{ shout }} now.\nend\n\n" + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Yell HEY now.\n");
  });

  test("a bare {{fn}} line at statement position outputs the value", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  {{shout}}\nend\n\n" + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("HEY\n");
  });

  test("backtick Luau strings interpolate {{fn}}", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "store msg = `Cry: {{shout}}!`\n\nscene start\n  {msg}\nend\n\n" + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Cry: HEY!\n");
  });

  test('double-quoted Luau strings interpolate {{fn}}', (context) => {
    const ctx = makeRuntimeStoryFromSource(
      'store msg = "Cry: {{shout}}!"\n\nscene start\n  {msg}\nend\n\n' + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Cry: HEY!\n");
  });

  test("tag bodies interpolate {{fn}} into currentTags", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  Hello # tone {{shout}}\nend\n\n" + SHOUT, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    const text = ctx.story.Continue();
    expect(text).toBe("Hello\n");
    expect(ctx.story.currentTags).toEqual(["tone HEY"]);
  });

  test("`\\{` / `\\}` escape a literal brace in display text", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start\n  Literal \\{braces\\} here.\nend\n", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Literal {braces} here.\n");
  });

  test("a non-call body ({{1 + 2}}) is the 'expected a function name' error", () => {
    const { errorMessages } = collectDiagnostics(
      "scene start\n  Bad {{1 + 2}} here.\nend\n",
    );
    expect(
      errorMessages.some((m) => isCoded(m, "shorthand-without-function")),
    ).toBe(true);
  });

  test("a bare {{}} is the 'expected a function name' error", () => {
    const { errorMessages } = collectDiagnostics(
      "scene start\n  Bad {{}} here.\nend\n",
    );
    expect(
      errorMessages.some((m) => isCoded(m, "shorthand-without-function")),
    ).toBe(true);
  });
});
