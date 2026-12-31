import { describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const PICTURES = `define image.portrait_pic {
  src = "https://example.com/portrait.svg"
}

define image.ui_box {
  src = "https://example.com/box.svg"
}

define image.ui_action {
  src = "https://example.com/action.svg"
}
`;

const HIDDEN_PICTURE = `${PICTURES}
layout tile {
  box {
    image
  }
}

define style.box {
  image = "ui_box"
}

scene start
  [[open tile]]
  HERO:
    Line one.

  [[show box portrait_pic]]
  HERO:
    Line two.

  [[hide box]]
  HERO:
    Line three.

  HERO:
    Line four.
end
`;

const SHOWING = `${PICTURES}
layout hud {
  stats {
    text "HUD"
  }
}

layout panel {
  box {
    image
  }
}

define style.box {
  image = "ui_box"
  (@showing(hud)) { image = "ui_action" }
}

scene start
  [[open panel]]
  [[open hud]]
  Line zero.

  [[show box ui_box]]
  Line one.

  [[close hud]]
  Line two.

  [[open hud]]
  Line three.

  Line four.
end
`;

const BRANCH = `store show_box = true

function set_show(v)
  show_box = v
  return ""
end

layout panel {
  if show_box then
    content #kind=dialogue {
      text
    }
  else
    status {
      text "OFF"
    }
  end
}

scene start
  [[open panel]]
  HERO: Line one.

  [[close panel]]
  {set_show(false)}[[open panel]]
  HERO: Line two.

  [[show backdrop]]
end
`;

async function previewed(text: string, path: string[]) {
  const at = (find: string) => text.split("\n").findIndex((l) => l.includes(find));
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: at(path[0]!) },
  });
  try {
    await h.compile();
    for (const step of path) {
      await h.select(at(step));
      await settle(40);
    }
    const page = h.overlay.cloneNode(true) as HTMLElement;
    page.querySelectorAll("style").forEach((el) => el.remove());
    const { styleImage, styleImageNames, styleConditions, layout } = h.workerState.gameState.game!.module.ui.state;
    return {
      words: (page.textContent ?? "").replace(/\s+/g, " ").trim(),
      boxes: [...page.querySelectorAll<HTMLElement>(".box")].map((box) => ({
        display: box.style.display,
        pictures: [...box.querySelectorAll(".instance")].map((el) => el.getAttribute("image")),
      })),
      saved: { styleImage, styleImageNames, styleConditions, layout },
    };
  } finally {
    h.dispose();
  }
}

describe("a preview moved from an earlier line matches a fresh one", () => {
  it("where the script hid a picture over a style picture", async () => {
    const fresh = await previewed(HIDDEN_PICTURE, ["Line four."]);
    const moved = await previewed(HIDDEN_PICTURE, ["Line one.", "Line four."]);
    expect(fresh.boxes).toEqual([{ display: "none", pictures: [] }]);
    expect(moved).toEqual(fresh);
  }, 120_000);

  it("where the route closed and reopened a layout a style tests", async () => {
    const fresh = await previewed(SHOWING, ["Line four."]);
    const moved = await previewed(SHOWING, ["Line one.", "Line four."]);
    expect(fresh.saved.styleImageNames).toEqual({ box: { holds: { "*": ["showing:hud"] } } });
    expect(moved).toEqual(fresh);
  }, 120_000);

  it("where the route reopened a layout on its other branch", async () => {
    const fresh = await previewed(BRANCH, ["[[show backdrop]]"]);
    const moved = await previewed(BRANCH, ["HERO: Line one.", "[[show backdrop]]"]);
    expect(fresh.words).toContain("OFF");
    expect(fresh.saved.layout?.map(({ path }) => path.at(-1))).toContain("dialogue");
    expect(moved).toEqual(fresh);
  }, 120_000);
});
