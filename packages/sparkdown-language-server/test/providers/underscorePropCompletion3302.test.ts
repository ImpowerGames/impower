import { describe, expect, test } from "vitest";
import { complete, compileProject } from "./completionHarness";

const program = compileProject("");

describe("inline prop completion offers underscore spellings (#3302)", () => {
  test("`#child_` on an element head offers `child_gap`", () => {
    const at = complete("layout hud {\n  row #child_@1\n}\n", { program });
    expect(at.labels).toContain("child_gap");
    expect(at.labels).not.toContain("child-gap");
    expect(at.detail("child_gap")).toBe("prop");
  });

  test("`#` on an element head offers style props and attribute props in their underscore spelling", () => {
    const at = complete("layout hud {\n  column.panel #@1 {\n    text \"Score\"\n  }\n}\n", { program });
    expect(at.labels).toEqual(expect.arrayContaining(["child_gap", "margin_bottom", "text_color", "label", "role"]));
    expect(at.labels.filter((label) => label.includes("-"))).toEqual([]);
  });

  test("the completion replaces the typed name", () => {
    const at = complete("layout hud {\n  row #child_@1\n}\n", { program });
    const item = at.items.find((i) => i.label === "child_gap");
    expect(item?.textEdit && "newText" in item.textEdit ? item.textEdit.newText : item?.insertText).toBe("child_gap");
  });
});
