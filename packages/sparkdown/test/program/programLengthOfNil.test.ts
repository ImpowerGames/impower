import { describe, expect, it } from "vitest";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { recordedScript, storyRun, type RecordingContext } from "./programHarness";

const run = (context: RecordingContext, text: string) => {
  const story = recordedScript(
    `scene start\n${text
      .split("\n")
      .map((line) => (line ? `  ${line}` : line))
      .join("\n")}end\n`,
    context,
  );
  return storyRun(story);
};

const LENGTH_OF_NIL: Record<string, string> = {
  "in a display interpolation": "Sum {#x}.\n",
  "in a local declaration": "& local n = #x\nAfter.\n",
  "of a nil local in an interpolation": "& local t = nil\nSum {#t}.\n",
  "in an if condition": "if # tag then\n  Yes.\nelse\n  No.\nend\n",
};

describe("the length operator on nil", () => {
  for (const [name, text] of Object.entries(LENGTH_OF_NIL)) {
    it(`raises Luau's runtime error ${name}`, (context) => {
      let result: ReturnType<typeof run> | undefined;
      expect(() => {
        result = run(context, text);
      }).not.toThrow();
      expect(result!.errors).toHaveLength(1);
      expect(result!.errors[0]).toContain(
        "attempt to get length of a nil value",
      );
    });
  }
});

it("is reported with the line prefix a binary operator on nil gets", (context) => {
  const length = run(context, "Before.\n& local n = #x\n").errors;
  const binary = run(context, "Before.\n& local n = x + 1\n").errors;
  expect(binary).toHaveLength(1);
  const prefix = binary[0]!.slice(0, binary[0]!.indexOf("attempt to"));
  expect(prefix).not.toBe("");
  expect(length).toEqual([`${prefix}attempt to get length of a nil value`]);
});

describe("the other unary operators on nil", () => {
  it("unary minus raises Luau's arithmetic error", (context) => {
    let result: ReturnType<typeof run> | undefined;
    expect(() => {
      result = run(context, "& local n = -x\nAfter.\n");
    }).not.toThrow();
    expect(result!.errors).toHaveLength(1);
    expect(result!.errors[0]).toContain(
      OVER_TYPESCRIPT_VM
        ? "attempt to perform arithmetic (unm) on a nil value"
        : "attempt to perform arithmetic (unm) on nil",
    );
  });

  it("not nil is true", (context) => {
    const result = run(context, "& local t = nil\n{not t}\n");
    expect(result.errors).toEqual([]);
    expect(result.beats.map((b) => JSON.stringify(b))).toEqual([
      expect.stringContaining("true"),
    ]);
  });
});
