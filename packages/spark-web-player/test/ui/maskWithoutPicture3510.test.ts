import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";
import { createImageElement } from "../../../spark-dom/src/utils/createImageElement";

const HIDDEN = "linear-gradient(transparent, transparent)";

const made = (property: string, background: string) => {
  const doc = new JSDOM("<!doctype html><div></div>").window.document;
  const styles: Record<string, string | number | null>[] = [];
  const span = createImageElement(doc.querySelector("div")!, property, background, "", [], (_el, style) => {
    styles.push(style);
  });
  return { span, styles };
};

describe("a mask picture span the player makes with nothing to show paints nothing (#3510)", () => {
  test("a mask span written with no picture, or with a background of none such as a video-only write, gets the transparent mask", () => {
    for (const background of ["", "none", "none, none"]) {
      expect(made("mask_image", background).styles).toEqual([{ mask_image: HIDDEN }]);
    }
  });

  test("a mask span with a picture keeps its picture, and an image span keeps its background as written", () => {
    expect(made("mask_image", 'url("a.png")').styles).toEqual([{ mask_image: 'url("a.png")' }]);
    expect(made("background_image", "none").styles).toEqual([{ background_image: "none" }]);
    expect(made("background_image", "").styles).toEqual([{ background_image: "" }]);
  });
});
