import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, it } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness } from "../ui/harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const ASSETS = [
  { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX, src: "/file:/proj/ui_box.svg?v=1" },
] as File[];

const STORY = `define ui as config with
  layouts_initial = { "textbox" }
end

screen textbox {
  textbox {
    box { image }
    slot
  }
}

style box {
  image = ui_box
  @showing(action) { image = ui_box:shape.action }
}

scene start
  Line zero.
  The door opens.
end
`;

const LINE_ZERO = STORY.split("\n").indexOf("  Line zero.");

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
};

const drawn = (messages: any[]) =>
  messages
    .filter((m) => m?.method === "assets/draw")
    .flatMap((m) => m.params.pictures.map((p: any) => ({ target: p.target, name: p.content.imageNames, distance: p.distance })));

describe("drawing ahead the pictures a style selects through a condition (#3418)", () => {
  it("lists the @showing picture of a style whose element is on screen, on the element's target, one beat ahead", async () => {
    const h = createHarness(STORY, LINE_ZERO, { assets: ASSETS, beforeConnect: playing });
    await h.ready;
    h.reset();
    h.game.module.assets.onBeatSettled();
    expect(drawn(h.messages)).toContainEqual({ target: "box", name: "ui_box:shape.action", distance: 1 });
  });

  it("lists the @showing picture while previewing", async () => {
    const h = createHarness(STORY, LINE_ZERO, { assets: ASSETS });
    await h.ready;
    h.reset();
    h.game.module.assets.onBeatSettled();
    expect(drawn(h.messages)).toContainEqual({ target: "box", name: "ui_box:shape.action", distance: 1 });
  });
});
