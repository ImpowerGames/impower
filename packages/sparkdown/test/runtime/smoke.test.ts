import { describe, expect, test } from "vitest";
import {
  makeRuntimeStoryFromFile,
  makeRuntimeStoryFromSource,
  runToEnd,
} from "./runtimeRecordingHarness";

describe("runtime test harness smoke", () => {
  test("compiles and runs a minimal dialogue line", (context) => {
    const ctx = makeRuntimeStoryFromFile("smoke", "hello", context);
    expect(ctx.errorMessages).toEqual([]);
    const output = runToEnd(ctx.story);
    expect(output).toContain("hello world");
  });

  test("unary `not` and short-circuit `and`/`or` dispatch at runtime", (context) => {
    const ctx = makeRuntimeStoryFromFile("smoke", "not-runtime", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story).trim()).toBe("yes");
  });

  test("scenes without explicit `-> DONE` auto-terminate cleanly", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  Hello world.\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Hello world.\n");
    expect(ctx.story.canContinue).toBe(false);
  });

  test("branches without explicit `-> DONE` auto-terminate cleanly", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  -> main.opener\nend\nscene main\n  branch opener\n    Greetings.\n  end\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Greetings.\n");
    expect(ctx.story.canContinue).toBe(false);
  });

  test("`->` is accepted as a divert-target type annotation", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> outer ->
end

scene outer
  This is outer
  -> cut_to(-> the_esc)
end

scene cut_to(escape: ->)
  ->-> escape
end

scene the_esc
  This is the_esc
  -> END
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toMatch(
      "This is outer\nThis is the_esc\n",
    );
  });

  test("table-typed store: read + property-access via dotted name", (context) => {
    const ctx = makeRuntimeStoryFromSource(`store t = { value = 10 }
scene start
  {t.value}
  & mutate(t)
  {t.value}
  -> DONE
end
function mutate(x)
  x.value = 99
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("10\n99\n");
  });

  test("a property write between two lines is applied once", (context) => {
    const ctx = makeRuntimeStoryFromSource(`store t = { value = 5 }
scene start
  {t.value}
  & t.value = t.value * t.value
  {t.value}
  -> DONE
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("5\n");
    expect(ctx.story.Continue()).toBe("25\n");
    expect(ctx.story.ContinueMaximally()).toBe("");
  });

  test("diverts inside alternator arms route through `lower()` dispatch", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start
  start
  {chain | -> next | second visit end}
  -> DONE
end

scene next
  arrived
  -> DONE
end
`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("start\narrived\n");
  });

  test("divert to a label inside a branch resolves (cross-stitch path lookup)", (context) => {
    const ctxGather = makeRuntimeStoryFromSource(`scene start
  -> main.sub.hello_label
end
scene main
  branch sub
    label hello_label
    Hello.
  end
end
`, context);
    expect(ctxGather.errorMessages).toEqual([]);

    const ctxChoice = makeRuntimeStoryFromSource(`scene start
  -> main.sub.target
end
scene main
  branch sub
    choose
      + label target
        hello
    end
    after
  end
end
`, context);
    expect(ctxChoice.errorMessages).toEqual([]);
  });
});
