import { describe, expect, test, vi } from "vitest";
import { DrawingShelf, type DrawingPacker } from "../../src/app/morph/drawingShelf";

const raster = () => ({ image: {} as never, release: vi.fn() });

function shelf(limits = { packedBytes: 100, waitingBytes: 100 }, size = 10) {
  const idle: (() => void)[] = [];
  const packs: (() => void)[] = [];
  const opened = raster();
  const packer = {
    pack: vi.fn(() => new Promise<Blob | undefined>((resolve) => packs.push(() => resolve(new Blob(["x".repeat(size)]))))),
    open: vi.fn(async () => opened),
    whenIdle: vi.fn((run: () => void) => {
      idle.push(run);
      return () => void idle.splice(idle.indexOf(run), 1);
    }),
  } satisfies DrawingPacker;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const packOne = async () => {
    idle.shift()!();
    packs.shift()!();
    await settle();
  };
  return { shelf: new DrawingShelf(packer, limits), packer, idle, packs, opened, packOne, settle };
}

describe("released drawings wait on a shelf, packed in idle time (#3489)", () => {
  test("a drawing is packed only when the page is idle, and its pixels are released once packed", async () => {
    const t = shelf();
    const drawing = raster();
    t.shelf.put("a", drawing, 10);
    expect(t.packer.pack).not.toHaveBeenCalled();
    await t.packOne();
    expect(drawing.release).toHaveBeenCalledOnce();
    expect(t.shelf.has("a")).toBe(true);
    expect(await t.shelf.take("a")).toBe(t.opened);
    expect(t.shelf.has("a")).toBe(true);
  });

  test("a drawing taken before or while it is packed is handed back itself, unreleased", async () => {
    const t = shelf();
    const before = raster();
    t.shelf.put("a", before, 10);
    expect(await t.shelf.take("a")).toBe(before);
    expect(t.shelf.has("a")).toBe(false);
    const during = raster();
    t.shelf.put("b", during, 10);
    t.idle.shift()!();
    expect(await t.shelf.take("b")).toBe(during);
    t.packs.shift()!();
    await t.settle();
    expect(during.release).not.toHaveBeenCalled();
    expect(before.release).not.toHaveBeenCalled();
    expect(t.packer.open).not.toHaveBeenCalled();
  });

  test("drawings past the room for waiting pixels are released, oldest first", () => {
    const t = shelf({ packedBytes: 100, waitingBytes: 20 });
    const drawings = [raster(), raster(), raster()];
    drawings.forEach((drawing, n) => t.shelf.put(`${n}`, drawing, 10));
    expect(drawings.map((drawing) => drawing.release.mock.calls.length)).toEqual([1, 0, 0]);
    expect(["0", "1", "2"].map((key) => t.shelf.has(key))).toEqual([false, true, true]);
  });

  test("packed drawings past the room for them are forgotten, least recently taken first", async () => {
    const t = shelf({ packedBytes: 20, waitingBytes: 100 });
    for (const key of ["a", "b"]) {
      t.shelf.put(key, raster(), 10);
      await t.packOne();
    }
    await t.shelf.take("a");
    t.shelf.put("c", raster(), 10);
    await t.packOne();
    expect(["a", "b", "c"].map((key) => t.shelf.has(key))).toEqual([true, false, true]);
  });

  test("a packed drawing that cannot be opened is forgotten, so it is drawn again", async () => {
    const t = shelf();
    t.shelf.put("a", raster(), 10);
    await t.packOne();
    t.packer.open.mockRejectedValueOnce(new Error("damaged"));
    expect(await t.shelf.take("a")).toBeUndefined();
    expect(t.shelf.has("a")).toBe(false);
    expect(t.shelf.take("a")).toBeUndefined();
  });

  test("a cleared shelf releases what waits and keeps nothing packed afterwards", async () => {
    const t = shelf();
    const first = raster();
    const second = raster();
    t.shelf.put("a", first, 10);
    t.shelf.put("b", second, 10);
    t.idle.shift()!();
    t.shelf.clear();
    t.packs.shift()!();
    await t.settle();
    expect(first.release).toHaveBeenCalledOnce();
    expect(second.release).toHaveBeenCalledOnce();
    expect(t.shelf.has("a") || t.shelf.has("b")).toBe(false);
    expect(t.idle).toHaveLength(0);
  });
});
