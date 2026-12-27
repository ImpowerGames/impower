import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { getParser } from "../compiler/grammarSnapshot";
import { coldCompiledSurface, expectSameSurface, parityEditor } from "../program/coldParity";

function fixedChunkInput(text: string, size: number) {
  return {
    length: text.length,
    lineChunks: false,
    chunk(from: number) {
      return text.slice(from, Math.min(from + size, text.length));
    },
    read(from: number, to: number) {
      return text.slice(from, to);
    },
  };
}

const LINES = [
  "INT. HOUSE - DAY",
  "",
  "Some action line that is long enough to need many chunks.",
  "",
  "@ Name",
  "(parenthetical)",
  "Dialogue line here.",
  "",
];

describe("a parse from an Input that serves a line in several chunks (#1638)", () => {
  const TEXT = LINES.join("\n");

  it.each([3, 5, 7])("builds the string parse's tree from %i-character chunks", (size) => {
    const viaString = printTree(getParser().parse(TEXT), TEXT);
    const viaChunks = printTree(getParser().parse(fixedChunkInput(TEXT, size) as never), TEXT);
    expect(viaChunks).toBe(viaString);
  });

  it.each(["\r\n", "\r"])("builds the string parse's tree with %j line breaks, wherever a chunk ends", (lineBreak) => {
    const text = LINES.join(lineBreak);
    const viaString = printTree(getParser().parse(text), text);
    const differing: number[] = [];
    for (let size = 1; size <= 16; size++) {
      if (printTree(getParser().parse(fixedChunkInput(text, size) as never), text) !== viaString) {
        differing.push(size);
      }
    }
    expect(differing).toEqual([]);
  });
});

describe("a script edited while its lines are served to the parser in several pieces (#1638)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const SCRIPT = [
    "store trust = 0",
    "scene start",
    ...Array.from({ length: 12 }, (_, i) => `  Action line ${i} is long enough to need many pieces.`),
    "  HERO: (quietly) A line of dialogue with {trust} in it.",
    "  & trust = trust + 1",
    "end",
    "",
  ].join("\n");

  const EDITS = [
    ["A line of dialogue", "Another long line of dialogue"],
    ["& trust = trust + 1", "& trust = trust + nope"],
  ] as const;

  it.each([3, 5, 7])("compiles as the whole text does, from %i-character pieces", (size) => {
    const chunk = vi.spyOn(SparkdownDocument.prototype, "chunk").mockImplementation(function (
      this: SparkdownDocument,
      from: number,
    ) {
      return this.read(from, Math.min(from + size, this.length));
    });
    const editor = parityEditor(SCRIPT);
    const edited = EDITS.map(([find, insert]) => {
      const from = editor.text.indexOf(find);
      expect(from).toBeGreaterThan(0);
      const calls = chunk.mock.calls.length;
      const surface = editor.edit([{ from, to: from + find.length, insert }]);
      expect(chunk.mock.calls.length - calls).toBeGreaterThan(find.length / size);
      return { text: editor.text, surface };
    });
    vi.restoreAllMocks();
    for (const { text, surface } of edited) {
      const whole = coldCompiledSurface(text);
      expect(whole.chunks).not.toBeNull();
      expectSameSurface(surface, whole, `${size}-character pieces against the whole text`);
    }
  });
});
