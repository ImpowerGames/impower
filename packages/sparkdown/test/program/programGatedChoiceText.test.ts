import { describe, expect, it } from "vitest";
import { compileScript, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const script = (options: string) => `store key = true

scene start
  choose
${options}
  end
  After.
end
`;

const choiceTexts = (options: string, collapseWhitespace: boolean, context: RecordingContext) => {
  compileScript(script(options));
  const story = recordedScript(script(options), context);
  story.collapseWhitespace = collapseWhitespace;
  story.processEscapes = false;
  story.ContinueMaximally();
  return story.currentChoices.map((choice) => choice.text);
};

describe.each([true, false])("choice text with collapseWhitespace %s", (collapse) => {
  it("gives a gated option the same text as an ungated one", (context) => {
    expect(
      choiceTexts(
        "    if key then\n      * [Show the key.]\n        Shown.\n    end\n    * [Wait.]\n      Waited.",
        collapse,
        context,
      ),
    ).toEqual(["Show the key.", "Wait."]);
  });

  it("keeps the inner space of a gated option with start text", (context) => {
    expect(
      choiceTexts(
        "    if key then\n      * Show [the key.]\n        Shown.\n    end\n    * Show [the lock.]\n      Waited.",
        collapse,
        context,
      ),
    ).toEqual(["Show the key.", "Show the lock."]);
  });

  it("echoes a chosen gated option without a leading space", (context) => {
    compileScript(
      script("    if key then\n      * Show the key.\n        Shown.\n    end\n    * Wait.\n      Waited."),
    );
    const story = recordedScript(script("    if key then\n      * Show the key.\n        Shown.\n    end\n    * Wait.\n      Waited."), context);
    story.collapseWhitespace = collapse;
    story.processEscapes = false;
    const run = storyRun(story, [0]);
    expect(run.errors).toEqual([]);
    expect(run.beats.map((beat) => beat.text.trimEnd())).toEqual([
      "Show the key.",
      "Shown.",
      "After.",
    ]);
  });

  it("gives an unbracketed gated option the same text as an ungated one", (context) => {
    expect(
      choiceTexts(
        "    if key then\n      * Show the key.\n        Shown.\n    end\n    * Wait.\n      Waited.",
        collapse,
        context,
      ),
    ).toEqual(["Show the key.", "Wait."]);
  });
});
