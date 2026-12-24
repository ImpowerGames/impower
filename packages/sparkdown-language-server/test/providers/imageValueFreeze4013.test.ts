import { describe, expect, test, vi } from "vitest";
import { stylePictureTypingAt } from "../../src/utils/providers/styleImageHelp";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 120_000 });

const HANG_GUARD_MS = 5_000;

const elapsed = (run: () => void) => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

describe("completion after `image =` and a long word (#4013)", () => {
  test("a long word then a space answers without freezing", () => {
    complete("image = a x@0");
    expect(elapsed(() => complete(`image = ${"a".repeat(29)} x@0`))).toBeLessThan(HANG_GUARD_MS);
  });

  test("spaced colons then a second word answer without freezing", () => {
    const line = `image = a${" :".repeat(27)} x x`;
    expect(elapsed(() => stylePictureTypingAt([], line, line.length, () => ""))).toBeLessThan(HANG_GUARD_MS);
  });

  test.each(["", "ui_box", "ui_box:", "ui_box: ", "ui_box : shape.action", "ui_box:shape.action : ", "ui_box : : rim", ": rim"])(
    "reads the whole value typed so far: %j",
    (typed) => {
      const line = `  box #image="${typed}`;
      const layout = { name: "LuauLayout" } as any;
      expect(stylePictureTypingAt([layout], line, line.length, () => "")).toEqual({
        inline: true,
        typed,
        start: line.length - typed.length,
      });
    },
  );

  test.each(["ui_box ", "ui_box rim", "ui_box:rim x", 'ui_box"'])("reads no value once it has ended: %j", (typed) => {
    const line = `  box #image="${typed}`;
    const layout = { name: "LuauLayout" } as any;
    expect(stylePictureTypingAt([layout], line, line.length, () => "")).toBeUndefined();
  });
});
