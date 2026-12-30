import { describe, expect, test } from "vitest";
import { canonicalTag, compileTag } from "../../src/display/storyParts";
import { FLAG_TAGS, tagClass, tagLook } from "../../src/display/tagLooks";
import { compileScript } from "../program/programHarness";

describe("flag formatting tags lower to semantic CSS class names (#3736)", () => {
  test.each([
    ["b", "bold"],
    ["i", "italic"],
    ["u", "underline"],
    ["s", "strikethrough"],
    ["uppercase", "uppercase"],
    ["allcaps", "uppercase"],
    ["lowercase", "lowercase"],
    ["smallcaps", "smallcaps"],
    ["nobr", "nobr"],
    ["sub", "sub"],
    ["sup", "sup"],
  ])("compileTag(<%s>) emits className '%s' and no inline look", (tag, expectedClass) => {
    expect(FLAG_TAGS[tag]).toBe(expectedClass);
    expect(tagClass(tag)).toBe(expectedClass);
    expect(tagLook(tag)).toEqual({});
    const compiled = compileTag(tag);
    expect(compiled?.className).toBe(expectedClass);
    expect(compiled?.look).toBeUndefined();
    expect(canonicalTag(compiled)).toEqual(compiled);
  });

  test("value tags still emit inline look maps and no className", () => {
    const color = compileTag("color=red");
    expect(color?.className).toBeUndefined();
    expect(color?.look).toEqual({ "text-color": "red" });
  });

  test("builtins define default styles for every formatting class including combined underline + strikethrough", () => {
    const { program } = compileScript("scene start\n  Hello.\nend\n");
    const styles = (program.context as Record<string, any>)?.["style"];
    const marks = styles?.["layouts"];
    expect(marks?.[">> bold"]?.["text_weight"]).toBe("700");
    expect(marks?.[">> italic"]?.["text_style"]).toBe("italic");
    expect(marks?.[">> underline"]?.["text_decoration_line"]).toBe("underline");
    expect(marks?.[">> underline"]?.["&.strikethrough"]?.["text_decoration_line"]).toBe(
      "underline line-through",
    );
    expect(marks?.[">> strikethrough"]?.["text_decoration_line"]).toBe("line-through");
    expect(marks?.[">> uppercase"]?.["text_case"]).toBe("uppercase");
    expect(marks?.[">> lowercase"]?.["text_case"]).toBe("lowercase");
    expect(marks?.[">> smallcaps"]?.["font_variant"]).toBe("small-caps");
    expect(marks?.[">> nobr"]?.["white_space"]).toBe("nowrap");
    expect(styles?.["sub"]?.["vertical_align"]).toBe("sub");
    expect(styles?.["sup"]?.["vertical_align"]).toBe("super");
  });

  test("an author restyles the marks in `override style.layouts { … }`", () => {
    const { program } = compileScript(
      [
        "override style.layouts {",
        "  (>> bold) {",
        "    text_weight = 900",
        "  }",
        "  (>> underline) {",
        '    text_decoration_color = "red"',
        '    text_decoration_thickness = "3px"',
        "  }",
        "}",
        "scene start",
        "  Hello.",
        "end",
        "",
      ].join("\n"),
    );
    const marks = (program.context as Record<string, any>)?.["style"]?.["layouts"];
    expect(marks?.[">> bold"]?.["text_weight"]).toBe("900");
    expect(marks?.[">> underline"]?.["text_decoration_line"]).toBe("underline");
    expect(marks?.[">> underline"]?.["text_decoration_color"]).toBe("red");
    expect(marks?.[">> underline"]?.["text_decoration_thickness"]).toBe("3px");
    expect(marks?.[">> underline"]?.["&.strikethrough"]?.["text_decoration_line"]).toBe(
      "underline line-through",
    );
  });
});
