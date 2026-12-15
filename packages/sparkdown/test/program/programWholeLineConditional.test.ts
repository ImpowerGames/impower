import { describe, expect, it } from "vitest";
import { compileScript, recordedScript, storyBeats, type RecordingContext } from "./programHarness";

const shown = (body: string, context: RecordingContext): string[] => {
  const lines = body.trimEnd().split("\n").map((line) => `  ${line}`);
  const source = ["scene start", ...lines, "end", ""].join("\n");
  const { program } = compileScript(source);
  expect(program.chunks).toBeDefined();
  const { beats, errors } = storyBeats(recordedScript(source, context));
  expect(errors).toEqual([]);
  return beats.map((beat) => beat.text);
};

describe("a whole-line inline conditional (#1103)", () => {
  it("shows nothing for a whole line with no matching branch, then an inline one", (context) => {
    expect(
      shown(`{if false then "hidden"}\nX {if false then "inline"}.\nDone.\n`, context),
    ).toEqual(["X .\n", "Done.\n"]);
  });

  it("shows nothing for a whole line with no matching branch on its own", (context) => {
    expect(shown(`{if false then "hidden"}\nDone.\n`, context)).toEqual(["Done.\n"]);
  });

  it("shows nothing for an inline conditional with no matching branch", (context) => {
    expect(shown(`X {if false then "inline"}.\nDone.\n`, context)).toEqual([
      "X .\n",
      "Done.\n",
    ]);
  });

  it("shows a whole line's matching branch on its own line", (context) => {
    expect(shown(`{if true then "shown"}\nDone.\n`, context)).toEqual([
      "shown\n",
      "Done.\n",
    ]);
  });
});
