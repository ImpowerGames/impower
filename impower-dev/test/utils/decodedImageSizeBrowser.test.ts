import { imageSizeFixtures } from "@impower/sparkdown/test/morph/imageSizeFixtures";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { decodedImageSize } from "../../src/modules/spark-editor/workspace/utils/decodedImageSize";

describe("the editor's decoded image size against the size the player reads (#2753)", () => {
  it("is the decoded size of every fixture, turned and density-tagged ones included, and null for a file that does not decode", async () => {
    const fixtures = imageSizeFixtures();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const sizes = await page.evaluate(
        async ({ source, items }) => {
          const decode = new Function(`return ${source}`)() as (bytes: Uint8Array) => Promise<unknown>;
          return Promise.all(items.map((data) => decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))));
        },
        { source: decodedImageSize.toString(), items: fixtures.map(({ bytes }) => Buffer.from(bytes).toString("base64")) },
      );
      expect(fixtures.map(({ name }, index) => ({ name, size: sizes[index] }))).toEqual(
        fixtures.map(({ name, decoded }) => ({ name, size: decoded })),
      );
      expect(sizes[fixtures.findIndex(({ name }) => name === "jpeg-exif-before-frame")]).toEqual({ width: 30, height: 40 });
      expect(sizes[fixtures.findIndex(({ name }) => name === "jpeg-exif-density-upright")]).toEqual({ width: 20, height: 15 });
    } finally {
      await browser.close();
    }
  }, 60_000);
});
