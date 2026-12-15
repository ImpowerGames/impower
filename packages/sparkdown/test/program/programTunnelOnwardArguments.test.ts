import { describe, expect, it } from "vitest";
import { compileScript, errorsOf, recordedScript, storyBeats } from "./programHarness";

describe("an onward return with arguments to a variable target", () => {
  it("compiles and goes on to the flow the variable holds", (context) => {
    const source = [
      "store goal = -> after",
      "scene start",
      "  -> tunnel ->",
      "end",
      "scene tunnel",
      "  In the tunnel.",
      '  ->-> goal("onward")',
      "end",
      "scene after(how)",
      "  After by {how}.",
      "  done",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(source);
    expect(errorsOf(program)).toEqual([]);
    expect(storyBeats(recordedScript(source, context)).beats.map((b) => b.text)).toEqual([
      "In the tunnel.\n",
      "After by onward.\n",
    ]);
  });
});
