import { describe, expect, it } from "vitest";
import { createSceneAssetCapture } from "../../src/compiler/types/programTypes";
import { readDirective } from "../../src/compiler/syntax/directives";
import { scanCompiledDirective } from "../../src/compiler/syntax/scanAssetDirectives";
import { compileDirective } from "../../src/display/storyParts";

const directive = (kind: "image" | "audio", body: string) =>
  compileDirective(readDirective(kind, body));

const scan = (kind: "image" | "audio", body: string) => {
  const capture = createSceneAssetCapture();
  const beat = scanCompiledDirective(directive(kind, body), 0, capture);
  return { capture, beat };
};

describe("scanCompiledDirective", () => {
  it("reads image names after the verb and layer, splitting on +", () => {
    const { beat } = scan("image", "show portrait bunny:hat+hat with shake over 1s");
    expect(beat?.image).toEqual(["bunny:hat", "hat"]);
    expect(beat?.address).toBe(0);
  });

  it("treats every token as a name when there is no verb", () => {
    expect(scan("image", "bunny sad").beat?.image).toEqual(["bunny", "sad"]);
    expect(scan("audio", "chime").beat?.audio).toEqual(["chime"]);
  });

  it("stops at the first clause keyword and drops `none`", () => {
    const { beat } = scan("image", "show backdrop none room after 1s");
    expect(beat?.image).toEqual(["room"]);
  });

  it("ignores verbs that need nothing loaded", () => {
    const image = scan("image", "hide portrait bunny");
    expect(image.beat?.image).toBeUndefined();
    expect(image.beat?.writes).toEqual([{ target: "portrait", hide: true }]);
    expect(scan("audio", "stop music theme").beat).toBeUndefined();
  });

  it("records audio played or queued on a channel", () => {
    expect(scan("audio", "play music theme loop").beat?.audio).toEqual(["theme"]);
    expect(scan("audio", "queue sound a+b").beat?.audio).toEqual(["a", "b"]);
  });

  it("records the layouts a beat opens, by themselves or inside another", () => {
    expect(scan("image", "open hud with shake").beat?.layouts).toEqual(["hud"]);
    expect(scan("image", "open menu to settings").beat?.layouts).toEqual(["settings"]);
    expect(scan("image", "close hud").beat).toBeUndefined();
  });

  it("records the video a `[[play]]` cutscene names, with no layer token", () => {
    const { beat } = scan("image", "play intro loop using fade");
    expect(beat?.image).toEqual(["intro"]);
    expect(beat?.audio).toBeUndefined();
  });

  it("keeps `((play))` an audio verb that names no image", () => {
    expect(scan("audio", "play song").beat).toBeUndefined();
    expect(scan("audio", "play music theme").beat?.audio).toEqual(["theme"]);
    expect(scan("image", "play intro").beat?.image).toEqual(["intro"]);
  });

  it("records every flow a `load` names", () => {
    const { beat } = scan("image", "load Chapter2 Chapter3 using fade");
    expect(beat?.loads).toEqual(["Chapter2", "Chapter3"]);
  });

  it("accumulates beats on the capture in call order", () => {
    const capture = createSceneAssetCapture();
    scanCompiledDirective(directive("image", "show backdrop a"), 0, capture);
    scanCompiledDirective(directive("audio", "stop music x"), 1, capture);
    scanCompiledDirective(directive("audio", "play music b"), 2, capture);
    expect(capture.beats.map((b) => b.address)).toEqual([0, 2]);
  });

  it("gives each caller of a remembered directive its own beat to change", () => {
    const texts = new Map();
    const work = { evaluated: 0, reused: 0 };
    const compiled = directive("image", "show portrait hero:happy");
    const first = scanCompiledDirective(compiled, 0, createSceneAssetCapture(), work, texts)!;
    const pristine = structuredClone(first);
    first.image?.push("changed");
    first.writes?.[0]?.image?.push("changed");
    if (first.writes?.[0]) first.writes[0].target = "changed";
    const second = scanCompiledDirective(compiled, 1, createSceneAssetCapture(), work, texts)!;
    expect(work).toEqual({ evaluated: 1, reused: 1 });
    expect({ ...second, address: 0 }).toEqual(pristine);
  });
});
