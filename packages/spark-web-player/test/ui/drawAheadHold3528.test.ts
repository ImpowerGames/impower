import { describe, expect, test } from "vitest";
import type { DrawAheadPicture } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { DrawAhead } from "../../src/app/managers/DrawAhead";
import type { MorphLayer } from "../../src/app/morph/MorphPlayback";

const DRAW_MS = 20;

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const picture = (name: string, distance: number): DrawAheadPicture =>
  ({
    target: "portrait",
    distance,
    zoom: 1,
    scale: 1,
    content: { background: `url("/${name}.svg")`, imageNames: name },
  }) as unknown as DrawAheadPicture;

function setup() {
  const mounted: string[] = [];
  const ahead = new DrawAhead({
    overlay: () => undefined,
    morphs: () => undefined,
    busy: () => false,
    seconds: () => 0,
    box: () => "100x100",
    kinds: () => "image",
    mount: (p) => {
      mounted.push(String((p.content as { imageNames?: string }).imageNames));
      let drawn = false;
      const done = settle(DRAW_MS).then(() => {
        drawn = true;
      });
      return [{ get drawn() { return drawn; }, whenDrawn: () => done } as unknown as MorphLayer];
    },
    unmount: () => {},
  });
  return { ahead, mounted };
}

describe("drawing ahead held for a cursor move (#3528)", () => {
  test("resumes the pictures it was drawing when the move shows the same beat", async () => {
    const { ahead, mounted } = setup();
    ahead.receive([picture("a", 1), picture("b", 2), picture("c", 3)]);
    await settle(DRAW_MS / 2);
    ahead.hold();
    const held = mounted.length;
    await settle(DRAW_MS * 3);
    expect(mounted.length).toBe(held);
    ahead.release();
    await settle(DRAW_MS * 6);
    expect(mounted).toContain("c");
  });

  test("draws nothing for the old line when the new beat halts drawing without a new list", async () => {
    const { ahead, mounted } = setup();
    ahead.receive([picture("a", 1), picture("b", 2), picture("c", 3)]);
    await settle(DRAW_MS / 2);
    ahead.hold();
    const held = mounted.length;
    ahead.halt();
    ahead.release();
    await settle(DRAW_MS * 6);
    expect(mounted.length).toBe(held);
  });

  test("draws the list received while held, after the release, and not the old one", async () => {
    const { ahead, mounted } = setup();
    ahead.receive([picture("a", 1), picture("b", 2)]);
    await settle(DRAW_MS / 2);
    ahead.hold();
    ahead.hold();
    const held = mounted.length;
    ahead.receive([picture("x", 1)]);
    ahead.release();
    await settle(DRAW_MS * 3);
    expect(mounted.length).toBe(held);
    ahead.release();
    await settle(DRAW_MS * 3);
    expect(mounted.slice(held)).toEqual(["x"]);
  });
});
