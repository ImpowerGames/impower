import { describe, expect, test } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import { BUILT_IN_LAYOUTS } from "../../src/compiler/syntax";
import { compileScript } from "../program/programHarness";

const BUILT_IN_ELEMENT = new RegExp(`^(?:${GRAMMAR.repository.BuiltinComponentName.match})$`, "u");

const LAYOUTS_ROOT = "layouts";

const ELEMENTS_WITH_PLACES = new Set(["cast", "stream"]);

const { program } = compileScript("scene start\n  Hello.\nend\n") as { program: any };

const builtin = program.styles as Record<string, any>;

const COMPONENTS = program.sparkle.components as Record<string, unknown>;

const strays = (styles: Record<string, unknown>): string[] =>
  Object.keys(styles)
    .filter((name) => !name.startsWith("$") && !BUILT_IN_LAYOUTS.has(name) && !BUILT_IN_ELEMENT.test(name))
    .filter((name) => !ELEMENTS_WITH_PLACES.has(name) && !Object.hasOwn(COMPONENTS, name) && name !== LAYOUTS_ROOT)
    .sort();

describe("the names the built-in styles take (I-3607)", () => {
  test("each names a layout, an element, a component, or the box that holds every layout", () => {
    expect(Object.keys(builtin).length).toBeGreaterThan(60);
    expect(strays(builtin)).toEqual([]);
  });

  test("a top-level style for a part of a layout is found", () => {
    for (const part of ["bubble", "choice", "page", "accent", "chatbubble", "foldoutlabel", "cutscene", "bold", "object"]) {
      expect(strays({ ...builtin, [part]: {} }), part).toContain(part);
    }
  });

  test("each built-in component has a style of its name", () => {
    expect(Object.keys(COMPONENTS).sort()).toEqual([
      "badge", "card", "container", "dropdown", "fileinput", "grid", "group", "hint", "nav", "prose", "search",
    ]);
    expect(Object.keys(COMPONENTS).filter((name) => !Object.hasOwn(builtin, name))).toEqual([]);
  });

  test("the looks that belonged to no layout, element or component are gone", () => {
    const removed = ["muted", "highlight", "deleted", "inserted", "abbreviation", "overflowauto", "progressfill", "menu"];
    expect(removed.filter((name) => Object.hasOwn(builtin, name))).toEqual([]);
  });

  test("the parts the engine makes are styled in what holds them", () => {
    const parts = [
      "textline", "textword", "textspace", "object", "bold", "italic", "underline", "strikethrough", "uppercase",
      "lowercase", "smallcaps", "nobr",
    ];
    expect(parts.filter((part) => !Object.hasOwn(builtin["layouts"], `>> ${part}`))).toEqual([]);
    expect(builtin["layouts"][":has(> * > &) > cutscene"]["> cutscenevideo"]).toBeDefined();
    expect(builtin["foldout"]["> foldoutlabel"]).toBeDefined();
    expect(builtin["curtain"][">> screen"]).toBeDefined();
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
