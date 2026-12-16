import { describe, expect, test } from "vitest";
import { migrateDeclarations } from "../../../../scripts/migrate-declarations/migrateDeclarations";

describe("the declaration migration keeps what the keyword form read (I-3307)", () => {
  test("list entries that share a line are separated by a comma", () => {
    expect(
      migrateDeclarations("animation fade {\n  keyframes { { opacity = 0 } { opacity = 1 } }\n}\n").text,
    ).toBe("define animation.fade {\n  keyframes { { opacity = 0 }, { opacity = 1 } }\n}\n");
  });

  test("entries already separated, or on their own lines, gain no comma", () => {
    expect(
      migrateDeclarations("animation fade {\n  keyframes {\n    { opacity = 0 }\n    { opacity = 1 }\n  }\n  timing { duration = 1; delay = 2 }\n}\n").text,
    ).toBe("define animation.fade {\n  keyframes {\n    { opacity = 0 }\n    { opacity = 1 }\n  }\n  timing { duration = 1, delay = 2 }\n}\n");
  });

  test("a bare number is quoted where the kind's builtin default for its key is text", () => {
    expect(migrateDeclarations("stream log {\n  pause = 0\n  carry = 2\n}\n").text).toBe(
      'define stream.log {\n  pause = "0"\n  carry = 2\n}\n',
    );
  });

  test("a bare number stays a number where the builtin default is a number or there is none", () => {
    expect(migrateDeclarations("framing sofa {\n  x = 60\n  zoom = 2\n}\n").text).toBe(
      'define framing.sofa {\n  x = "60"\n  zoom = 2\n}\n',
    );
    expect(migrateDeclarations("animation fade {\n  timing { duration = 1 }\n}\n").text).toBe(
      "define animation.fade {\n  timing { duration = 1 }\n}\n",
    );
    expect(migrateDeclarations("style card {\n  opacity = 0.5\n}\n").text).toBe(
      "define style.card {\n  opacity = 0.5\n}\n",
    );
  });

  test("a nested key is matched by its path in the builtin default", () => {
    expect(migrateDeclarations("morph blink {\n  timing { easing = 1; frame_rate = 30 }\n}\n").text).toBe(
      'define morph.blink {\n  timing { easing = "1", frame_rate = 30 }\n}\n',
    );
  });
});
