import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";
import { withTravels } from "./harness/pictureTravels";
import { partsOf } from "../harness/markedParts";

const ASSETS: File[] = [
  { uri: "inmemory:///bg.png", type: "image", name: "bg", ext: "png", src: "/file:/proj/bg.png?v=1" },
  { uri: "inmemory:///bunny.png", type: "image", name: "bunny", ext: "png", src: "/file:/proj/bunny.png?v=1" },
];

const SOFA_FRAMING = `define framing.sofa {
  x = "60%"
  y = "100%"
  zoom = 1.2
}
`;

const SOURCE = `${SOFA_FRAMING}
scene start
  [[show backdrop bg at right]]
  One.
  [[animate backdrop to sofa over 5s]]
  Two.
  [[animate backdrop to left]]
  Three.
  [[animate backdrop to center over 2s after 1s ease linear]]
  Four.
  [[animate backdrop to sofa with shake over 1s]]
  Five.
  [[animate portrait to sofa over 1s]]
  Six.
  [[show portrait bunny at left]]
  Seven.
  Eight.
  [[animate portrait to sofa over 1s]]
  Nine.
end
`;

const SOFA = { x: 0.6, y: 1, zoom: 1.2 };
const RIGHT = { x: 1, y: 0.5, zoom: 1 };
const LEFT = { x: 0, y: 0.5, zoom: 1 };

type Harness = ReturnType<typeof createHarness>;

const writes = (h: Harness, target: string) =>
  h.messages
    .filter((m: any) => m?.method === "ui/write-image" && m.params?.target === target)
    .map((m: any) => ({ ...m, params: withTravels(m.params) }));

const lastWrite = (h: Harness, target: string) => writes(h, target).at(-1)?.params;

const travelsSent = (h: Harness, target: string) =>
  h.messages.filter((m: any) => m?.method === "ui/write-image" && m.params?.target === target).at(-1)?.params.travels;

const framingsSent = (h: Harness, target: string) =>
  lastWrite(h, target)
    ?.instructions.filter((i: any) => i.content)
    .map((i: any) => i.framing ?? "default");

async function after(beats: number, instant = false, h: Harness = createHarness(SOURCE, 0, { assets: ASSETS })) {
  await h.ready;
  h.jumpToFlow("start");
  for (let i = 0; i < beats; i += 1) {
    const beat = h.nextBeat();
    expect(beat).toBeTruthy();
    await h.display(beat!, instant);
    await flushMicrotasks();
  }
  return h;
}

async function restored(h: Harness, target: string) {
  h.reset();
  await (h.game.module.ui as any).onRestore();
  await flushMicrotasks();
  return framingsSent(h, target);
}

describe("a layer's picture travels to a framing with animate … to (I-2481)", () => {
  it("to sends the player the framing with the line's over, and the default easing", async () => {
    const h = await after(2);
    const [instruction] = lastWrite(h, "backdrop")!.instructions;
    expect(instruction).not.toHaveProperty("content");
    expect(instruction.travel).toEqual({
      framing: SOFA,
      timing: expect.objectContaining({ delay: "0s", duration: "5s", easing: "ease" }),
    });
  });

  it("to sets the layer's framing, so a checkpoint restore shows the picture arrived", async () => {
    const h = await after(2);
    expect(await restored(h, "backdrop")).toEqual([SOFA]);
  });

  it("a save made during a travel loads with the picture arrived", async () => {
    const h = await after(2);
    const saved = h.game.save();
    const loaded = createHarness(SOURCE, 0, { assets: ASSETS, loadCheckpoint: saved });
    await loaded.ready;
    expect(await restored(loaded, "backdrop")).toEqual([SOFA]);
  });

  it("to without over arrives at once", async () => {
    const h = await after(3);
    const [instruction] = lastWrite(h, "backdrop")!.instructions;
    expect(instruction.travel).toEqual({
      framing: LEFT,
      timing: expect.objectContaining({ delay: "0s", duration: "0s" }),
    });
    expect(await restored(h, "backdrop")).toEqual([LEFT]);
  });

  it("to times the travel with the line's after and ease, and to center travels to the default framing", async () => {
    const h = await after(4);
    const [instruction] = lastWrite(h, "backdrop")!.instructions;
    expect(instruction.travel.framing).toBeUndefined();
    expect(instruction.travel.timing).toEqual(expect.objectContaining({ delay: "1s", duration: "2s" }));
    expect(instruction.travel.timing.easing).not.toBe("ease");
    expect(await restored(h, "backdrop")).toEqual(["default"]);
  });

  it("a beat presented at once sends the travel with no duration", async () => {
    const h = await after(2, true);
    const [instruction] = lastWrite(h, "backdrop")!.instructions;
    expect(instruction.travel).toEqual({
      framing: SOFA,
      timing: expect.objectContaining({ delay: "0s", duration: "0s" }),
    });
  });

  it("to and with on one line both run, each with its own timing", async () => {
    const h = await after(5);
    const [instruction] = lastWrite(h, "backdrop")!.instructions;
    expect(instruction.travel).toEqual({
      framing: SOFA,
      timing: expect.objectContaining({ duration: "0s" }),
    });
    expect(instruction.targetAnimations).toEqual([
      expect.objectContaining({ $name: "shake", timing: expect.objectContaining({ duration: "1s" }) }),
    ]);
  });

  it("to on a layer that shows no picture changes nothing", async () => {
    const h = await after(6);
    for (const write of writes(h, "portrait")) {
      for (const instruction of write.params.instructions) {
        expect(instruction).not.toHaveProperty("travel");
        expect(instruction).not.toHaveProperty("framing");
      }
    }
    const state = (h.game.module.ui as any)._state.image?.portrait ?? [];
    expect(JSON.stringify(state)).not.toContain("sofa");
    expect(await restored(h, "portrait")).toEqual(undefined);
  });

  it("to on a layer that shows no picture sends nothing and leaves the layer hidden", async () => {
    const h = await after(5);
    const ui = h.game.module.ui as any;
    const portraitIds = new Set(ui.findElements("portrait", true).map((el: any) => el.id));
    expect(portraitIds.size).toBeGreaterThan(0);
    const mark = h.messages.length;
    const sixth = h.nextBeat()!;
    expect(sixth.image?.["portrait"]).toEqual([expect.objectContaining({ control: "animate", to: "sofa" })]);
    await h.display(sixth, false);
    await flushMicrotasks();
    const sent = flattenMessages(h.messages.slice(mark));
    expect(sent.filter((m: any) => m?.method === "ui/write-image" && m.params?.target === "portrait")).toEqual([]);
    expect(
      sent.filter((m: any) => portraitIds.has(m?.params?.element) && m.params?.style && "display" in m.params.style),
    ).toEqual([]);
    expect(ui._state.image?.portrait).toBeUndefined();
  });

  it("a cleared layer kept for a beat that only animates it comes back with its framing and travels from there", async () => {
    const h = await after(7);
    const ui = h.game.module.ui as any;
    await ui.image.clearTransient(["portrait"]);
    const eighth = h.nextBeat()!;
    await h.display(eighth, false);
    const ninth = h.nextBeat()!;
    const sent = writes(h, "portrait").length;
    await ui.image.restoreCleared(ninth);
    await h.display(ninth, false);
    await flushMicrotasks();
    const [restore, travel] = writes(h, "portrait").slice(sent).map((m: any) => m.params);
    expect(restore.instructions.filter((i: any) => i.content).map((i: any) => i.framing)).toEqual([LEFT]);
    expect(travel.instructions).toEqual([
      expect.objectContaining({ travel: { framing: SOFA, timing: expect.objectContaining({ duration: "1s" }) } }),
    ]);
    expect(await restored(h, "portrait")).toEqual([SOFA]);
  });

  it("wait holds the story until the travel arrives, and a to with no over and wait holds nothing", async () => {
    const h = createHarness(`${SOFA_FRAMING}scene start\n  Hi.\nend\n`, 0, { assets: ASSETS });
    await h.ready;
    const firstLetter = (line: string) => {
      const text = h.game.module.interpreter.parse(partsOf(`${line} Hello`), "main", {} as any).text ?? {};
      return Object.values(text).flat()[0] as { after?: number };
    };
    expect(firstLetter("[[animate backdrop to sofa over 1s after 0.5s wait]]").after).toBe(1.5);
    expect(firstLetter("[[animate backdrop to sofa wait]]").after ?? 0).toBe(0);
  });

  it("of two to on one line, the one that starts last sets the framing, whatever their order", async () => {
    const source = `${SOFA_FRAMING}
scene start
  [[show backdrop bg at right]]
  One.
  [[animate backdrop to left over 2s after 4s]][[animate backdrop to sofa over 4s after 2s]]
  Two.
  [[animate backdrop to sofa over 1s after 1s]][[animate backdrop to left over 1s after 1s]]
  Three.
end
`;
    const h = await after(2, false, createHarness(source, 0, { assets: ASSETS }));
    const [toLeft, toSofa] = lastWrite(h, "backdrop")!.instructions;
    expect(toLeft.travel.framing).toEqual(LEFT);
    expect(toSofa.travel.framing).toEqual(SOFA);
    expect(await restored(h, "backdrop")).toEqual([LEFT]);
    const tied = await after(3, false, createHarness(source, 0, { assets: ASSETS }));
    expect(await restored(tied, "backdrop")).toEqual([LEFT]);
    const instant = await after(2, true, createHarness(source, 0, { assets: ASSETS }));
    const landed = travelsSent(instant, "backdrop");
    expect(landed).toHaveLength(1);
    expect(lastWrite(instant, "backdrop")!.instructions.map(() => landed[0].framing)).toEqual([LEFT, LEFT]);
  });

  it.each([
    ["in the order they start, whatever the order they are written in", "to left over 2s after 4s", "to sofa over 4s after 2s", [[1, SOFA], [0, LEFT]]],
    ["with the later-written one alone when two start together", "to sofa over 1s after 1s", "to left over 1s after 1s", [[1, LEFT]]],
    ["with a move of no length that a longer one starting with it leaves from", "to sofa after 1s", "to left over 1s after 1s", [[0, SOFA], [1, LEFT]]],
    ["with no move that one of no length starting with it replaces", "to sofa over 1s", "to left", [[1, LEFT]]],
  ] as const)("sends a line's travels as one list %s (I-2568)", async (_, first, second, expected) => {
    const source = `${SOFA_FRAMING}
scene start
  [[show backdrop bg at right]]
  One.
  [[animate backdrop ${first}]][[animate backdrop ${second}]]
  Two.
end
`;
    const h = await after(2, false, createHarness(source, 0, { assets: ASSETS }));
    expect(travelsSent(h, "backdrop").map((t: any) => [t.instruction, t.framing])).toEqual(expected);
  });

  it("keeps two travels that start together when a show written between them holds the first one's framing (I-2568)", async () => {
    const source = `${SOFA_FRAMING}
scene start
  [[show backdrop bg at right]]
  One.
  [[animate backdrop with shake over 1s wait]][[animate backdrop to left over 2s]][[show backdrop]][[animate backdrop to sofa over 2s]]
  Two.
end
`;
    const h = await after(2, false, createHarness(source, 0, { assets: ASSETS }));
    expect(travelsSent(h, "backdrop").map((t: any) => [t.instruction, t.framing])).toEqual([[1, LEFT], [3, SOFA]]);
  });

  it("the framing the layer is going to survives as the layer's state", async () => {
    const h = await after(1);
    expect(await restored(h, "backdrop")).toEqual([RIGHT]);
  });
});
