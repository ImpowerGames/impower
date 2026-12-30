import { describe, expect, test } from "vitest";
import { getThemeVariableName } from "../../../sparkle-style-transformer/src/utils/themeVariableName";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const COLOR = "rgb(1,2,3)";

const REPLACED_MAIN = `replace layout main {
  column {
    text "replaced"
  }
}
`;

const story = (blocks: string) => `${blocks}
scene start
  Hello.
  fin
end
`;

async function render(blocks: string) {
  const h = createDOMHarness(story(blocks), 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks();
  return h;
}

type Rendered = Awaited<ReturnType<typeof render>>;

const cssOf = ({ overlay }: Rendered): string =>
  [...overlay.ownerDocument.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");

const colorIn = (h: Rendered, name: string): string | undefined =>
  new RegExp(`${getThemeVariableName("color", name)}:\\s*([^;}]+)`).exec(cssOf(h))?.[1]?.trim();

const context = (h: Rendered) => (h.game as any).context;

const compiled = (h: Rendered) => (h.game as any).program.context;

describe("`override` in the player", () => {
  test("changes a built-in colour", async () => {
    const h = await render(`override color.slate80 {
  value = "${COLOR}"
}
`);
    expect(colorIn(h, "slate80")).toBe(COLOR);
  });

  test("changes one setting of a built-in configuration and keeps the rest", async () => {
    const h = await render(`override config.ui {
  screen_match_mode = "expand"
}
`);
    for (const { ui } of [context(h).config, compiled(h).config]) {
      expect(ui.screen_match_mode).toBe("expand");
      expect(ui.layouts_element_name).toBe("layouts");
      expect(ui.breakpoints.md).toBe(1152);
    }
  });

  test("changes how far ahead assets load and keeps the other limits", async () => {
    const h = await render(`override config.assets {
  predict_distance = 4
}
`);
    const { predict_distance, predict_cache_size } = h.game.module.assets.config;
    expect({ predict_distance, predict_cache_size }).toEqual({ predict_distance: 4, predict_cache_size: 300 });
  });
});

describe("`replace` in the player", () => {
  test("drops what a built-in style set", async () => {
    const plain = await render("");
    expect(Object.keys(context(plain).style.button).length).toBeGreaterThan(3);
    const h = await render(`replace style.button {
  background_color = "${COLOR}"
}
`);
    for (const { button } of [context(h).style, compiled(h).style]) {
      expect(button).toEqual({ $type: "style", $name: "button", background_color: COLOR });
    }
  });

  test("shows the new `main` layout", async () => {
    const h = await render(REPLACED_MAIN);
    expect(h.overlay.textContent).toContain("replaced");
  });

  test("shows the new `stage` layout in place of the built-in one", async () => {
    const plain = await render("");
    expect(plain.overlay.querySelector(".stage .portrait")).not.toBeNull();
    const h = await render(REPLACED_MAIN.replace("layout main", "layout stage"));
    expect(h.overlay.querySelector(".stage")?.textContent).toContain("replaced");
    expect(h.overlay.querySelector(".portrait")).toBeNull();
  });
});

test("an edit applies every block again", async () => {
  const blocks = (color: string, text: string) => `override color.slate80 {
  value = "${color}"
}

${REPLACED_MAIN.replace("replaced", text)}`;
  const h = await render(blocks(COLOR, "walnut"));
  expect(colorIn(h, "slate80")).toBe(COLOR);
  expect(h.overlay.textContent).toContain("walnut");
  await h.rerender(story(blocks("rgb(9,8,7)", "cherry")));
  expect(colorIn(h, "slate80")).toBe("rgb(9,8,7)");
  expect(h.overlay.textContent).toContain("cherry");
  expect(h.overlay.textContent).not.toContain("walnut");
  await h.rerender(story(""));
  expect(colorIn(h, "slate80")).not.toBe("rgb(9,8,7)");
  expect(h.overlay.querySelector(".stage")).not.toBeNull();
});
