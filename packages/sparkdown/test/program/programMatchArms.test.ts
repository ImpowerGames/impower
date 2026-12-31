import { describe, expect, it } from "vitest";
import { compileScript, errorsOf, recordedScript, storyBeats } from "./programHarness";
import { coded } from "../reportText";

const NO_ARM = coded("line-outside-arms", { alternator: "match" });

describe("a match", () => {
  it("reports each line before its first arm", () => {
    const { program } = compileScript(
      [
        "store k = 1",
        "scene start",
        "  match k",
        "    case 1",
        "      One.",
        "  end",
        "end",
        "",
      ].join("\n"),
    );
    expect(errorsOf(program)).toEqual([
      [3, NO_ARM],
      [4, NO_ARM],
    ]);
  });

  it("reports a match with no arm", () => {
    const { program } = compileScript("store k = 1\nscene start\n  match (k)\n  end\nend\n");
    expect(errorsOf(program)).toEqual([
      [2, coded("alternator-without-options", { alternator: "match" })],
    ]);
  });

  it("reports an inline match with no arm in a display line as the call it is", () => {
    const noArm: [number, string] = [2, coded("alternator-without-options", { alternator: "match" })];
    const { program } = compileScript("store k = 1\nscene start\n  Before {match (k) end} After.\nend\n");
    expect(errorsOf(program)).toEqual(errorsOf(compileScript("store k = 1\nscene start\n  Before {foo (k) end} After.\nend\n").program));
    expect(errorsOf(program)).not.toEqual([]);
    const glued = compileScript("store k = 1\nscene start\n  Before .. match (k) .. After.\nend\n").program;
    expect(errorsOf(glued)).toContainEqual(noArm);
  });

  it("still plays a match whose arms are `|` arms, a comment before them", (context) => {
    const source = 'store k = "b"\nscene start\n  match (k)\n  // the key\n  | a => Ay.\n  | b => Bee.\n  end\nend\n';
    const { program } = compileScript(source);
    expect(errorsOf(program)).toEqual([]);
    expect(storyBeats(recordedScript(source, context)).beats.map((b) => b.text)).toEqual([
      "Bee.\n",
    ]);
  });
});
