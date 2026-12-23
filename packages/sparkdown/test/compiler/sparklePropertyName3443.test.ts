import { describe, expect, test } from "vitest";
import { getSparklePropertyName } from "../../../sparkle-style-transformer/src/utils/getCssEquivalent";

describe("getSparklePropertyName", () => {
  test("resolves style and CSS aliases, and gives the same name when asked again", () => {
    for (let pass = 0; pass < 2; pass += 1) {
      expect(getSparklePropertyName("c")).toBe("corner");
      expect(getSparklePropertyName("borderRadius")).toBe("corner");
      expect(getSparklePropertyName("min_width")).toBe("width-min");
      expect(getSparklePropertyName("display")).toBe("displayed");
      expect(getSparklePropertyName("paddingTop")).toBe("padding-top");
    }
  });

  test("a name the alias tables only inherit is its own name", () => {
    expect(getSparklePropertyName("constructor")).toBe("constructor");
    expect(getSparklePropertyName("valueOf")).toBe("value-of");
  });

  test("names keep resolving after more distinct names than the memo holds", () => {
    for (let i = 0; i < 5000; i += 1) {
      expect(getSparklePropertyName(`custom_${i}`)).toBe(`custom-${i}`);
    }
    expect(getSparklePropertyName("c")).toBe("corner");
    expect(getSparklePropertyName("custom_4999")).toBe("custom-4999");
  });
});
