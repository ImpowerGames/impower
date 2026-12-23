import { describe, expect, test, vi } from "vitest";
import { MorphReports } from "../../src/game/modules/ui/media/MorphReports";
import type { MorphStillParams } from "../../src/game/modules/ui/classes/messages/MorphStillMessage";

describe("a picture that stays still because of an SVG layer file names the file and says why (#2631, #2757)", () => {
  test.for([
    ["unsized", "is an SVG with neither a viewBox nor a width and height of its own, so it cannot be fitted to the picture"],
    ["undrawn", "is an SVG the browser would not draw at the picture's size"],
    ["styled", "is an SVG whose root is styled with `padding-top`, which the player only draws faithfully for colour and stroke properties and a width and height"],
  ] as const)("%s", ([reason, why]) => {
    const warn = vi.fn();
    const reports = new MorphReports({ morphs: () => undefined, warn });
    const params: MorphStillParams = { image: "kit", file: "brows.svg", reason, ...(reason === "styled" ? { declaration: "padding-top" } : {}) };
    reports.still(params);
    reports.still(params);
    expect(warn.mock.calls).toEqual([[`\`kit\` stays still: its layer file \`brows.svg\` ${why}, and no morph plays on it.`]]);
  });
});
