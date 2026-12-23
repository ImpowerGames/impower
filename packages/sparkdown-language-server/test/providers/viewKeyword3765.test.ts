import { describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

describe("completion for a piece of interface (I-3855)", () => {
  test.each(["l@0\n", "layo@0\n", "scene start\n  Hi.\nend\n\nla@0\n"])(
    "offers `layout` at the start of a line: %j",
    (source) => {
      const at = complete(source);
      expect(at.labels).toContain("layout");
      expect(at.detail("layout")).toBe("declare");
    },
  );

  test("does not offer `view`, and offers `layout` in a scene body as it offers `define`", () => {
    expect(complete("vi@0\n").labels).not.toContain("view");
    expect(complete("scene start\n  de@0\nend\n").labels).toContain("define");
    expect(complete("scene start\n  l@0\nend\n").labels).toContain("layout");
  });

  test.each(["view", "layout"])("`#from` in a piece written with `%s` offers the words of the compiled piece", (keyword) => {
    const source = (dock: string) =>
      `${keyword} phone {\n${dock}  stream {\n    template.dialogue.bubble #from=@0 {\n      text\n    }\n  }\n}\n`;
    const program = compileProject(source('  dock {\n    text "Hi"\n  }\n').replace("@0", "dock"));
    expect(complete(source(""), { program }).labels).toContain("dock");
  });
});
