import { describe, expect, it } from "vitest";
import { createSceneAssetCapture } from "../../src/compiler/types/SceneAssets";
import { scanAssetDirectives } from "../../src/compiler/utils/scanAssetDirectives";

const scan = (text: string) => {
  const capture = createSceneAssetCapture();
  const beat = scanAssetDirectives(text, 0, capture);
  return { capture, beat };
};

describe("scanAssetDirectives", () => {
  it("finds the base image before a dynamic colon attribute", () => {
    const { capture } = scan("[[show portrait bunny:");
    expect(capture.dynamicBases).toEqual(["bunny"]);
  });
  it("reads image names after the verb and layer, splitting on +", () => {
    const { beat } = scan("[[show portrait bunny:hat+hat with shake over 1s]]");
    expect(beat?.image).toEqual(["bunny:hat", "hat"]);
    expect(beat?.address).toBe(0);
  });

  it("treats every token as a name when there is no verb", () => {
    const { beat } = scan("[[bunny sad]] ((chime))");
    expect(beat?.image).toEqual(["bunny", "sad"]);
    expect(beat?.audio).toEqual(["chime"]);
  });

  it("stops at the first clause keyword and drops `none`", () => {
    const { beat } = scan("[[show backdrop none room after 1s]]");
    expect(beat?.image).toEqual(["room"]);
  });

  it("ignores verbs that need nothing loaded", () => {
    const { beat } = scan("[[hide portrait bunny]] ((stop music theme))");
    expect(beat?.image).toBeUndefined();
    expect(beat?.audio).toBeUndefined();
    expect(beat?.writes).toEqual([{ target: "portrait", hide: true }]);
  });

  it("records audio played or queued on a channel", () => {
    const { beat } = scan("((play music theme loop)) ((queue sound a+b))");
    expect(beat?.audio).toEqual(["theme", "a", "b"]);
  });

  it("records the layouts a beat opens or navigates to", () => {
    const { beat } = scan(
      "[[open hud with shake]] [[navigate menu to settings]] [[close hud]]",
    );
    expect(beat?.layouts).toEqual(["hud", "settings"]);
  });

  it("records the video a `[[play]]` cutscene names, with no layer token", () => {
    const { beat } = scan("[[play intro loop using fade]]");
    expect(beat?.image).toEqual(["intro"]);
    expect(beat?.audio).toBeUndefined();
  });

  it("finds the base of a cutscene video cut off by an interpolation", () => {
    expect(scan("[[play intro:").capture.dynamicBases).toEqual(["intro"]);
  });

  it("keeps `((play))` an audio verb that names no image", () => {
    expect(scan("((play song))").beat).toBeUndefined();
    const { beat } = scan("((play music theme)) [[play intro]]");
    expect(beat?.audio).toEqual(["theme"]);
    expect(beat?.image).toEqual(["intro"]);
  });

  it("records every flow a `load` names", () => {
    const { beat } = scan("[[load Chapter2 Chapter3 using fade]]");
    expect(beat?.loads).toEqual(["Chapter2", "Chapter3"]);
  });

  it("finds directives inline after display text", () => {
    const { beat } = scan("Hello there. [[show portrait bunny]] ((play sound hi))");
    expect(beat?.image).toEqual(["bunny"]);
    expect(beat?.audio).toEqual(["hi"]);
  });

  it("marks a directive cut off by an interpolation as dynamic, keeping the base", () => {
    const { capture, beat } = scan("[[show portrait bunny:");
    expect(beat).toBeUndefined();
    expect(capture.dynamic).toBe(true);
    expect(capture.dynamicBases).toEqual(["bunny"]);
  });

  it("has no base when the whole name is dynamic", () => {
    const { capture } = scan("[[show portrait ");
    expect(capture.dynamic).toBe(true);
    expect(capture.dynamicBases).toEqual([]);
  });

  it("does not treat the tail of a split directive as an opener", () => {
    const { capture, beat } = scan("]] and more text ((");
    expect(beat).toBeUndefined();
    expect(capture.dynamic).toBe(true);
  });

  it("skips escaped and raw brackets", () => {
    const { capture, beat } = scan("\\[[not a directive]] `[[nor this]]`");
    expect(beat).toBeUndefined();
    expect(capture.dynamic).toBe(false);
  });

  it("accumulates beats on the capture in call order", () => {
    const capture = createSceneAssetCapture();
    scanAssetDirectives("[[show backdrop a]]", 0, capture);
    scanAssetDirectives("plain text", 1, capture);
    scanAssetDirectives("((play music b))", 2, capture);
    expect(capture.beats.map((b) => b.address)).toEqual([0, 2]);
  });

  it("gives each caller of a remembered text its own beat to change", () => {
    const texts = new Map();
    const work = { evaluated: 0, reused: 0 };
    const text = "[[show portrait hero:happy]] ((play music theme))";
    const first = scanAssetDirectives(text, 0, createSceneAssetCapture(), work, texts)!;
    const pristine = structuredClone(first);
    first.image?.push("changed");
    first.audio?.push("changed");
    first.writes?.[0]?.image?.push("changed");
    if (first.writes?.[0]) first.writes[0].target = "changed";
    const second = scanAssetDirectives(text, 1, createSceneAssetCapture(), work, texts)!;
    expect(work).toEqual({ evaluated: 1, reused: 1 });
    expect({ ...second, address: 0 }).toEqual(pristine);
  });
});
