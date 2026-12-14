import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, it } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, MAIN_URI } from "../ui/harness/uiTestHarness";

const asset = (type: string, name: string, ext: string): File => ({
  uri: `inmemory:///${name}.${ext}`,
  type,
  name,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});

const ASSETS: File[] = [
  asset("audio", "bell", "mp3"),
  asset("audio", "voyage", "mp3"),
  asset("image", "room", "png"),
  asset("image", "bunny", "png"),
  asset("image", "dusk", "svg"),
];

const HARBOUR = `scene start
  The harbour lights come on one by one along the quay, and the water holds every one of them.
  A ferry horn sounds somewhere beyond the breakwater, low and long, and the gulls lift from the rail.
  -> quay
end

scene quay
  Gulls settle again on the rail of the old pier, shuffling and calling as the evening cools.
  The tide turns, and the moored boats swing slowly round on their ropes to face the open sea.
  -> crossing
end

scene crossing
  A lamp is lit in the wheelhouse, and the deckhands coil the last of the ropes by the gangway.
  ((play sound bell))
  The quay bell rings once as the ferry pulls away into open water, its wake spreading pale.
  The wind picks up as the harbour falls behind, and the deck rocks under a long slow swell.
  ((play music voyage))
  Music drifts up from the saloon below, slow and steady, and carries far across the water.
  The lights of the town shrink to a thin bright line along the edge of the dark.
end
`;

const ROOM = `scene A
  [[show backdrop room]]
  Line one.
  Line two.
  Line three.
  [[show portrait bunny]]
  Line four.
  done
end
`;

const DUSK = `scene start
  Line zero.
  Line one.
  Line two.
  [[show backdrop dusk]]
  Line three.
end
`;

const configured = (distance: number, story: string) =>
  `define assets as config with\n  predict_distance = ${distance}\nend\n\n${story}`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
};

const prefetched = (messages: any[]) =>
  messages
    .filter((m) => m?.method === "assets/prefetch")
    .map((m) => [
      m.params.priority,
      m.params.items.map((item: any) =>
        item.kind === "audio" ? item.params.key : item.src.split("/").pop().split("?")[0],
      ),
    ]);

const predictedFrom = async (distance: number, flow: string) => {
  const h = createHarness(configured(distance, HARBOUR), 0, {
    assets: ASSETS,
    beforeConnect: playing,
  });
  await h.ready;
  h.reset();
  (h.game.module.assets as any).predictFrom(flow, null, true);
  return prefetched(h.messages);
};

const lineOf = (story: string, text: string) =>
  configured(1, story).split("\n").indexOf(`  ${text}`);

describe("predict_distance counts the beats that show text, not the beats that name an asset (#2827)", () => {
  it("fetches nothing from a scene two diverts and four beats away with a one-beat horizon", async () => {
    expect(await predictedFrom(1, "start")).toEqual([]);
  });

  it("spends the horizon on the beats of the scenes it spills into, whether or not they load anything", async () => {
    expect(await predictedFrom(3, "quay")).toEqual([]);
    expect(await predictedFrom(4, "quay")).toEqual([[3, ["audio.bell"]]]);
  });

  it("counts an asset line with the beat that shows it, and still fetches an asset inside the horizon", async () => {
    expect(await predictedFrom(1, "crossing")).toEqual([]);
    expect(await predictedFrom(2, "crossing")).toEqual([[2, ["audio.bell"]]]);
    expect(await predictedFrom(4, "crossing")).toEqual([
      [2, ["audio.bell", "audio.voyage"]],
    ]);
  });

  it("still reads predict_distance = 0 as the rest of the scene", async () => {
    expect(await predictedFrom(0, "start")).toEqual([]);
    expect(await predictedFrom(0, "crossing")).toEqual([
      [2, ["audio.bell", "audio.voyage"]],
    ]);
  });

  it("keeps the stopped preview's window to the beats around the cursor that show text", async () => {
    const line = lineOf(ROOM, "Line one.");
    const h = createHarness(configured(1, ROOM), line, { assets: ASSETS });
    await h.ready;
    h.reset();
    const address = h.game.locator.addressAt(MAIN_URI, line, { beat: "last" });
    const assets = h.game.module.assets as any;
    assets._previewWindow = null;
    assets.predictAround("A", address, false);
    expect(prefetched(h.messages)).toEqual([[2, ["room.png"]]]);
  });

  it("draws ahead only the pictures inside the horizon of beats that show text", async () => {
    const drawn = async (distance: number) => {
      const line = lineOf(DUSK, "Line zero.");
      const h = createHarness(configured(distance, DUSK), line, {
        assets: ASSETS,
        beforeConnect: playing,
      });
      await h.ready;
      (h.game as any)._executingAddress = h.game.locator.addressAt(MAIN_URI, line, {
        beat: "last",
      });
      h.reset();
      h.game.module.assets.onBeatSettled();
      return h.messages
        .filter((m) => m?.method === "assets/draw")
        .flatMap((m) => m.params.pictures.map((p: any) => p.distance));
    };
    expect(await drawn(1)).toEqual([]);
    expect(await drawn(3)).toEqual([3]);
  });
});
