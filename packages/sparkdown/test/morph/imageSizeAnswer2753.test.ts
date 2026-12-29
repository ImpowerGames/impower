import { describe, expect, test } from "vitest";
import { imageSizeAnswerOf } from "../../src/workspace/utils/imageSize";
import { imageSizeFixtures } from "./imageSizeFixtures";

const answers = () => imageSizeFixtures().map((fixture) => ({ ...fixture, answer: imageSizeAnswerOf(fixture.bytes) }));

describe("the answer of a host that has a whole picture file and no decoder (#2753)", () => {
  test("wherever it gives a size, it is the size the browser decodes", () => {
    const wrong = answers().filter(
      ({ answer, decoded }) => answer && "width" in answer && JSON.stringify(answer) !== JSON.stringify(decoded),
    );
    expect(wrong.map(({ name }) => name)).toEqual([]);
  });

  test("a JPEG or PNG with an Exif block before its image data is answered as carrying one, wherever the block sits", () => {
    const carrying = answers().filter(({ exif }) => exif);
    expect(carrying.length).toBeGreaterThan(40);
    expect(carrying.filter(({ answer }) => !answer || !("unsized" in answer) || answer.unsized !== "exif").map(({ name }) => name)).toEqual([]);
  });

  test("a file without such a block is never answered as carrying one", () => {
    const wrong = answers().filter(({ exif, answer }) => !exif && answer && "unsized" in answer);
    expect(wrong.map(({ name }) => name)).toEqual([]);
  });

  test("a long text block before a PNG's image data does not hide its size from a whole-file read", () => {
    const { answer, decoded } = answers().find(({ name }) => name === "png-text-past-limit-no-exif")!;
    expect(answer).toEqual(decoded);
  });
});
