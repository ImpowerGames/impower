import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const STORY = "\nscene start\n  Hello.\nend\n";

describe("a method on a define's header line (I-3146)", () => {
  test("the spaces between `with` and the method's name format to one", () => {
    expect(formatSource(`define X with   f() return 1 end end${STORY}`)).toMatch(/^define X with f\(\) return 1 end end\n/);
    expect(formatSource(`define X as Y with   f() return 1 end end${STORY}`)).toMatch(/^define X as Y with f\(\) return 1 end end\n/);
  });
});
