import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const inFunction = (loop: string) => `function run()
  local t = {}
  local n = 0
${loop}
  return "done"
end
scene start
  After {run()}.
  Goodbye.
  fin
end
`;

const BODY = `    n = n + 1
    if n > 3 then
      return "looped"
    end`;

const whileLoop = (condition: string) => inFunction(`  while ${condition} do\n${BODY}\n  end`);
const repeatLoop = (condition: string) => inFunction(`  repeat\n${BODY}\n  until ${condition}`);

const METHOD_NAME = "Expected identifier when parsing method name, got 'do'";
const NO_EXPRESSION = "Expected identifier when parsing expression, got 'do'";
const NO_UNTIL_EXPRESSION = "Expected identifier when parsing expression, got 'return'";

const errors: [string, string, string][] = [
  ["a while header that ends in a method colon", whileLoop("t:"), METHOD_NAME],
  ["a while header with no condition", inFunction(`  while do\n${BODY}\n  end`), NO_EXPRESSION],
  ["a while header whose condition ends in an operator", whileLoop("t and"), NO_EXPRESSION],
  ["a while header that writes an equals sign for a comparison", whileLoop("t = 1"), "Expected 'do' when parsing while loop, got '='"],
  ["a while header with an error inside its condition", whileLoop("t and (1 +)"), "Expected identifier when parsing expression, got ')'"],
  ["a while header with an error inside another loop", inFunction("  for i = 1, 2 do\n    while t: do\n      break\n    end\n  end"), METHOD_NAME],
  ["an until condition that ends in an operator", repeatLoop("false or"), NO_UNTIL_EXPRESSION],
  ["an until condition that writes an equals sign for a comparison", repeatLoop("nil = 1"), "Expected identifier when parsing expression, got '='"],
  ["an until condition with a bracket left over after it", repeatLoop("nil)"), "Expected identifier when parsing expression, got ')'"],
  ["an until condition with an unclosed bracket", repeatLoop("(nil"), "Expected ')' (to close '(' at line 9), got 'return'"],
  ["a numeric for header with no limit", inFunction("  for i = 1, do\n    n = i\n  end"), NO_EXPRESSION],
  ["a generic for header that ends in a method colon", inFunction("  for k in t: do\n    n = 1\n  end"), METHOD_NAME],
];

describe("a syntax error in a loop's test leaves a program that plays the story (#1345)", () => {
  test.for(errors)("%s", ([, source, message], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toContain(message);
    expect(story.ContinueMaximally()).toBe("After done.\nGoodbye.\n");
  });

  test("a while header with an error in a scene", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `store t = {}
scene start
  Before.
  while t: do
    Inside.
  end
  After.
  fin
end
`,
      context,
    );
    expect(errorMessages).toContain(METHOD_NAME);
    expect(story.ContinueMaximally()).toBe("Before.\nAfter.\n");
  });

  test.for<[string, string]>([
    ["a while loop", whileLoop("n < 9")],
    ["a repeat loop", repeatLoop("n > 9")],
    ["a repeat loop followed by a statement on its line", repeatLoop("n > 9 t = 1")],
  ])("control: %s with a correct test runs", ([, source], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe("After looped.\nGoodbye.\n");
  });

  test("control: a repeat loop with a syntax error on the line after its test still runs", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(repeatLoop("n > 9\n  = 1"), context);
    expect(errorMessages).toContain("Expected identifier when parsing expression, got '='");
    expect(story.ContinueMaximally()).toBe("After looped.\nGoodbye.\n");
  });

  test("control: a while loop whose body holds the syntax error still runs", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      inFunction(`  while n < 9 do\n${BODY}\n    n = n +\n  end`),
      context,
    );
    expect(errorMessages).toContain("Expected identifier when parsing expression, got 'end'");
    expect(story.ContinueMaximally()).toBe("After looped.\nGoodbye.\n");
  });
});
