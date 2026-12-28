import { describe, expect, test } from "vitest";
import { labelsAt } from "./completionHarness";

const LAYOUT = 'layout hud {\n  text "Hi"\n}\n';

const PLACES: [string, (declaration: string) => string][] = [
  ["in top-level code", (declaration) => declaration],
  ["in a scene", (declaration) => `scene start\n${declaration}end\n`],
  ["in a branch", (declaration) => `scene start\nbranch aside\n${declaration}end\nend\n`],
];

describe.each(PLACES)("a layout written %s", (_place, script) => {
  test("offers nothing of its body inside its own keyword", () => {
    expect(labelsAt(script(LAYOUT.replace("layout", "lay@1out")))).toEqual([]);
  });

  test("offers its elements in its body", () => {
    expect(labelsAt(script(LAYOUT.replace("  text", "  te@1\n  text")))).toContain("text");
  });
});
