import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { completeAt } from "./braceCompletionHarness";

const program = { context: { morph: { $default: {} } } } as any;

const hoverAt = async (text: string, needle: string) => {
  const uri = "file:///frame-rate-3095.sd";
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const index = text.indexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), undefined, undefined, document.positionAt(index + 1));
  return hover ? (hover.contents as { value: string }).value : null;
};

describe("`frame_rate` in a morph's `timing` in the editor (#3095)", () => {
  test("completion offers `frame_rate` inside a `timing` block", () => {
    const labels = completeAt(`define morph.rim_in {
  timing {
    "|"
  }
}
`, program).map((item) => String(item.label));
    expect(labels).toContain("frame_rate");
  });

  test("hovering `frame_rate` shows its docs with the default 60", async () => {
    const value = await hoverAt(`define morph.rim_in {
  timing {
    duration = 0.04
    frame_rate = 120
  }
}
`, "frame_rate");
    expect(value).toContain("Frames a second");
    expect(value).toContain("Default 60");
  });
});
