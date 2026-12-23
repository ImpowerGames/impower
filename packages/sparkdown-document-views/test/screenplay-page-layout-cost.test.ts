import { TreeCursor } from "@lezer/common";
import { describe, expect, it } from "vitest";
import ScreenplayParser from "../../sparkdown-screenplay/src/classes/ScreenplayParser";
import { screenplayPageLayout } from "../../sparkdown-screenplay/src/utils/screenplayPageLayout";
import { LARGE_SCREENPLAY } from "./fixtures/largeScreenplay";

const LINE = "    The author reads another quiet line in the hall.";

const LINES = 2000;

const oneBlock = ["scene s", "  :", ...Array.from({ length: LINES }, () => LINE), "end", ""].join("\n");

const manyBlocks = [
  "scene s",
  ...Array.from({ length: LINES / 10 }, () => ["  :", ...Array.from({ length: 10 }, () => LINE), ""]).flat(),
  "end",
  "",
].join("\n");

const copiedWork = (script: string) => {
  const parser = new ScreenplayParser();
  const tree = parser.buildTree(script);
  const origJoin = Array.prototype.join;
  const origConcat = Array.prototype.concat;
  const origSlice = Array.prototype.slice;
  let joinedChars = 0;
  let concatElems = 0;
  let sliceElems = 0;
  Array.prototype.join = function (sep?: string) {
    for (let i = 0; i < this.length; i++) {
      if (typeof this[i] === "string") joinedChars += this[i].length;
    }
    return origJoin.call(this, sep);
  };
  Array.prototype.concat = function (...items: unknown[]) {
    concatElems += this.length;
    for (const item of items) concatElems += Array.isArray(item) ? item.length : 1;
    return origConcat.apply(this, items);
  };
  Array.prototype.slice = function (...args: [number?, number?]) {
    const res = origSlice.apply(this, args);
    sliceElems += res.length;
    return res;
  };
  try {
    screenplayPageLayout(tree, script, {});
  } finally {
    Array.prototype.join = origJoin;
    Array.prototype.concat = origConcat;
    Array.prototype.slice = origSlice;
  }
  return joinedChars + concatElems + sliceElems;
};

const nodeReads = (run: () => void) => {
  const getter = Object.getOwnPropertyDescriptor(TreeCursor.prototype, "node")!;
  let reads = 0;
  Object.defineProperty(TreeCursor.prototype, "node", {
    ...getter,
    get() {
      reads++;
      return getter.get!.call(this);
    },
  });
  try {
    run();
  } finally {
    Object.defineProperty(TreeCursor.prototype, "node", getter);
  }
  return reads;
};

describe("the page layout's cost", () => {
  it("reads a syntax node only for the tree nodes it prints from", () => {
    const tree = new ScreenplayParser().buildTree(LARGE_SCREENPLAY);
    let visited = 0;
    tree.iterate({
      enter: () => {
        visited++;
      },
    });
    const reads = nodeReads(() => screenplayPageLayout(tree, LARGE_SCREENPLAY, {}));
    expect(reads, `the layout read ${reads} syntax nodes while walking ${visited} tree nodes`).toBeLessThan(visited / 4);
  });

  it("grows with the script, not with the square of a block's length", () => {
    const many = copiedWork(manyBlocks);
    const one = copiedWork(oneBlock);
    expect(many).toBeGreaterThan(0);
    expect(one, `one ${LINES}-line block copied ${one} items; the same lines in blocks of ten copied ${many}`).toBeLessThan(many * 4);
  }, 60_000);
});
