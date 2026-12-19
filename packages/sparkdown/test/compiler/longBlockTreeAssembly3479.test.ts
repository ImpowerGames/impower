import { afterEach, describe, expect, test } from "vitest";
import { Tree, TreeBuffer } from "@lezer/common";
import { TextDocument } from "vscode-languageserver-textdocument";
import { Chunk } from "@impower/textmate-grammar-tree/src/compiler/classes/Chunk";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { stripAnsi } from "./grammarSnapshot";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const EDITED = "      [[raffles@frustrated:gloves]]";
const FIRST_CHOICE = { line: 3, character: "    + [".length, text: "Success" };

function story(blockBeats: number, tailBeats: number, editedBeat: number) {
  const lines = [
    "scene act_two",
    "  Raffles tosses the bag toward the closet.",
    "  choose",
    "    + [Success!]",
    "      Bunny catches the bag.",
    "    + [Fail...]",
    "      The knick-knacks clatter to the floor.",
    "  then",
  ];
  let editedLine = -1;
  for (let i = 0; i < blockBeats; i++) {
    lines.push("    RAFFLES:");
    if (i === editedBeat) {
      editedLine = lines.length;
      lines.push(EDITED);
    } else {
      lines.push(`      [[raffles@confident:coat:mouth.closed:bandage]]`);
    }
    lines.push(`      (rummaging through drawer ${i})`);
    lines.push(`      Line ${i} of the long block.`);
    lines.push("");
  }
  lines.push("    -> act_three", "  end", "end", "", "scene act_three");
  for (let i = 0; i < tailBeats; i++) {
    lines.push("  BUNNY:", `    Tail line ${i}.`, "");
  }
  lines.push("end", "");
  return { text: lines.join("\n"), editedLine };
}

function bufferArrays(tree: Tree, into = new Set<Uint16Array>()) {
  for (const child of tree.children) {
    if (child instanceof TreeBuffer) {
      into.add(child.buffer);
    } else {
      bufferArrays(child, into);
    }
  }
  return into;
}

function buffersHeldOutsideUndo(root: object) {
  const seen = new Set<object>([root]);
  const buffers = new Set<Uint16Array>();
  for (const value of seen) {
    if (value instanceof TreeBuffer) {
      buffers.add(value.buffer);
      continue;
    }
    if (ArrayBuffer.isView(value)) {
      continue;
    }
    const held =
      value instanceof Map
        ? [...value.keys(), ...value.values()]
        : value instanceof Set
          ? [...value]
          : Object.entries(value).map(([key, next]) => (key === "_journal" ? undefined : next));
    for (const next of held) {
      if (next && typeof next === "object") {
        seen.add(next);
      }
    }
  }
  return buffers;
}

const repositioning = ["offset", "rebase"] as const;
const chunkMethods = Chunk.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
const realMethods = repositioning.map((name) => chunkMethods[name]);
const purity = Object.getOwnPropertyDescriptor(Chunk.prototype, "endsPure")!;
const documentMethods = Object.getPrototypeOf(TextDocument.create("", "", 0, "")) as {
  getLineOffsets(this: { _lineOffsets?: number[] }): number[];
};
const getLineOffsets = documentMethods.getLineOffsets;
let offsetReads = 0;
let offsetScans = 0;
let repositioned = 0;
let purityReads = 0;

function countWork() {
  repositioned = 0;
  purityReads = 0;
  offsetReads = 0;
  offsetScans = 0;
  documentMethods.getLineOffsets = function () {
    offsetReads++;
    if (!this._lineOffsets) {
      offsetScans++;
    }
    return getLineOffsets.call(this);
  };
  Object.defineProperty(Chunk.prototype, "endsPure", {
    configurable: true,
    get(this: Chunk) {
      purityReads++;
      return purity.get!.call(this);
    },
  });
  repositioning.forEach((name, i) => {
    const real = realMethods[i];
    if (real) {
      chunkMethods[name] = function (this: unknown, ...args: unknown[]) {
        repositioned++;
        return real.apply(this, args);
      };
    }
  });
}

function stopCounting() {
  documentMethods.getLineOffsets = getLineOffsets;
  Object.defineProperty(Chunk.prototype, "endsPure", purity);
  repositioning.forEach((name, i) => {
    if (realMethods[i]) {
      chunkMethods[name] = realMethods[i];
    }
  });
}

afterEach(stopCounting);

function editInsideBlock(
  blockBeats: number,
  tailBeats: number,
  words: string[],
  beat = Math.floor(blockBeats / 2),
  target?: { line: number; character: number; text: string },
) {
  const { text, editedLine } = story(blockBeats, tailBeats, beat);
  const reg = new SparkdownDocumentRegistry();
  const uri = "file:///long-block.sd";
  reg.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const line = target?.line ?? editedLine;
  const character = target?.character ?? EDITED.indexOf("frustrated");
  let before = new Set<Uint16Array>();
  let previous = target?.text ?? "frustrated";
  words.forEach((word, i) => {
    before = bufferArrays(reg.tree(uri)!);
    countWork();
    reg.update({
      textDocument: { uri, version: i + 2 },
      contentChanges: [
        {
          range: {
            start: { line, character },
            end: { line, character: character + previous.length },
          },
          text: word,
        },
      ],
    });
    reg.tree(uri);
    stopCounting();
    previous = word;
  });
  const tree = reg.tree(uri)!;
  let copied = 0;
  for (const buffer of bufferArrays(tree)) {
    if (!before.has(buffer)) {
      copied += buffer.length;
    }
  }
  const current = bufferArrays(tree);
  const retained = buffersHeldOutsideUndo(tree);
  const replaced = [...before].filter((buffer) => !current.has(buffer));
  const finalText = reg.get(uri)!.getText();
  const fresh = new SparkdownDocumentRegistry();
  fresh.set({ textDocument: { uri: "file:///fresh.sd", text: finalText, version: 1, languageId: "sparkdown" } });
  return {
    copied,
    replaced: replaced.length,
    retained: replaced.filter((buffer) => retained.has(buffer)).length,
    buffers: bufferArrays(tree).size,
    coldBuffers: bufferArrays(fresh.tree("file:///fresh.sd")!).size,
    repositioned,
    purityReads,
    offsetReads,
    offsetScans,
    incremental: stripAnsi(printTree(tree, finalText)),
    cold: stripAnsi(printTree(fresh.tree("file:///fresh.sd")!, finalText)),
  };
}

describe("tree assembly after a one-line edit inside a long block (impower-internal#3479)", () => {
  test("the tree buffers copied do not grow with the enclosing block", () => {
    const short = editInsideBlock(80, 10, ["concerned"]);
    const long = editInsideBlock(320, 10, ["concerned"]);
    expect(long.incremental).toBe(long.cold);
    expect(long.copied).toBeGreaterThan(0);
    expect(long.copied).toBeLessThanOrEqual(short.copied * 2);
  });

  test("the tree buffers copied by an edit of the block's first choice do not grow with the block", () => {
    const short = editInsideBlock(80, 10, ["Caught"], undefined, FIRST_CHOICE);
    const long = editInsideBlock(320, 10, ["Caught"], undefined, FIRST_CHOICE);
    expect(long.incremental).toBe(long.cold);
    expect(long.copied).toBeGreaterThan(0);
    expect(long.copied).toBeLessThanOrEqual(short.copied * 2);
  });

  test("repeated edits leave the block in about as many tree buffers as a cold parse", () => {
    const words = Array.from({ length: 24 }, (_, i) => ["concerned", "happy", "frustrated"][i % 3]!);
    const edited = editInsideBlock(160, 10, words);
    expect(edited.incremental).toBe(edited.cold);
    expect(edited.buffers).toBeLessThanOrEqual(edited.coldBuffers + 4);
  });

  test("the chunks a second edit at the same place repositions do not grow with the rest of the file", () => {
    const short = editInsideBlock(20, 10, ["concerned", "happy"]);
    const long = editInsideBlock(20, 400, ["concerned", "happy"]);
    expect(long.incremental).toBe(long.cold);
    expect(short.repositioned).toBeGreaterThan(0);
    expect(long.repositioned).toBe(short.repositioned);
  });

  test("the chunks scanned for the end of a run grow with neither the block nor the rest of the file", () => {
    const short = editInsideBlock(20, 10, ["concerned"]);
    const longBlock = editInsideBlock(320, 10, ["concerned"]);
    const longTail = editInsideBlock(20, 400, ["concerned"]);
    expect(short.purityReads).toBeGreaterThan(0);
    expect(longBlock.purityReads).toBe(short.purityReads);
    expect(longTail.purityReads).toBe(short.purityReads);
  });

  test("an edit after the first finds every line without scanning the document for line starts", () => {
    const edited = editInsideBlock(20, 10, ["concerned", "happy"]);
    expect(edited.incremental).toBe(edited.cold);
    expect(edited.offsetReads).toBeGreaterThan(0);
    expect(edited.offsetScans).toBe(0);
  });

  test("only the undo journal holds the buffers an edit replaced", () => {
    const edited = editInsideBlock(40, 10, ["Caught"], undefined, FIRST_CHOICE);
    expect(edited.replaced).toBeGreaterThan(0);
    expect(edited.retained).toBe(0);
  });

  test.each([
    ["first", 0],
    ["last", 39],
  ])("an edit of the %s beat of a long block gives the tree of a cold parse", (_, beat) => {
    const edited = editInsideBlock(40, 10, ["concerned", "happy", "frustrated"], beat);
    expect(edited.incremental).toBe(edited.cold);
  });
});
