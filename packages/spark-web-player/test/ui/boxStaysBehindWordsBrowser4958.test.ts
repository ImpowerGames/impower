// @vitest-environment node
import type { Page } from "playwright";
import { describe, expect, test } from "vitest";
import { call, streamPagesBrowser } from "./harness/streamPagesBrowser";

interface Boxed {
  slot?: string;
  action?: string;
  thread?: string;
  content?: string;
  box?: string;
  frame?: string;
  back?: string;
  bubble?: string;
}

const BOXED = ({ slot = "action | thread", action = "", thread = "", content = "", box = "", frame = "", back = "box", bubble = "" }: Boxed) => `define character.mia {
  name = "MIA"
}

replace layout textbox {
  frame {
    ${back}
    slot { ${slot} }
  }
}

replace layout action {
  content.told #clear { text }
}

layout thread {
  stream.messages {
    template.bubble #kind=dialogue #variant=receive { text }
  }
}

define typewriter.receive {
  letter_pause = 0
}

override style.textbox {
  position = "absolute"
  inset = 0
  (>> frame) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "300px"
    height = "200px"
    ${frame}
  }
}

define style.ribbon { position = "absolute" right = "0" bottom = "0" width = "10px" height = "10px" background = "rgb(255, 255, 0)" }

override style.stage { (>> backdrop) { position = "static" } }

define style.box {
  position = "absolute"
  inset = 0
  background_color = "rgb(0, 0, 200)"
  ${box}
}

define style.action {
  (>> told) {
    position = "absolute"
    inset = "auto"
    left = "100px"
    top = "0"
    width = "100px"
    height = "100px"
    padding = "0"
    margin = "0"
    color = "transparent"
    background = "rgb(0, 128, 0)"
    ${content}
  }
}

define style.thread {
  (>> messages) {
    position = "absolute"
    inset = "0"
    ${content}
  }
  (>> bubble) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "150px"
    height = "100px"
    padding = "0"
    margin = "0"
    max_width = "none"
    color = "transparent"
    background = "rgb(255, 0, 0)"
    opacity = 1
    transition = "opacity 2s linear"
    ${bubble}
    (@hide) { opacity = 0 }
  }
}

scene start
  MIA [receive]:
    Are you there

  Nobody answers.
end
`;

const { inPage } = streamPagesBrowser();

const OLD_WORDS = 10;
const BOTH = 125;
const NEW_WORDS = 175;
const BOX_ONLY = 275;

const drawnAt = async (page: Page, lefts: readonly number[]): Promise<number[][]> => {
  const spots = await page.evaluate((lefts) => {
    const box = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
    return lefts.map((left) => ({ x: Math.round(box.left + (left * box.width) / 300), y: Math.round(box.top + (50 * box.width) / 300) }));
  }, lefts);
  const shot = await page.screenshot();
  return page.evaluate(
    async ({ data, spots }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [image.width, image.height];
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return spots.map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
    },
    { data: shot.toString("base64"), spots },
  );
};

const BLUE = [0, 0, 200];
const GREEN = [0, 128, 0];

describe("in Chromium, a box's background stays behind the words in the box while something fades out of it (I-4958)", () => {
  test.each<[string, Boxed]>([
    ["as they are", {}],
    ["with the layout that leaves written first", { slot: "thread | action" }],
    ["with a `z_index` on the box and a higher one on what the layouts hold", { box: "z_index = 1", content: "z_index = 2" }],
    ["with a background on the layout that arrives", { action: 'position = "static" background = "rgb(90, 90, 90)"' }],
    ["with a background on the layout that leaves", { thread: 'position = "static" height = "200px" background = "rgb(90, 90, 90)"' }],
    [
      "in a padded box, with a border and a background on the layout that leaves",
      {
        frame: 'padding = "20px" box_sizing = "border-box"',
        thread: 'position = "static" height = "100px" background = "rgb(90, 90, 90)" border = "10px solid rgb(255, 255, 0)"',
      },
    ],
    [
      "beside a box in a wrapper with no size, with a background on the layout that leaves",
      { back: "backdrop { box }", thread: 'position = "static" height = "200px" background = "rgb(90, 90, 90)"' },
    ],
    ["with `position = static` on both", { action: 'position = "static"', thread: 'position = "static"' }],
  ])("the old words fade out over the box and the new ones show at once, for two layouts in a slot %s", async (_name, boxed) => {
    await inPage(BOXED(boxed), undefined, async (page) => {
      expect(await drawnAt(page, [OLD_WORDS, BOX_ONLY])).toEqual([[255, 0, 0], BLUE]);
      await call(page, "press", [], 1);
      await call(page, "freezeBoth", ".bubble", ".told");
      const [old, both, next, beside] = await drawnAt(page, [OLD_WORDS, BOTH, NEW_WORDS, BOX_ONLY]);
      expect(old![0], "the old words are on screen as they fade").toBeGreaterThan(150);
      expect(old![2]).toBeLessThan(100);
      expect(next, "the new words are on screen").toEqual(GREEN);
      expect(both, "the new words are over the old ones").toEqual(GREEN);
      expect(beside, "the rest of the box is as it was").toEqual(BLUE);
    });
  }, 120_000);

  test.each<[string, Boxed]>([
    ["only its own messages cover", { back: "" }],
    ["only a border is drawn around", { box: 'background_color = "transparent" border = "2px solid rgb(255, 215, 0)"' }],
    ["shows through the box", { box: 'background_color = "rgba(0, 0, 0, 0.1)"' }],
    ["shows through a faint box", { box: 'background_color = "rgb(0, 0, 0)" opacity = 0.1' }],
    ["stands before a backdrop beside something above it", { back: "backdrop { box ribbon }", box: "z_index = -1" }],
  ])("a layout that leaves keeps a background that %s", async (_name, boxed) => {
    const thread = 'position = "static" height = "200px" background = "rgb(90, 90, 90)"';
    const bubble = 'width = "300px" height = "200px" background = "rgba(255, 0, 0, 0.5)"';
    await inPage(BOXED({ ...boxed, thread, bubble }), undefined, async (page) => {
      await call(page, "press", [], 1);
      await call(page, "freezeBoth", ".bubble", ".told");
      const [[, , blue]] = (await drawnAt(page, [OLD_WORDS])) as [number[]];
      expect(blue, "the background is behind the message as it fades").toBeLessThan(100);
      const kept = await page.evaluate(() => getComputedStyle(document.querySelector("#game-ui .thread")!).backgroundColor);
      expect(kept).toBe("rgb(90, 90, 90)");
    });
  }, 120_000);
});
