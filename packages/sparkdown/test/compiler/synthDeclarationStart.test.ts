import { describe, expect, it } from "vitest";
import { mapDeclarationStart } from "../../src/compiler/utils/definitionDeclarationAt";

const at = (line: number, character: number) => ({ line, character });
const change = (start: ReturnType<typeof at>, end: ReturnType<typeof at>, text: string) => ({ range: { start, end }, text });

describe("a synth declaration's start through an edit", () => {
  const start = at(5, 0);

  it("moves with lines inserted at or above it", () => {
    expect(mapDeclarationStart(start, change(at(5, 0), at(5, 0), "define bell as synth with\nend\n\n"))).toEqual(at(8, 0));
    expect(mapDeclarationStart(start, change(at(1, 4), at(1, 4), "\n\n"))).toEqual(at(7, 0));
  });

  it("moves along its line when text is inserted before it on that line", () => {
    expect(mapDeclarationStart(at(5, 2), change(at(5, 0), at(5, 0), "  "))).toEqual(at(5, 4));
    expect(mapDeclarationStart(at(5, 2), change(at(4, 3), at(5, 0), "x\ny"))).toEqual(at(5, 3));
  });

  it("stays when the edit starts after it, as a rename or a parent edit does", () => {
    expect(mapDeclarationStart(start, change(at(5, 7), at(5, 11), "chime"))).toEqual(start);
    expect(mapDeclarationStart(start, change(at(7, 3), at(7, 3), "\n\ndefine bell as toner with\nend"))).toEqual(start);
  });

  it("ends when a replacement or deletion starts at it", () => {
    expect(mapDeclarationStart(start, change(at(5, 0), at(7, 3), "define gong as missingParent with\n  volume = 0.2\nend"))).toBeNull();
    expect(mapDeclarationStart(start, change(at(5, 0), at(9, 0), ""))).toBeNull();
  });

  it("moves up when lines above it are deleted", () => {
    expect(mapDeclarationStart(start, change(at(1, 0), at(4, 0), ""))).toEqual(at(2, 0));
  });

  it("ends when a deletion spans it or the whole text is replaced", () => {
    expect(mapDeclarationStart(start, change(at(4, 0), at(6, 0), ""))).toBeNull();
    expect(mapDeclarationStart(start, { text: "define bell as synth with\nend\n" })).toBeNull();
  });
});
