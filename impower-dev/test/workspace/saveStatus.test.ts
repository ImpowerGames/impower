import { describe, expect, it } from "vitest";
import { localSaveLabel, saveStatusOf } from "../../src/modules/spark-editor/workspace/saveStatus";

describe("local project storage status", () => {
  it.each(["load_error", "import_error"] as const)("reports an unsaved draft on %s", (status) => {
    expect(saveStatusOf(status)).toEqual({ text: "Draft not saved", tone: "error" });
    expect(localSaveLabel(status)).toBe("Not saved locally");
  });

  it("keeps a failed export apart from the saved draft", () => {
    expect(saveStatusOf("export_error")?.text).toBe("Could not export project");
    expect(localSaveLabel("export_error")).toBe("Saved locally");
  });

  it("shows adding progress over the saved status", () => {
    expect(saveStatusOf("cached", { loaded: 2, total: 5 })?.text).toBe("Adding 2 of 5…");
    expect(saveStatusOf("cached")).toEqual({ text: "Draft saved", tone: "saved" });
    expect(saveStatusOf(undefined)).toBeNull();
  });
});
