import { describe, expect, test, vi } from "vitest";
import { MorphCoordinator } from "../../src/game/modules/ui/media/MorphCoordinator";
import type { PictureResolver } from "../../src/game/modules/ui/media/PictureResolver";

const REF = { key: "blink-key", morphs: ["blink"] };

const layerOf = (...refs: unknown[]) => ({ struct: { $name: "eyes" }, src: "/eyes.svg", refs });

function coordinatorOf(looks: Record<string, unknown>) {
  const emit = vi.fn();
  const warn = vi.fn();
  const pictures = {
    pairedPictures: (assets: string[]) => assets.map(() => undefined),
    getBackgroundImageFromString: (asset: string) => (asset === "pair" ? 'url("a"), url("b")' : 'url("a")'),
    pictureLook: (_type: string, asset: string) => looks[asset],
    morphTiming: () => ({ trigger: "loop" }),
  } as unknown as PictureResolver;
  const morphs = new MorphCoordinator(pictures, {
    context: () => ({}) as never,
    morphs: () => ({ recipes: { blink: "recipe" }, change: true }) as never,
    emit,
    warn,
  });
  const content = (...assets: string[]) => morphs.content(assets, () => undefined, [{ asset: "old" }]);
  return { morphs, emit, warn, content };
}

describe("MorphCoordinator", () => {
  test("places each layer's morph after the pictures written before it", () => {
    const { content } = coordinatorOf({
      pair: { layers: [layerOf(), layerOf(REF)], refs: [REF] },
      still: { layers: [layerOf()], refs: [] },
      late: { layers: [layerOf(REF)], refs: [REF] },
    });
    expect(content("pair", "still", '"red"', "late")?.plays.map(({ layer, morph }) => [layer, morph])).toEqual([
      [1, "blink"],
      [4, "blink"],
    ]);
    expect(content("still")).toBeUndefined();
  });

  test("its content carries the epoch, which only advancing changes", () => {
    const { morphs, content } = coordinatorOf({ late: { layers: [layerOf(REF)], refs: [REF] } });
    expect(content("late")?.epoch).toBe(0);
    morphs.advance();
    expect(content("late")?.epoch).toBe(1);
    expect(morphs.epoch).toBe(1);
  });

  test("each change gives a change morph a new definition, except one that is only tried", () => {
    const changing = { ...REF, recipes: { blink: "changing" } };
    const { morphs, content } = coordinatorOf({ late: { layers: [layerOf(changing)], refs: [changing] } });
    const definition = () => content("late")!.plays[0]!.definition;
    const tried = morphs.withoutChange(definition);
    const first = definition();
    expect(first).toBe(tried);
    expect(definition()).not.toBe(first);
  });

  test("sends an artifact once, again when it is asked for, and again after the page connects", async () => {
    const { morphs, emit, content } = coordinatorOf({ late: { layers: [layerOf(REF)], refs: [REF] } });
    const resolve = vi.fn(() => Promise.resolve({ artifact: {}, release: () => {} }));
    (morphs as any)._host = { resolve };
    const sent = (count: number) =>
      vi.waitFor(() =>
        expect(emit.mock.calls.map(([message]) => message.params.key)).toEqual(Array(count).fill("blink-key")),
      );
    content("late");
    content("late");
    expect(resolve).toHaveBeenCalledTimes(1);
    await sent(1);
    content("late");
    expect(resolve).toHaveBeenCalledTimes(1);
    morphs.redeliver("blink-key");
    morphs.redeliver("unknown");
    expect(resolve).toHaveBeenCalledTimes(2);
    await sent(2);
    morphs.forgetDeliveries();
    morphs.redeliver("blink-key");
    expect(resolve).toHaveBeenCalledTimes(2);
    content("late");
    expect(resolve).toHaveBeenCalledTimes(3);
    await sent(3);
  });

  test("two morphs on one layer that overlap stay still, with one warning", () => {
    const other = { key: "wink-key", morphs: ["wink"] };
    const { content, warn } = coordinatorOf({ late: { layers: [layerOf(REF, other)], refs: [REF, other] } });
    expect(content("late")).toBeUndefined();
    content("late");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("`eyes` stays still: `blink`, `wink` play on it");
  });
});
