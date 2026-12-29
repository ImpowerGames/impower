import { describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

describe("completion for a piece of interface (I-3855, I-3860)", () => {
  test.each(["l@0\n", "layo@0\n", "scene start\n  Hi.\nend\n\nla@0\n"])(
    "offers `layout` at the start of a line: %j",
    (source) => {
      const at = complete(source);
      expect(at.labels).toContain("layout");
      expect(at.detail("layout")).toBe("a piece of interface");
    },
  );

  test("does not offer `view`, nor `layout` and `define` in a scene body, where neither may be written", () => {
    expect(complete("vi@0\n").labels).not.toContain("view");
    expect(complete("scene start\n  de@0\nend\n").labels).not.toContain("define");
    expect(complete("scene start\n  l@0\nend\n").labels).not.toContain("layout");
  });

  test.each(["s@0\n", "scr@0\n", "scene start\n  Hi.\nend\n\ns@0\n"])("does not offer `screen` at the start of a line: %j", (source) => {
    expect(complete(source).labels).not.toContain("screen");
  });

  test("`#from` offers the words of the compiled piece in a `layout`, and none in a `view`", () => {
    const source = (keyword: string, dock: string) =>
      `${keyword} phone {\n${dock}  stream {\n    template.bubble #kind=dialogue #from=@0 {\n      text\n    }\n  }\n}\n`;
    const program = compileProject(source("layout", '  dock {\n    text "Hi"\n  }\n').replace("@0", "dock"));
    expect(complete(source("layout", ""), { program }).labels).toContain("dock");
    expect(complete(source("view", ""), { program }).labels).not.toContain("dock");
  }, 60_000);
});
