import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

describe("preview a UI-only reactive layout emits no ink flow error", () => {
  const previewClean = async (label: string, src: string) => {
    const h = createHarness(src);
    await h.ready;
    await h.preview(0);
    const errs = h.messages
      .filter((m) => m.method === "game/runtimeError")
      .map((m) => String(m.params.message));
    expect(errs, `${label} produced ink errors`).toEqual([]);
  };

  test("interpolation prop binding", async () => {
    await previewClean(
      "prop",
      `store email = ""\nreplace layout main {\n  input #value={email}\n}\n`,
    );
  });

  test("inline @event handler closure", async () => {
    await previewClean(
      "handler",
      `store email = ""\nreplace layout main {\n  input #value={email} @input={ email = event.value }\n}\n`,
    );
  });

  test("text interpolation in a nested column", async () => {
    await previewClean(
      "text",
      `store hp = 5\nreplace layout main {\n  column #child_gap=8 {\n    text "HP: {hp}"\n    button "Go"\n  }\n}\n`,
    );
  });
});
