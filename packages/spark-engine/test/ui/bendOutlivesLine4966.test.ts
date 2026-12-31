import { describe, expect, test } from "vitest";
import { styleBendRequests, styleBendsOf } from "./harness/stylePicturePage";
import { TimedPage } from "./harness/timedPage";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const layer = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="rim" d="M0,0 L${wide},0 L${wide},100 L0,100Z" fill="#000"/></g>`;

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${layer("speech default", 100)}${layer("action", 40)}${layer("small", 10)}</svg>`;

const ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as never;

const SPEECH = "ui_box:shape.speech";
const ACTION = "ui_box:shape.action";
const SMALL = "ui_box:shape.small";

const LEAVE = "They leave by the door at the back of the hall.";

const story = (...lines: string[]) => `override config.ui {
  layouts_initial = { }
}

define character.mia {
  name = "MIA"
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.6
  }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

define style.box {
  image = "${SPEECH}"
  (@showing(action)) { image = "${ACTION}" }
  (@speaker(mia)) { image = "${SMALL}" }
}

scene start
  SAM: Hello there.
${lines.map((line) => `  ${line}`).join("\n")}
  SAM: Back again.
end
`;

const OPENS = "[[open textbox to action]]";

class BendingPage {
  protected constructor(
    readonly page: TimedPage,
    readonly box: string,
    protected readonly _from = page.h.messages.length,
  ) {}

  static async open(...lines: string[]): Promise<BendingPage> {
    const page = await TimedPage.open(story(...lines), { assets: ASSETS });
    await page.runTo("Hello there.");
    const [box] = page.h.game.module.ui.findIds("box");
    page.h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: box!, image: SPEECH } } as never);
    await page.run(1000);
    expect(page.finished).toBe(true);
    const bending = new BendingPage(page, box!);
    await page.click();
    return bending;
  }

  protected get sent(): any[] {
    return wire(this.page.h.messages.slice(this._from));
  }

  get bends(): any[] {
    return styleBendRequests(this.sent);
  }

  async report(at: number, image: string): Promise<void> {
    const { bend } = styleBendsOf(this.bends[at]);
    this.page.h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: this.box, image, bend, stands: image, drew: true },
    } as never);
    await flushMicrotasks(30);
  }

  async end(at: number): Promise<void> {
    const { id, method } = this.bends[at];
    this.page.h.game.connection.receive({ jsonrpc: "2.0", id, method, result: [this.box] } as never);
    await flushMicrotasks(30);
  }

  get drawn(): { instant: boolean; pictures: string[] }[] {
    return this.sent
      .filter(({ method, params }: any) => method === "ui/write-image" && params.target === "box")
      .map(({ params }: any) => ({
        instant: params.instant === true,
        pictures: params.instructions.flatMap(({ content }: any) => (content ? [content.imageNames] : [])),
      }));
  }

  get asked(): number {
    return this.sent.filter(({ method }: any) => method === "ui/style-images").length;
  }

  get recorded(): string | undefined {
    return this.recordIn((this.page.h.game.module.ui as any)._state);
  }

  recordIn(state: any): string | undefined {
    return state.styleImage?.[this.box]?.shows?.findLast(({ control }: any) => control === "show")?.assets.join(" ");
  }

  get moving(): boolean {
    return (this.page.h.game.module.ui as any).styleImages.bends.moving;
  }
}

const WHOLE = [{ instant: true, pictures: [ACTION] }];

describe("a box's picture goes on bending when its line moves on before the page has reported the bend (#4966)", () => {
  test.each([
    ["the next line", [OPENS, LEAVE]],
    ["the next line after two rows of directives", [OPENS, "[[close menu]]", LEAVE]],
  ])("beside %s, which writes the picture no second time", async (_, lines) => {
    const p = await BendingPage.open(...lines);
    await p.page.runTo(LEAVE);
    expect(p.bends).toHaveLength(1);
    await p.report(0, ACTION);
    expect(p.drawn).toEqual([]);
    expect(p.recorded).toBe(ACTION);
    await p.end(0);
    expect(p.moving).toBe(false);
    expect(p.drawn).toEqual([]);
    expect(p.asked).toBe(0);
  });

  test("beside a line that changes the picture again, whose bend starts from where the first one goes", async () => {
    const p = await BendingPage.open(OPENS, `MIA: ${LEAVE}`);
    await p.page.runTo(LEAVE);
    expect(p.bends).toHaveLength(2);
    const back = styleBendsOf(p.bends[1]).choices[0].writes.filter(({ picture }: any) => picture === SMALL);
    expect(back.map(({ from }: any) => from)).toContain(ACTION);
    await p.report(0, ACTION);
    await p.report(1, SMALL);
    await p.end(0);
    await p.end(1);
    expect(p.drawn).toEqual([]);
    expect(p.recorded).toBe(SMALL);
    expect(p.moving).toBe(false);
  });

  test.each([
    ["after", true],
    ["before", false],
  ])("one click %s the report ends it on the whole picture", async (_, reported) => {
    const p = await BendingPage.open(OPENS, LEAVE);
    await p.page.runTo(LEAVE);
    if (reported) {
      await p.report(0, ACTION);
    }
    await p.page.click();
    if (!reported) {
      expect(p.drawn).toEqual([]);
      await p.report(0, ACTION);
    }
    expect(p.drawn).toEqual(WHOLE);
    expect(p.recorded).toBe(ACTION);
    await p.end(0);
    expect(p.moving).toBe(false);
  });

  test("a click on a line whose bend the page never reports asks which picture stands, and nothing is left bending", async () => {
    const p = await BendingPage.open(OPENS, LEAVE);
    await p.page.runTo(LEAVE);
    await p.page.click();
    await p.end(0);
    expect(p.asked).toBe(1);
    expect(p.moving).toBe(false);
  });

  test("a row that closes the layout of the box ends it, and a late report draws nothing", async () => {
    const p = await BendingPage.open(OPENS, "[[close textbox]]", LEAVE);
    await p.page.runTo(LEAVE);
    expect(p.page.h.game.module.ui.findIds("box")).not.toContain(p.box);
    await p.report(0, ACTION);
    for (const at of p.bends.keys()) {
      await p.end(at);
    }
    expect(p.drawn).toEqual([]);
    expect(p.moving).toBe(false);
  });

  test.each([
    ["loading it", (p: BendingPage, save: string) => p.page.h.game.load(save)],
    ["connecting a page again", (p: BendingPage) => p.page.h.reconnect()],
  ])("a save holds the picture, and %s ends the bend", async (_, returns) => {
    const p = await BendingPage.open(OPENS, LEAVE);
    await p.page.runTo(LEAVE);
    await p.report(0, ACTION);
    expect(p.moving).toBe(true);
    const save = p.page.h.game.save();
    expect(p.recordIn(JSON.parse(save).modules.ui)).toBe(ACTION);
    await returns(p, save);
    expect(p.moving).toBe(false);
  });
});
