import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import type { ImageInstruction } from "../../src/game/core/types/Instruction";
import { orderLineStart } from "../../src/game/modules/interpreter/utils/lineStart";
import { pictureParts } from "../../src/game/modules/ui/utils/pictureSequence";

const DIM: ImageInstruction = { control: "animate", with: [{ name: "dim" }] };
const SHAKE: ImageInstruction = { control: "animate", with: [{ name: "shake" }] };
const HIDE: ImageInstruction = { control: "hide", startsWithLine: true };
const SHOW: ImageInstruction = { control: "show", assets: ["mia"], startsWithLine: true };
const LATER: ImageInstruction = { control: "show", assets: ["dusk"] };

const ordered = (image: Record<string, ImageInstruction[]>, imageOrder?: string[]) => {
  const instructions: Instructions = { end: 0, image, ...(imageOrder ? { imageOrder } : {}) };
  orderLineStart(instructions);
  return instructions;
};

describe("a line's pictures keep the order they are written in (I-3935)", () => {
  test("an animation before a hide that starts with the line stays before it", () => {
    expect(ordered({ portrait: [DIM, HIDE] }).image).toEqual({ portrait: [DIM, HIDE] });
    expect(ordered({ portrait: [HIDE, DIM] }).image).toEqual({ portrait: [HIDE, DIM] });
  });

  test("a show after the words stays after the pictures that start with the line, whichever row it came from", () => {
    expect(ordered({ portrait: [SHOW, LATER, DIM, HIDE] }).image).toEqual({ portrait: [SHOW, DIM, HIDE, LATER] });
  });

  test("the order across targets follows the order within each", () => {
    const { image, imageOrder } = ordered({ portrait: [DIM, HIDE], mia: [SHAKE, LATER] }, ["portrait", "mia", "portrait", "mia"]);
    expect(image).toEqual({ portrait: [DIM, HIDE], mia: [SHAKE, LATER] });
    expect(imageOrder).toEqual(["portrait", "mia", "portrait", "mia"]);
  });

  test("an animation of a character stays before the show or hide of the layer that is written after it", () => {
    expect(ordered({ mia: [DIM], portrait: [SHOW] }, ["mia", "portrait"]).imageOrder).toEqual(["mia", "portrait"]);
    expect(ordered({ mia: [HIDE], portrait: [DIM] }, ["portrait", "mia"]).imageOrder).toEqual(["portrait", "mia"]);
    expect(ordered({ mia: [DIM], portrait: [HIDE] }, ["portrait", "mia"]).imageOrder).toEqual(["portrait", "mia"]);
  });

  test("an animation after its own target's later show stays after that show when another target opens the line", () => {
    const { image, imageOrder } = ordered({ mia: [LATER, DIM], portrait: [HIDE] }, ["mia", "mia", "portrait"]);
    expect(image).toEqual({ mia: [LATER, DIM], portrait: [HIDE] });
    expect(imageOrder).toEqual(["portrait", "mia", "mia"]);
  });
});

describe("the write at a line's start holds the place of an animation that goes with the words (I-3935)", () => {
  test("only an animation written before a picture of the line's start has its place held", () => {
    expect(pictureParts([DIM, HIDE, SHAKE], false)).toEqual([
      { startsWithLine: true, sequence: [{ ...DIM, place: "hold" }, HIDE] },
      { startsWithLine: false, sequence: [{ ...DIM, place: "take" }, SHAKE] },
    ]);
  });

  test("the held place carries no move, so the move itself goes with the words", () => {
    const move: ImageInstruction = { control: "animate", to: "near", over: 1 };
    expect(pictureParts([move, SHOW], false)).toEqual([
      { startsWithLine: true, sequence: [{ control: "animate", place: "hold" }, SHOW] },
      { startsWithLine: false, sequence: [{ ...move, place: "take" }] },
    ]);
  });

  test("a settled write is one write in the written order", () => {
    expect(pictureParts([DIM, HIDE], true)).toEqual([{ startsWithLine: false, sequence: [DIM, HIDE] }]);
  });
});
