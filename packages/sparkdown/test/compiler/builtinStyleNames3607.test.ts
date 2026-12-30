import { describe, expect, test } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import { BUILT_IN_LAYOUTS } from "../../src/compiler/syntax";
import { compileScript } from "../program/programHarness";

const BUILT_IN_ELEMENT = new RegExp(`^(?:${GRAMMAR.repository.BuiltinComponentName.match})$`, "u");

const LAYOUTS_ROOT = "layouts";

const NAMES_OF_NO_LAYOUT_OR_ELEMENT = [
  "abbreviation", "badge", "bold", "bulleted", "card", "cast", "column", "container", "cutscene", "cutscenevideo",
  "deleted", "fileinput", "foldoutlabel", "grid", "group", "highlight", "hint", "inserted", "invalid", "italic",
  "lowercase", "menu", "muted", "nav", "nobr", "object", "overflowauto", "overlay", "progressfill", "prose", "row",
  "screen", "search", "smallcaps", "stack", "strikethrough", "striped", "textletter", "textline", "textspace",
  "textword", "underline", "uppercase", "valid",
];

const builtin = (compileScript("scene start\n  Hello.\nend\n").program as any).styles as Record<string, any>;

const strays = (styles: Record<string, unknown>): string[] =>
  Object.keys(styles)
    .filter((name) => !name.startsWith("$") && !BUILT_IN_LAYOUTS.has(name) && !BUILT_IN_ELEMENT.test(name) && name !== LAYOUTS_ROOT)
    .sort();

describe("the names the built-in styles take (I-3607)", () => {
  test("each names a layout, an element, the box that holds every layout, or a name still on the list", () => {
    expect(Object.keys(builtin).length).toBeGreaterThan(60);
    expect(strays(builtin)).toEqual(NAMES_OF_NO_LAYOUT_OR_ELEMENT);
  });

  test("a top-level style for a part of a layout is found", () => {
    for (const part of ["bubble", "choice", "page", "accent", "chatbubble"]) {
      expect(strays({ ...builtin, [part]: {} }), part).toContain(part);
      expect(NAMES_OF_NO_LAYOUT_OR_ELEMENT, part).not.toContain(part);
    }
  });

  test.each([
    ["loading", ["background", "body", "bar", "level"]],
    ["ending", ["endmark"]],
    ["dialogue", ["speakerinfo", "speakername", "speakerparen"]],
    ["exchange", ["names", "speakername", "lines", "line"]],
    ["chat", ["thread", "message", "avatar", "body", "name", "speakername", "bubble", "typing", "dot", "note", "replies", "choice"]],
    ["choices", ["choice"]],
    ["textstream", ["page", "line", "name", "rule", "picks", "pick", "chosen", "closing", "accent", "muted", "alert"]],
  ])("style.%s holds the styles of its parts", (layout, parts) => {
    const held = Object.keys(builtin[layout]).filter((key) => key.startsWith(">> "));
    expect(held.sort()).toEqual(parts.map((part) => `>> ${part}`).sort());
  });

  test("style.textbox reaches its parts by child paths, so what stands in its slot keeps its own", () => {
    const paths = Object.keys(builtin["textbox"]).filter((key) => /^[>&]/.test(key));
    expect(paths.sort()).toEqual(["> background", "> body", "> continuemark"]);
  });
});
