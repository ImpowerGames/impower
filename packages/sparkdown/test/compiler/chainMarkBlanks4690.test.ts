import { describe, expect, test, type TestContext } from "vitest";
import { recordedScript, storyRun, type RecordingContext } from "../program/programHarness";

const played = (body: string, context: TestContext) =>
  storyRun(recordedScript(`scene start\n${body}\nend\n`, context as unknown as RecordingContext)).beats.map(
    (beat) => beat.text,
  );

const AFTER_THE_MARK = [" ", "\t", " \t ", " // note", " /* note */", " /* note */ // note ", " /* note */ "];

const SCRIPTS = [
  { name: "a line with no cue", body: "  A. \\~\n  B.", beats: ["A.\nB.\n"] },
  { name: "a line of dialogue", body: "  GUIDE: A. \\~\n  B.", beats: ["A.\nB.\n"] },
  { name: "a line of a block", body: "  GUIDE:\n    A. \\~\n    B.\n  Last.", beats: ["A.\nB.\n", "Last.\n"] },
  { name: "the last line of a block", body: "  GUIDE:\n    A. \\~\n  Last.", beats: ["A.\n", "Last.\n"] },
  { name: "a line of a block before an empty line", body: "  GUIDE:\n    A. \\~\n\n    B.", beats: ["A.\n\nB.\n"] },
  { name: "a line of a block that ends in bold text", body: "  GUIDE:\n    **A.** \\~\n    B.", beats: ["A.\nB.\n"] },
  { name: "a line of a block that ends in a value", body: "  GUIDE:\n    A {1} \\~\n    B.", beats: ["A 1\nB.\n"] },
  { name: "a line of a block with no blank before the mark", body: "  GUIDE:\n    A.\\~\n    B.", beats: ["A.\nB.\n"] },
  { name: "a line of a block that holds only the mark", body: "  GUIDE:\n    A.\n    \\~\n    B.", beats: ["A.\n\nB.\n"] },
  { name: "a line that ends in two marks", body: "  A. \\ \\~\n  B.", beats: ["A.\n\nB.\n"] },
  { name: "a line of a block that ends in two marks", body: "  GUIDE:\n    A. \\ \\~\n    B.", beats: ["A.\n\nB.\n"] },
];

describe("a chain mark plays the same whatever blanks or comments end its line (I-4690)", () => {
  test.for(SCRIPTS)("on $name", { timeout: 60_000 }, ({ body, beats }, context) => {
    expect(played(body.replace("~", ""), context)).toEqual(beats);
    for (const after of AFTER_THE_MARK) {
      expect(played(body.replace("~", after), context), JSON.stringify(after)).toEqual(beats);
    }
  });

  test("on the last line of a file with no line break after it", { timeout: 60_000 }, (context) => {
    for (const after of ["", ...AFTER_THE_MARK, " # tag"]) {
      const text = `scene start\n  GUIDE:\n    A. \\${after}`;
      const { beats } = storyRun(recordedScript(text, context as unknown as RecordingContext));
      expect(beats.map((beat) => beat.text), JSON.stringify(after)).toEqual(["A.\n"]);
    }
  });

  test("a chain mark before a tag that ends its line breaks the line once", (context) => {
    expect(played("  GUIDE:\n    A. \\ # tag\n    B.", context)).toEqual(["A.\nB.\n"]);
  });

  test("an escaped backslash is no chain mark, with or without a blank after it", (context) => {
    expect(played("  GUIDE:\n    A. \\\\ \n    B.", context)).toEqual(played("  GUIDE:\n    A. \\\\\n    B.", context));
  });

  test("a chain mark before text on its own line still breaks the line there", (context) => {
    expect(played("  GUIDE:\n    A. \\ B.\n    C.", context)).toEqual(["A.\nB.\nC.\n"]);
  });
});
