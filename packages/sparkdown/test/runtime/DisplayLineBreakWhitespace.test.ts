import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

function render(context: RecordingContext, body: string, declarations = ""): string {
  const lines = body.trimEnd().split("\n").map((line) => `  ${line}`);
  const ctx = makeRuntimeStoryFromSource(
    `${declarations}scene start\n${lines.join("\n")}\nend\n`, context,
  );
  expect(ctx.errorMessages).toEqual([]);
  ctx.story.collapseWhitespace = false;
  return runToEnd(ctx.story);
}

describe("display line-break whitespace", () => {
  test("a continuation line in a dialogue body keeps no leading space", (context) => {
    expect(render(context, "ALICE:\n  first line\n  second line\n")).toBe(
      "first line\nsecond line\n",
    );
  });

  test("every continuation line in an action body keeps no leading space", (context) => {
    expect(render(context, "$:\n  one\n  two\n  three\n")).toBe("one\ntwo\nthree\n");
  });

  test("trailing `..` glue joins the two lines with a single space", (context) => {
    expect(render(context, "ALICE:\n  first ..\n  .. second\n")).toBe("first second\n");
  });

  test("touching `..` glue joins the two lines with no space", (context) => {
    expect(render(context, "ALICE:\n  first..\n  ..second\n")).toBe("firstsecond\n");
  });

  test("a break and an interpolation each keep their own spacing", (context) => {
    expect(
      render(context, "ALICE:\n  The limit is {n} tonight.\n  Sleep well.\n", "store n = 5\n"),
    ).toBe("The limit is 5 tonight.\nSleep well.\n");
  });

  test("an escaped space break keeps no leading space", (context) => {
    expect(render(context, "ALICE: hello\\ world\n")).toBe("hello\nworld\n");
  });

  test("an escaped tab break keeps no leading space", (context) => {
    expect(render(context, "ALICE: hello\\\tworld\n")).toBe("hello\nworld\n");
  });

  test("an escaped line-ending break keeps no leading space", (context) => {
    expect(render(context, "ALICE:\n  hello\\\n  world\n")).toBe("hello\nworld\n");
  });

  test("an escaped break before an interpolation in a block body", (context) => {
    expect(render(context, "ALICE:\n  hello\\ {n} world\n", "store n = 5\n")).toBe(
      "hello\n5 world\n",
    );
  });

  test("an escaped break after an interpolation in a block body", (context) => {
    expect(render(context, "ALICE:\n  hello {n}\\ world\n", "store n = 5\n")).toBe(
      "hello 5\nworld\n",
    );
  });

  test("a single-line body renders exactly as written", (context) => {
    expect(render(context, "ALICE: first line\n")).toBe("first line\n");
  });

  test("interior spacing the author wrote is preserved verbatim", (context) => {
    expect(render(context, "ALICE: two  spaces here\n")).toBe("two  spaces here\n");
  });

  test("a multi-line body still breaks where the author broke it", (context) => {
    const lines = render(context, "$:\n  alpha\n  beta\n  gamma\n").split("\n");
    expect(lines.map((l) => l.trim()).filter((l) => l.length > 0)).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
  });
});
