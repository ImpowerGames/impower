import { describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

describe("completion for a piece of interface written with `view` (I-3765)", () => {
  test.each(["v@0\n", "vie@0\n", "scene start\n  Hi.\nend\n\nvi@0\n"])(
    "offers `view` at the start of a line: %j",
    (source) => {
      const at = complete(source);
      expect(at.labels).toContain("view");
      expect(at.detail("view")).toBe("declare");
    },
  );

  test("does not offer `layout`, and offers `view` in a scene body as it offers `define`", () => {
    expect(complete("la@0\n").labels).not.toContain("layout");
    expect(complete("scene start\n  de@0\nend\n").labels).toContain("define");
    expect(complete("scene start\n  v@0\nend\n").labels).toContain("view");
  });

  test("`#from` in a view offers the words of the compiled piece", () => {
    const source = (dock: string) =>
      `view phone {\n${dock}  stream {\n    template.dialogue.bubble #from=@0 {\n      text\n    }\n  }\n}\n`;
    const program = compileProject(source('  dock {\n    text "Hi"\n  }\n').replace("@0", "dock"));
    expect(complete(source(""), { program }).labels).toContain("dock");
  });
});
