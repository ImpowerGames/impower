import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const ASSETS = [
  { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX, src: "/file:/proj/ui_box.svg?v=1" },
] as File[];

const STORY = `override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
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

const boxId = (game: Game): string => {
  const found: string[] = [];
  const visit = (element: any) => {
    if (element.name.split(" ").includes("box")) {
      found.push(element.id);
    }
    element.children.forEach(visit);
  };
  visit((game.module.ui as any)._root);
  if (found.length !== 1) {
    throw new Error(`expected one box, found ${found.length}`);
  }
  return found[0]!;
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

  it("lists the @showing picture a style names by reference, as it lists the quoted name (I-4767)", async () => {
    const written = STORY.replace('"ui_box"', "image.ui_box").replace('"ui_box:shape.action"', "image.ui_box:shape.action");
    const listed = async (story: string) => {
      const h = createHarness(story, LINE_ZERO, { assets: ASSETS, beforeConnect: playing });
      await h.ready;
      h.reset();
      h.game.module.assets.onBeatSettled();
      return drawn(h.messages);
    };
    const pictures = await listed(written);
    expect(pictures).toContainEqual({ target: "box", name: "ui_box:shape.action", distance: 1 });
    expect(pictures).toEqual(await listed(STORY));
  });

  it("lists the @showing picture while previewing", async () => {
    const h = createHarness(STORY, LINE_ZERO, { assets: ASSETS });
    await h.ready;
    h.reset();
    h.game.module.assets.onBeatSettled();
    expect(drawn(h.messages)).toContainEqual({ target: "box", name: "ui_box:shape.action", distance: 1 });
  });

  it("leaves out the picture the element shows, and lists it again once a script write holds the element", async () => {
    const h = createHarness(STORY, LINE_ZERO, { assets: ASSETS, beforeConnect: playing });
    await h.ready;
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: boxId(h.game), image: "ui_box" } } as any);
    await flushMicrotasks(20);
    h.reset();
    h.game.module.assets.onBeatSettled();
    expect(drawn(h.messages).map((p) => p.name)).toEqual(["ui_box:shape.action"]);
    h.game.module.ui.styleImages.holdStyleImages("box");
    h.reset();
    h.game.module.assets.onBeatSettled();
    expect(drawn(h.messages)).toContainEqual({ target: "box", name: "ui_box", distance: 1 });
  });
});
