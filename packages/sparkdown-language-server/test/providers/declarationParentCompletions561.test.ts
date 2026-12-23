import { describe, expect, test } from "vitest";
import { complete } from "./completionHarness";

const program = {
  context: {
    character: {
      $default: {},
      mara: { $type: "character", $name: "mara" },
      hero: { $type: "character", $name: "hero" },
    },
    style: { $default: {}, base: { $type: "style", $name: "base" } },
    view: { $default: {}, base: { $type: "view", $name: "base" } },
    component: { $default: {}, box: { $type: "component", $name: "box" } },
  },
} as any;

const labelsAt = (source: string) => complete(`${source}\n`, { program }).labels;

describe("`as` after a finished declaration header", () => {
  test.each([
    "define character.hero @0",
    "define character.hero  @0",
    "define hero @0",
    "define character.hero @0 { }",
    "scene start\n  define character.hero @0\nend",
    "layout title @0",
    "layout title @0 { }",
    "layout title in menu @0",
    "layout title @0 in menu",
    "view title @0",
    "component card @0",
    "component card(title) @0",
    "component card(title) @0 { }",
  ])("is the only item at `%s`", (source) => {
    expect(labelsAt(source)).toEqual(["as"]);
  });

  test.each([
    "define character.hero a@0",
    "define character.hero as@0",
    "define character.hero a@0 { }",
    "define character.hero a@0 -- as usual",
    "define style.card a@0",
    "scene start\n  define character.hero a@0\nend",
    "layout title a@0",
    "layout title a@0 { }",
    "layout title a@0 in menu",
    "layout title in menu a@0",
    "component card a@0",
    "component card(title) a@0",
    "component card(title) as@0",
    "component card(title) a@0 { }",
  ])("is offered while it is typed at `%s`", (source) => {
    expect(labelsAt(source)).toEqual(["as"]);
  });

  test("leads on to the parent names", () => {
    const [item] = complete("define character.hero @0\n", { program }).items;
    expect(item?.insertText).toBe("as ");
    expect(item?.command?.command).toBe("editor.action.triggerSuggest");
    expect(labelsAt("define character.hero as @0")).toEqual(["mara"]);
  });

  test.each([
    "define character.hero as mara @0",
    "define character.hero as mara a@0",
    "define character.hero @0 as mara",
    "define character.hero a@0 as mara",
    "layout title as base @0",
    "layout title as base in menu @0",
    "layout title as base in menu a@0",
    "layout title @0 in menu as base",
    "layout title a@0 in menu as base",
    "component card(title) as box @0",
    "component card @0(title) as box",
    "screen menu @0",
    "screen menu a@0",
    "screen menu @0 { }",
    "define character.hero x@0",
    "define character.hero x a@0",
    "layout title i@0",
    "define character.hero\n@0",
    "define character.hero { } @0",
    "component card(title, @0)",
  ])("is not offered at `%s`", (source) => {
    expect(labelsAt(source)).not.toContain("as");
  });

  test.each([
    "define character.hero as mara @0",
    "layout title as base @0",
    "layout title as base in menu @0",
    "component card(title) as box @0",
    "screen menu @0",
    "screen menu @0 { }",
  ])("leaves the list empty at `%s`", (source) => {
    expect(labelsAt(source)).toEqual([]);
  });
});

describe("the body's opening brace", () => {
  const NAMES = {
    define: ["character.hero", "style.card", "hero"],
    layout: ["title", "title in menu"],
    view: ["title", "title in menu"],
    component: ["card", "card(title)"],
    screen: ["menu"],
  };
  const headers = Object.entries(NAMES).flatMap(([keyword, names]) => names.map((name) => `${keyword} ${name}`));

  test.each(headers)("is not offered in the header `%s`", (header) => {
    for (const rest of [" @0", " a@0", " as @0", " as base @0", " @0{ }"]) {
      expect(labelsAt(header + rest)).not.toContain("{");
    }
  });
});
