import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

type Struct = Record<string, any>;

const SWAY = `define animation.sway {
  keyframes {
    (from) { translate = "0 0" }
    (to) { translate = "8px 0" }
  }
  timing { duration = 1 }
}
`;

const PANEL = `${SWAY}layout panel {
  plain { text "PLAIN" }
  swaying { text "SWAYING" }
}
define style.panel {
  color = "white"
  (>> plain) { background_color = "red" }
  (>> swaying) { background_color = "red", animation = animation.sway }
  (@showing(panel)) {
    (>> plain) { background_color = "green" }
    (>> swaying) { background_color = "green" }
  }
}
`;

const PANEL_ORDER = ["color", ">> plain", ">> swaying", "@showing(panel)"];

const STATES = `store tint = 'red'
define style.box {
  (@hovered) { color = 'green' }
  (@pressed) { color = 'blue' }
}
`;

const keysOf = (style: Struct): string[] => Object.keys(style).filter((key) => !key.startsWith("$"));

async function shownStyle(declarations: string, name: string): Promise<{ drawn: Struct; looked: Struct; styles: Struct }> {
  const harness = createHarness(`${declarations}scene start\n  One.\nend\n`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  const sheets = harness.snapshotFiltered("ui/create") as Struct[];
  const drawn = sheets.findLast(({ params }) => params?.name === "style-styles")!["params"].content.styles[name];
  return { drawn, looked: (harness.game.context as Struct)["style"][name], styles: (harness.game.context as Struct)["style"] };
}

const drawnStyle = async (declarations: string, name: string): Promise<Struct> => (await shownStyle(declarations, name)).drawn;

describe("the rules of a style are drawn in the order that its definition has them", () => {
  test.each<[string, string, string, string[]]>([
    ["a rule that names an animation stays before the later rule for the same element", PANEL, "panel", PANEL_ORDER],
    ["and in a style that starts from that one", `${PANEL}layout kid {\n  plain { text "KID" }\n}\ndefine style.kid as panel {\n  (>> plain) { color = 'blue' }\n}\n`, "kid", PANEL_ORDER],
    ["and under an `override` of the last rule, then the first", `store tint = 'red'\n${PANEL}override style.panel {\n  (@showing(panel)) { (>> plain) { color = tint } }\n  (>> plain) { color = tint }\n}\n`, "panel", PANEL_ORDER],
    ["an `override` of `(@hovered)` with a fixed value stays before `(@pressed)`", `${STATES}override style.box {\n  (@hovered) { color = 'yellow' }\n}\n`, "box", ["@hovered", "@pressed"]],
    ["an `override` of `(@hovered)` with a value from the story stays before `(@pressed)`", `${STATES}override style.box {\n  (@hovered) { color = tint }\n}\n`, "box", ["@hovered", "@pressed"]],
  ])("%s", async (_name, declarations, name, expected) => {
    expect(keysOf(await drawnStyle(declarations, name))).toEqual(expected);
  });

  test("an animation after its own duration stays there in a style that starts from that one, inside a rule too", async () => {
    const written = "animation_duration = '2s', animation = animation.sway";
    const style = await drawnStyle(
      `${SWAY}layout kid {\n  text "KID"\n}\ndefine style.base { ${written}, (@hovered) { ${written} } }\ndefine style.kid as base { color = 'white', (@hovered) { color = 'white' } }\n`,
      "kid",
    );
    const expected = ["animation_duration", "animation", "color"];
    expect(keysOf(style)).toEqual([...expected, "@hovered"]);
    expect(keysOf(style["@hovered"])).toEqual(expected);
  });

  test.each<[string, string]>([
    ["in one style", "define style.kid { border = wide, border_top = '0' }"],
    ["in an `override` that takes it from the story", "define style.kid { border = '1px', border_top = '0' }\noverride style.kid { border = wide }"],
    ["in an `override` of one from the story", "define style.kid { border = wide, border_top = '0' }\noverride style.kid { border = '3px' }"],
    ["in a style that starts from another", "define style.base { border = '1px', border_top = '0' }\ndefine style.kid as base { border = wide }"],
    ["in a style over one from the story", "define style.base { border = wide, border_top = '0' }\ndefine style.kid as base { border = '3px' }"],
    ["in the other spelling", "define style.kid { border = wide, border_top = '0' }\noverride style.kid { ['border'] = '3px', ['border-top'] = '1px' }"],
  ])("a property held by the story stays before the one that narrows it: %s", async (_name, declarations) => {
    const style = await drawnStyle(`store wide = '2px'\nlayout kid {\n  text "KID"\n}\n${declarations}\n`, "kid");
    expect(keysOf(style).map((key) => key.replace("-", "_"))).toEqual(["border", "border_top"]);
  });

  test("a property from the story keeps its place before the style's own that follows it", async () => {
    const style = await drawnStyle("store wide = '2px'\nlayout kid {\n  text \"KID\"\n}\ndefine style.base { border = wide, color = 'red' }\ndefine style.kid as base { color = 'white', border_top = '0' }\n", "kid");
    expect(keysOf(style)).toEqual(["border", "color", "border_top"]);
  });

  describe.each<[string, string]>([
    ["fixed", "'2px'"],
    ["from the story", "wide"],
  ])("a value that `override style` gives to every style is written first, %s", (_kind, ofKind) => {
    test.each<[string, string, string, string[]]>([
      ["and the style's own value takes its place", "border = VALUE, gap = '1px'", "color = 'red', border = OWN", ["border", "gap", "color"]],
      ["in the other spelling too", "border_top = VALUE, gap = '1px'", "color = 'red', ['border-top'] = OWN", ["border-top", "gap", "color"]],
      ["and its rules keep their order", "(@hovered) { gap = VALUE }, (@pressed) { gap = '1px' }, border = '1px'", "color = 'red', (@pressed) { color = OWN }, (@hovered) { color = 'red' }", ["border", "color", "@hovered", "@pressed"]],
      ["and a value that replaces a block of it takes the place of the block", "animation { duration = VALUE }, gap = '1px'", "color = 'red', animation = OWN", ["animation", "gap", "color"]],
    ])("%s", async (_name, kind, own, expected) => {
      for (const value of ["'3px'", "thin"]) {
        const { drawn, looked } = await shownStyle(
          `store wide = '2px'\nstore thin = '3px'\nlayout kid {\n  text "KID"\n}\noverride style { ${kind.replace("VALUE", ofKind)} }\ndefine style.kid { ${own.replace("OWN", value)} }\n`,
          "kid",
        );
        expect(keysOf(drawn), value).toEqual(expected);
        expect(keysOf(looked), value).toEqual(expected);
      }
    });
  });

  test("a `replace` of `style.layouts`, which changes nothing, does not move its properties either", async () => {
    const layoutsOf = async (declarations: string): Promise<string[]> =>
      keysOf((await shownStyle(`store tint = 'red'\nlayout kid {\n  text "KID"\n}\ndefine style.kid { color = tint }\n${declarations}`, "kid")).styles["layouts"]);
    const plain = await layoutsOf("");
    expect(plain.slice(0, 2)).toEqual(["isolation", "text_size"]);
    expect(await layoutsOf("replace style.layouts { text_size = tint, isolation = tint }\n")).toEqual(plain);
  });
});
