import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness } from "./harness/uiTestHarness";

const ASSETS: File[] = [
  { uri: "inmemory:///hero.png", type: "image", name: "hero", ext: "png", src: "/file:/proj/hero.png?v=1" },
];

const story = (line: string) => `define transition.asym {
  on_show = animation.blackpulse
  on_hide = animation.fadein
}

define transition.asymback {
  on_show = animation.fadein
  on_hide = animation.blackpulse
}

scene start
  [[show portrait hero]]
  Hi.
  ${line}
  Bye.
end
`;

async function heldUntil(line: string): Promise<number> {
  const h = createHarness(story(line), 0, { assets: ASSETS });
  await h.ready;
  h.jumpToFlow("start");
  h.nextBeat();
  const beat = h.nextBeat()!;
  return (beat.wordsAfter ?? 0) + beat.end;
}

describe("wait on a picture line with an asymmetric using transition", () => {
  it("holds a hide for the longer half the line does not play", async () => {
    expect(await heldUntil("[[hide portrait using asym wait]] Bye.")).toBeCloseTo(1.1, 5);
  });

  it("holds a hide for the line's over plus after", async () => {
    expect(await heldUntil("[[hide portrait using asym over 2s after 0.25s wait]] Bye.")).toBeCloseTo(2.35, 5);
  });

  it("holds a show for its own longer half", async () => {
    expect(await heldUntil("[[show portrait hero using asym wait]] Bye.")).toBeCloseTo(1.1, 5);
  });

  it("holds a show on an empty layer for its longer hide half", async () => {
    expect(await heldUntil("[[show backdrop hero using asymback wait]] Bye.")).toBeCloseTo(1.1, 5);
  });

  it("holds an assetless show for the longer half the line does not play", async () => {
    expect(await heldUntil("[[show portrait using asymback wait]] Bye.")).toBeCloseTo(1.1, 5);
  });

  it("holds an assetless show for the line's over plus after", async () => {
    expect(await heldUntil("[[show portrait using asymback over 2s after 0.25s wait]] Bye.")).toBeCloseTo(2.35, 5);
  });
});
