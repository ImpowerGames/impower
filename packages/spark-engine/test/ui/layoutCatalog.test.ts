import { describe, expect, test } from "vitest";
import { LayoutCatalog, type LayoutCatalogContext } from "../../src/game/modules/ui/inspect/LayoutCatalog";
import { FontReferences, LayoutFontSources } from "../../src/game/modules/ui/inspect/layoutFonts";
import { compileUI } from "./harness/uiTestHarness";

const START = "\nscene start\n  hello\nend\n";

function catalogOf(source: string, context: LayoutCatalogContext = {}) {
  let program = compileUI(source + START).program;
  const catalog = new LayoutCatalog({ sparkle: () => program.sparkle, context: () => context });
  catalog.rebuild();
  return {
    catalog,
    edit(next: string) {
      program = compileUI(next + START).program;
      catalog.rebuild();
    },
  };
}

const BOX = (mark = "") => `layout room {
  box {
    content #kind=title${mark} { text }
    row {
      caption #clear { text }
      caption { text }
    }
  }
}
`;

describe("LayoutCatalog", () => {
  test("knows the elements marked #clear and the paths they stand at", () => {
    const { catalog } = catalogOf(BOX(" #clear"));
    const room = catalog.rootOf("layout:room")!;
    expect(room).toMatch(/^layout:room@/);
    const own = (target: string) => catalog.markedPaths(target).filter((path) => path.startsWith(room));
    expect(own("title")).toHaveLength(1);
    expect(own("caption")).toHaveLength(1);
    expect(catalog.isMarked(own("title")[0]!)).toBe(true);
    expect(catalog.isSlotPath(own("title")[0]!)).toBe(true);
    expect(catalog.fullyMarked("title")).toBe(true);
    expect(catalog.fullyMarked("caption")).toBe(false);
    expect(catalog.transientTargets.has("title")).toBe(true);
  });

  test("an edited program replaces every answer drawn from the first", () => {
    const { catalog, edit } = catalogOf(BOX(" #clear"));
    const before = catalog.rootOf("layout:room");
    expect(catalog.indexedPlace("caption#1", [{ path: ["room"] }])).toBe(`${before}/0/1/1`);
    edit(BOX());
    const after = catalog.rootOf("layout:room");
    expect(after).not.toBe(before);
    expect(catalog.markedPaths("title").filter((path) => path.startsWith(after!))).toEqual([]);
    expect(catalog.indexedPlace("caption#1", [{ path: ["room"] }])).toBe(`${after}/0/1/1`);
    expect(catalog.indexedPlace("caption#2", [{ path: ["room"] }])).toBeNull();
  });

  test("the root of a layout that holds a `content` takes no line", () => {
    const { catalog } = catalogOf(`layout menu {
  content { text "a" }
}
layout plain {
  text "b"
}
`);
    expect(catalog.layoutRootLineName("menu")).toBe("");
    expect(catalog.layoutRootLineName("plain")).toBe("plain");
    expect(catalog.layoutHolds("menu", ["menu"])).toBe(true);
    expect(catalog.layoutHolds("plain", ["menu"])).toBe(false);
  });

  test("a layout with a struct and no tree holds no element", () => {
    const context = { layout: { menu: { $type: "layout", $name: "menu", menu: { text: "a" } } } };
    const catalog = new LayoutCatalog({ sparkle: () => undefined, context: () => context });
    catalog.rebuild();
    expect(catalog.layoutHolds("menu", ["menu"])).toBe(false);
    expect(catalog.layoutRootLineName("menu")).toBe("menu");
  });

  test("rescans styles for @showing and line conditions only when the styles change", () => {
    const context: { style: Record<string, unknown> } = {
      style: { box: { "@showing(portrait)": { opacity: 0, "@speaker(MIA)": {} } } },
    };
    const { catalog } = catalogOf(BOX(), context);
    const watched = catalog.showingWatched();
    expect([...watched]).toEqual(["portrait"]);
    expect([...catalog.lineWatched()]).toEqual(["speaker"]);
    expect(catalog.showingWatched()).toBe(watched);
    context.style = { box: { "@variant(a)": {} } };
    expect([...catalog.showingWatched()]).toEqual([]);
    expect([...catalog.lineWatched()]).toEqual(["variant"]);
  });

  test.each([
    ["nested after a combinator", { "> badge": { "@showing(hud)": {}, "@variant(sad)": {}, "@speaker(MIA)": {} } }],
    ["nested deeper after a combinator", { "> badge": { "@hovered": { "@showing(hud)": {}, "@speaker(MIA)": {} } } }],
    ["after a combinator in one key", { "icon > @showing(hud)": {}, "icon + @variant(sad)": {} }],
    ["inside another state", { "@not(@showing(hud))": {}, "@not(@speaker(MIA))": {} }],
    ["nested in a refused key", { "@not(@showing(hud))": { "@showing(portrait)": {}, "@variant(sad)": {} } }],
    ["with an argument that is not a name", { "@showing(a b)": {}, "@variant()": {} }],
  ])("watches nothing for conditions the stylesheet writer writes no test for: %s", (_, frame) => {
    const catalog = new LayoutCatalog({ sparkle: () => undefined, context: () => ({ style: { frame } }) });
    expect([...catalog.showingWatched()]).toEqual([]);
    expect([...catalog.lineWatched()]).toEqual([]);
  });

  test("watches every condition the stylesheet writer accepts", () => {
    const style = {
      frame: {
        "@showing(hud)": { "> badge": { opacity: 0 } },
        "@hovered": { "@showing( portrait@happy )": {} },
        badge: { "@showing(action) @variant(sad), @showing(dialogue)": {} },
        "> badge": { "@showing(refused)": {} },
        "@speaker(MIA)": {},
      },
      box: { "@showing(menu)": {} },
    };
    const catalog = new LayoutCatalog({ sparkle: () => undefined, context: () => ({ style }) });
    expect([...catalog.showingWatched()].sort()).toEqual(["action", "dialogue", "hud", "menu", "portrait@happy"]);
    expect([...catalog.lineWatched()].sort()).toEqual(["speaker", "variant"]);
  });

  test("names the fonts of a layout's own elements and their components, and not those of the layout around it", () => {
    const context: LayoutCatalogContext = {
      font: {
        $default: {},
        Fancy: { font_family: "Fancy" },
        "Fancy@bold": { font_family: "Fancy" },
        Plain: { font_family: "Plain" },
        Other: { font_family: "Other" },
      },
      style: { badge: { font_family: "Fancy" }, frame: { font: '"Plain", serif' }, unused: { font_family: "Other" } },
    };
    const { catalog } = catalogOf(
      `component mark() {
  badge { text "x" }
}
layout window {
  frame { slot { room } }
}
layout room {
  mark()
}
layout bare {
  text "y"
}
`,
      context,
    );
    expect(catalog.fontNames("room")).toEqual(["Fancy", "Fancy@bold"]);
    expect(catalog.fontNames("window")).toEqual(["Plain"]);
    expect(catalog.fontNames("bare")).toEqual([]);
  });
});

describe("the font scan of a layout", () => {
  test("collects names and property values through every kind of body, expanding a component once", () => {
    const sources = new LayoutFontSources({
      card: { children: [{ tag: "face", classes: [] }, { tag: "card", classes: [] }] } as never,
    });
    sources.visit([
      { tag: "card", classes: ["big"], props: { font: { value: "Fancy" }, wide: null } },
      { kind: "if", branches: [{ children: [{ tag: "yes" }] }], else: [{ tag: "no" }] },
      { kind: "match", cases: [{ children: [{ tag: "one" }] }] },
      { tag: "stream", templates: [{ tag: "bubble" }] },
      null,
    ]);
    expect([...sources.names]).toEqual(["card", "face", "big", "no", "yes", "one", "stream", "bubble"]);
    expect(sources.props).toEqual([["font", "Fancy"]]);
  });

  test.each([
    ["a name under a font key", { font_family: "Fancy" }, ["Fancy"]],
    ["a family shared by faces", { font_family: "Serif Pro" }, ["Body", "Body@bold"]],
    ["a list of families", { font: "Nothing, 'Serif Pro', Fancy" }, ["Body", "Body@bold", "Fancy"]],
    ["a theme variable anywhere", { color: "var(--font-Fancy)" }, ["Fancy"]],
    ["a font record", { any: { $type: "font", $name: "Fancy" } }, ["Fancy"]],
    ["a name under another key", { color: "Fancy" }, []],
  ])("%s", (_name, value, expected) => {
    const references = new FontReferences({
      Body: { font_family: "Serif Pro" },
      "Body@bold": { font_family: "Serif Pro" },
      Fancy: {},
    });
    references.scan(value);
    expect(references.names()).toEqual(expected);
  });
});
