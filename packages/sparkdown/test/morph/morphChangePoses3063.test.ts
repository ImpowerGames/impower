import { describe, expect, test } from "vitest";
import { MORPH_FIELD_DOCS, changeKeyframeEnd, isChangeMorph, morphChangePoses } from "../../src/compiler/morph/morphSchema";

describe("the change a change morph's keyframes name (#3063)", () => {
  test("`from` is the keyframe at offset 0 and `to` the one at offset 1, each read as group states (`readMorphBody` has already written each state without its group)", () => {
    expect(
      morphChangePoses({
        keyframes: [
          { offset: 0, rim: { state: "dialogue" } },
          { offset: 1, rim: { state: "action" }, header: { state: "on" } },
        ],
      }),
    ).toEqual({ from: { rim: "dialogue" }, to: { rim: "action", header: "on" } });
    expect(morphChangePoses({ keyframes: [{ offset: 1, header: { state: "on" } }] })).toEqual({ to: { header: "on" } });
    expect(morphChangePoses({})).toEqual({});
  });

  test("a written position names its end; without one only an offset of 0 or 1 does", () => {
    expect(changeKeyframeEnd({ offset: 0 }, "from", false)).toBe("from");
    expect(changeKeyframeEnd({ offset: 0 }, "0%", false)).toBeUndefined();
    expect(changeKeyframeEnd({ offset: 0 }, undefined, false)).toBeUndefined();
    expect(changeKeyframeEnd({ offset: 1 }, undefined, true)).toBe("to");
    expect(changeKeyframeEnd({ offset: 0.5 }, undefined, true)).toBeUndefined();
  });

  test("the hover help for `trigger` and `keyframes` says what a change morph's keyframes do", () => {
    expect(MORPH_FIELD_DOCS["trigger"]).toContain("A change morph's keyframes, when it has them, name the change it plays on");
    expect(MORPH_FIELD_DOCS["trigger"]).not.toContain("no keyframes of its own");
    expect(MORPH_FIELD_DOCS["keyframes"]).toContain("A change morph's keyframes instead name the change it plays on");
  });

  test("a change morph is one whose timing has `trigger = change`", () => {
    expect(isChangeMorph({ timing: { trigger: "change" } })).toBe(true);
    expect(isChangeMorph({ timing: { trigger: "appear" } })).toBe(false);
    expect(isChangeMorph(undefined)).toBe(false);
  });
});
