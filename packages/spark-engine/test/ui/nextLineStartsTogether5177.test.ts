import { afterEach, describe, expect, test, vi } from "vitest";
import { BatchElementsMessage } from "../../src/game/modules/ui/classes/messages/BatchElementsMessage";
import { CreateElementMessage } from "../../src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../src/game/modules/ui/classes/messages/DestroyElementMessage";
import { ShowingMessage } from "../../src/game/modules/ui/classes/messages/ShowingMessage";
import { UpdateElementMessage } from "../../src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../src/game/modules/ui/classes/messages/WriteTextMessage";
import { PassingLines } from "../../src/game/modules/ui/compose/PassingLines";
import { TimedPage } from "./harness/timedPage";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const INTRO = { uri: "inmemory:///intro.webm", type: "video", name: "intro", ext: "webm", src: "/file:/proj/intro.webm?v=1" };

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.default"><path d="M0,0 L10,10Z" fill="#000"/></g>
<g data-name="shape.action"><path d="M10,10 L90,90Z" fill="#000"/></g>
</svg>`;

interface StoryOptions {
  before?: string;
  swap?: string;
  holdAssets?: boolean;
  holdPresence?: boolean;
}

const source = (lines: string, { before = "", swap = "" }: StoryOptions) => `override config.ui {
  layouts_initial = { "main" }
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

define image.dusk {
  src = "https://example.com/dusk.png"
}

define image.dawn {
  src = "https://example.com/dawn.png"
}

replace layout stage {
  backdrop { image }
  portrait { image }
}

replace layout main {
  caption {
    content #kind=dialogue #clear { text }
    content.narrated #kind=action #clear { text }
  }
}

layout phone {
  handset { text "Phone" }
}

layout poster {
  box { image }
}

define style.box {
  image = "ui_box"
  (@showing(dialogue)) { image = "ui_box:shape.action" }
}

layout menu {
  page ${swap} {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

scene start
  ${before}
  First.
${lines
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
end
`;

const PHONE = "[[open phone using fade over 1s]]";

const withBuiltInTextbox = (lines: string, styles = "") => `define font.fancy {
  src = "https://example.com/fancy.woff2"
}

define image.dusk {
  src = "https://example.com/dusk.png"
}

layout phone {
  handset { text "Phone" }
}

layout letter {
  page { text "Letter" }
}

define style.letter {
  font_family = "fancy"
}
${styles}

scene start
  First.
${lines
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
end
`;

afterEach(() => {
  vi.restoreAllMocks();
});

const LONG = "Many words that take their time.";

const CAST_STORY = `override config.ui {
  layouts_initial = { "main", "stage" }
}

define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

override style.stage {
  (>> actor) {
    opacity = 1
    transition = "opacity 0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout main {
  backdrop { image }
}

replace layout stage {
  cast #swap=wait {
    template.actor { content #kind=dialogue #clear { text } }
  }
}

layout phone {
  handset { text "Phone" }
}

scene start
  MIA:
    First.
  ${PHONE}
  SAM:
    Words.
end
`;

class LinePage {
  protected constructor(
    readonly page: TimedPage,
    protected _from = 0,
  ) {}

  static async open(lines: string, options: StoryOptions = {}): Promise<LinePage> {
    return LinePage.play(source(lines, options), options);
  }

  static async play(story: string, options: StoryOptions = {}): Promise<LinePage> {
    const page = await TimedPage.open(story, {
      assets: [INTRO, { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as never,
      holdAssets: options.holdAssets,
      holdPresence: options.holdPresence,
    });
    await page.runTo("First.");
    await page.run(1000);
    expect(page.finished).toBe(true);
    return new LinePage(page);
  }

  async click(): Promise<void> {
    this._from = this.page.h.messages.length;
    await this.page.click();
  }

  get messages(): any[] {
    return this.page.h.messages.slice(this._from);
  }

  get batches(): any[] {
    return this.messages.filter((message) => message?.method === "ui/batch" && message.params.beat !== undefined);
  }

  batchWith(part: string): any {
    const batch = this.batches.find(({ params }) => JSON.stringify(params.messages).includes(part));
    expect(batch, `${part} in ${this.batches.length} batches`).toBeDefined();
    return batch;
  }

  sent(part: string): boolean {
    return this.batches.some(({ params }) => JSON.stringify(params.messages).includes(part));
  }

  motion(name: string) {
    const motion = this.page.motions.findLast(({ names }) => names.includes(name));
    expect(motion, name).toBeDefined();
    return motion!;
  }

  get layouts(): string[] {
    const ui = this.page.h.game.module.ui as any;
    return ["menu", "home", "settings", "phone"].filter((name) => ui.findIds(name).length === 1);
  }

  writesTo(place: string, from = this._from): [boolean, string[]][] {
    return wire(this.page.h.messages.slice(from)).flatMap(({ method, params }) =>
      method === "ui/write-image" && params.target === place ? [[params.instant, params.instructions.map(({ control }: any) => control)]] : [],
    );
  }

  settledPictures(): string[] {
    return wire(this.messages).flatMap(({ method, params }) => (method === "ui/write-image" && params.settles ? [params.target] : []));
  }

  failLoads(): number {
    const loads = this.messages.filter(({ method }) => method === "assets/load");
    for (const { id, method } of loads) {
      this.page.h.game.connection.receive({ jsonrpc: "2.0", id, method, result: { loaded: [], failed: ["image:dusk"], pinned: [] } } as never);
    }
    return loads.length;
  }
}

describe("a line with only directives starts together with the line after it (#5177)", () => {
  test.each([
    ["an open", PHONE, "fadein", ""],
    ["a close", "[[close menu using fade over 1s]]", "fadeout", "[[open menu]]"],
    ["an open and a picture on one line", `${PHONE} [[show backdrop dusk with shake over 1s]]`, "dusk.png", ""],
    ["two in a row", `[[open menu]]\n${PHONE}`, "fadein", ""],
  ])("%s goes to the page in the same batch as the words", async (_, lines, moves, before) => {
    const line = await LinePage.open(`${lines}\nWords.`, { before });
    await line.click();
    await line.page.run(200);
    const batch = line.batchWith("Words.");
    expect(line.batchWith(moves)).toBe(batch);
    expect(line.batches.filter(({ params }) => params.time !== undefined)).toEqual([batch]);
  });

  test("the next line is on screen in the step that showed the directives", async () => {
    const line = await LinePage.open(`[[open menu]]\n${PHONE}\nWords.`);
    await line.click();
    expect(line.page.line).toBe("Words.");
    expect(line.batches).toEqual([line.batchWith("Words.")]);
  });

  test("the motion, the words and the sound of the next line start at one time", async () => {
    const line = await LinePage.open(`${PHONE}\nWords. ((play sound beep))`);
    const sounds = line.page.sounds.length;
    await line.click();
    await line.page.run(300);
    const { start, cut } = line.motion("fadein");
    expect(line.page.typedAt("Words.") ?? line.page.typedAt("Words. ")).toBe(start);
    expect(line.page.sounds[sounds]).toBe(start);
    expect(cut).toBeUndefined();
  });

  test("a picture the next line shows is not drawn over by the one its style named", async () => {
    const line = await LinePage.open("[[open poster]]\n[[show box dawn]] Words.");
    await line.click();
    await line.page.run(200);
    const { params } = line.batchWith("dawn.png");
    expect(line.batchWith("Words.").params).toBe(params);
    expect(params.openingPictures ?? []).toEqual([]);
  });

  test("a picture only its style names is still drawn with the next line", async () => {
    const line = await LinePage.open("[[open poster]]\nWords.");
    await line.click();
    const { params } = line.batchWith("Words.");
    expect(JSON.stringify(params.openingPictures)).toContain("ui_box");
  });

  test("the changes stay in the order the lines are written", async () => {
    const line = await LinePage.open(
      "[[show backdrop dusk]]\n[[show backdrop dawn]]\n[[open menu to settings using fade over 1s]]\n[[open menu to home using fade over 1s]]\nWords.",
    );
    await line.click();
    await line.page.run(3000);
    const pictures = wire(line.batches)
      .filter(({ method, params }) => method === "ui/write-image" && params.target === "backdrop")
      .flatMap(({ params }) => params.instructions.flatMap(({ content }: any) => content?.imageNames ?? []));
    expect(pictures).toEqual(["dusk", "dawn"]);
    expect(line.layouts).toEqual(["menu", "home"]);
  });

  test("one click finishes the directives' motion and the words", async () => {
    const line = await LinePage.open(`${PHONE}\n${LONG}\nNext.`);
    await line.click();
    await line.page.run(200);
    expect(line.page.finished).toBe(false);
    expect(line.page.moving("fadein")).toHaveLength(1);
    await line.page.click();
    await line.page.run(20);
    expect(line.page.moving("fadein")).toEqual([]);
    expect(line.page.line).toBe(LONG);
    expect(line.page.finished).toBe(true);
    await line.page.click();
    await line.page.run(50);
    expect(line.page.line).toBe("Next.");
  });

  test("a step back reaches the next line, the directives and the line before them, each with its own screen", async () => {
    const line = await LinePage.open(`${PHONE}\nWords.\nNext.`);
    await line.click();
    await line.page.run(3000);
    await line.page.click();
    await line.page.run(1000);
    expect(line.page.line).toBe("Next.");
    const reached: [string, string[]][] = [];
    for (let back = 0; back < 3; back += 1) {
      await line.page.h.game.rollBack("beat");
      await line.page.run(50);
      reached.push([line.page.line, line.layouts]);
    }
    expect(reached).toEqual([
      ["Words.", ["phone"]],
      ["open phone", ["phone"]],
      ["First.", []],
    ]);
  });

  test("a save made while the motion plays is the save made once it has ended", async () => {
    const line = await LinePage.open(`${PHONE}\nWords.\nNext.`);
    await line.click();
    await line.page.run(500);
    expect(line.page.moving("fadein")).toHaveLength(1);
    const saved = JSON.parse(line.page.h.game.save());
    await line.page.run(3000);
    expect(line.page.line).toBe("Words.");
    expect(saved).toEqual(JSON.parse(line.page.h.game.save()));
  });

  test("directives with no line after them go to the page at once", async () => {
    const line = await LinePage.open(`${PHONE}\nfin`);
    await line.click();
    expect(line.sent("fadein")).toBe(true);
    await line.page.run(1500);
    expect(line.motion("fadein").cut).toBeUndefined();
  });

  test("a story that never leaves its directives keeps running one step at a time", async () => {
    const line = await LinePage.open("while true do\n  [[open phone]]\n  [[close phone]]\nend");
    await line.click();
    const first = line.messages.length;
    await line.page.run(20);
    expect(line.messages.length).toBeGreaterThan(first);
    expect(line.page.h.game.ending).toBeFalsy();
  });
});

describe("with the built-in text box, whose mark shows that a line waits for a click (#5177)", () => {
  const LETTER = "[[open letter using fade over 1s]]";

  const marksShown = (line: LinePage) =>
    wire(line.messages)
      .flatMap(({ method, params }) => (method === "ui/presence" ? params.effects : []))
      .filter(({ presence, element }: any) => presence === "show" && element.includes("continuemark"));

  test("directives start together with the words", async () => {
    const line = await LinePage.play(withBuiltInTextbox(`${PHONE}\nWords.`));
    await line.click();
    await line.page.run(20);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
    expect(marksShown(line)).toEqual([]);
  });

  test.each([
    ["the speaker who spoke before", "ALICE:\n  Before."],
    ["another speaker", "Before."],
  ])("directives do not wait for words of %s that come after a pause", async (_, before) => {
    const line = await LinePage.play(withBuiltInTextbox(`${before}\n${PHONE}\nALICE:\n  <wait=3> Words.`));
    await line.click();
    await line.page.runTo("Before.");
    await line.page.run(1000);
    const from = line.page.now;
    await line.click();
    await line.page.run(100);
    expect(line.batchWith("fadein")).not.toBe(line.batchWith("ALICE"));
    expect(line.batchWith("fadein").params.time).toBeLessThan(from + 100);
  });

  const mountedLate = async (next: string): Promise<LinePage> => {
    const line = await LinePage.play(withBuiltInTextbox(`${LETTER}\n${next}`), { holdAssets: true });
    await line.click();
    await line.page.run(50);
    expect(line.sent("fadein")).toBe(false);
    line.page.h.releaseAssets();
    await flushMicrotasks(30);
    return line;
  };

  test("directives whose layout takes longer to open than the lead time still start together with the words", async () => {
    const line = await mountedLate("Words.");
    expect(marksShown(line)).toEqual([]);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
    expect(line.batchWith("fadein").params.time).toBeGreaterThan(line.page.now);
  });

  test.each([
    ["an ending screen", "fin"],
    ["no ending screen", ""],
  ])("directives at the end of the story go to the page before the story ends, with %s", async (_, last) => {
    const line = await LinePage.play(withBuiltInTextbox(`${PHONE}\n${last}`));
    await line.click();
    await line.page.run(1500);
    const batch = line.batchWith("e-layouts-0-phone-0");
    expect(JSON.stringify(batch)).toContain("fadein");
    expect(JSON.stringify(batch)).not.toContain("ending");
    const ended = line.messages.findIndex(({ method }) => method === "game/finished");
    expect(ended).toBeGreaterThan(line.messages.indexOf(batch));
  });

  test("directives go to the page before a breakpoint stops the story ahead of the next line", async () => {
    const story = withBuiltInTextbox(`${PHONE}\n~ x = 1\nWords.`, "store x = 0");
    const line = await LinePage.play(story);
    const { game } = line.page.h;
    const file = Object.keys(game.program.scripts)[0]!;
    game.setBreakpoints([{ file, line: story.split("\n").findIndex((each) => each.includes("~ x = 1")) }]);
    await line.click();
    await line.page.run(200);
    const stopped = line.messages.findIndex(({ method }) => method === "game/hitBreakpoint");
    expect(stopped).toBeGreaterThan(line.messages.indexOf(line.batchWith("fadein")));
  });

  test("a mark that has finished leaving does not send the directives while they wait for the files of the next line", async () => {
    const fades = `
override style.textbox {
  (> continuemark) {
    (@initial) { opacity = 0 }
    (@show) { transition = "opacity 0.2s linear" }
    (@hide) {
      opacity = 0
      transition = "opacity 2s linear"
    }
  }
}`;
    const line = await LinePage.play(withBuiltInTextbox(`On. >>\n${PHONE}\n[[show backdrop dusk]] Words.`, fades), { holdAssets: true, holdPresence: true });
    line.page.h.releasePresence();
    await flushMicrotasks(30);
    await line.click();
    await line.page.run(1000);
    expect(line.page.h.game.module.ui.passing).toBe(true);
    const from = line.messages.length;
    line.page.h.releasePresence();
    await flushMicrotasks(30);
    const gone = wire(line.messages.slice(from)).filter(({ method, params }) => method === "ui/update" && params.element.includes("continuemark"));
    expect(gone.at(-1)?.params.attributes).toEqual({ "data-presence": "initial" });
    expect(line.sent("fadein")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(100);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
  });

  test("directives whose layout takes longer to open than the lead time still wait for the files of the next line", async () => {
    const line = await mountedLate("[[show backdrop dusk]] Words.");
    await line.page.run(500);
    expect(line.sent("fadein")).toBe(false);
    expect(marksShown(line)).toEqual([]);
    line.page.h.releaseAssets();
    await line.page.run(100);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
  });
});

describe("what keeps its own start (#5177)", () => {
  test.each([
    ["words that come after a pause", "<wait=1> Words."],
    ["a sound, and words that come after a pause", "((play sound beep)) <wait=1> Words."],
    ["a picture and words that both come after a pause", "<wait=1> [[show backdrop dusk]] Words."],
  ])("the directives do not wait for %s", async (_, next) => {
    const line = await LinePage.open(`${PHONE}\n${next}`);
    const from = line.page.now;
    await line.click();
    await line.page.run(100);
    expect(line.batchWith("fadein")).not.toBe(line.batchWith("Words."));
    expect(line.batchWith("fadein").params.time).toBeLessThan(from + 100);
    await line.page.run(2000);
    expect((line.page.typedAt("Words.") ?? line.page.typedAt(" Words."))! - line.motion("fadein").start).toBeGreaterThanOrEqual(1000);
  });

  test.each([
    ["the words", "[[close phone using fade over 1s]]\nWords.", "fadeout", []],
    ["the line that opens it again", "[[close phone using fade over 1s]]\n[[open phone]]\nWords.", "fadeout", ["phone"]],
  ])("what one line opens and the next closes is on the page before it leaves, together with %s", async (_, lines, leaves, layouts) => {
    const line = await LinePage.open(`[[open phone]]\n${lines}`);
    await line.click();
    await line.page.run(200);
    const leaving = line.batchWith(leaves);
    expect(line.batchWith("Words.")).toBe(leaving);
    const { element } = wire([leaving]).find(({ method, params }) => method === "ui/animate" && params.effects[0].lifts)!.params.effects[0];
    const made = line.batches.find((batch) => wire([batch]).some(({ method, params }) => method === "ui/create" && params.element === element));
    expect(line.batches.indexOf(made)).toBeGreaterThanOrEqual(0);
    expect(line.batches.indexOf(made)).toBeLessThan(line.batches.indexOf(leaving));
    await line.page.run(3000);
    expect(line.layouts).toEqual(layouts);
  });

  test.each([
    ["a cutscene", "[[play intro]]\nWords."],
    ["a `load`", "[[load start]]\nWords."],
    ["the end of the story", "fin"],
  ])("the files of the directives are let go when %s follows", async (_, next) => {
    const line = await LinePage.open(`${PHONE}\n${next}`);
    const { assets } = line.page.h.game.module;
    const displayed = vi.spyOn(assets, "onBeatDisplayed");
    const settled = vi.spyOn(assets, "onBeatSettled");
    await line.click();
    expect(displayed).toHaveBeenCalled();
    expect(settled).toHaveBeenCalled();
  });

  test.each([
    ["a motion the line waits for", "[[open phone using fade over 1s wait]]\nWords.", 1000],
    ["a pause", `${PHONE} <wait=0.5>\nWords.`, 500],
  ])("the next line comes after %s", async (_, lines, hold) => {
    const line = await LinePage.open(lines);
    await line.click();
    expect(line.sent("fadein")).toBe(true);
    expect(line.sent("Words.")).toBe(false);
    await line.page.runTo("Words.");
    await line.page.run(100);
    expect(line.page.typedAt("Words.")! - line.motion("fadein").start).toBeGreaterThanOrEqual(hold);
  });

  test.each([
    ["a `load` after it", `${PHONE}\n[[load start]]\nWords.`],
    ["a cutscene after it", `${PHONE}\n[[play intro]]\nWords.`],
    ["a sound on its own line", `${PHONE} ((play sound beep))\nWords.`],
  ])("with %s, the directives go to the page at once and without the words", async (_, lines) => {
    const line = await LinePage.open(lines);
    await line.click();
    expect(line.sent("fadein")).toBe(true);
    expect(line.sent("Words.")).toBe(false);
  });
});

describe("a line with only directives that turns a page with `#swap=wait` (#5206)", () => {
  const TURN = "[[open menu to settings using fade over 1s]]";
  const WAITS = { before: "[[open menu to home]]", swap: "#swap=wait" };

  const timed = (line: LinePage) => line.batches.filter(({ params }) => params.time !== undefined);

  const turnsAndEnters = async (line: LinePage) => {
    const { start, end } = line.motion("fadeout");
    expect(line.page.moving("fadein")).toEqual([]);
    await line.page.run(1500);
    const arrival = line.motion("fadein");
    expect(arrival.start).toBeGreaterThanOrEqual(end);
    await line.page.run(1500);
    expect(arrival.cut).toBeUndefined();
    expect(line.layouts).toEqual(["menu", "settings"]);
    return start;
  };

  test("the page that leaves and the words start together in one batch, and the new page comes in once the old one is gone", async () => {
    const line = await LinePage.open(`${TURN}\nWords.`, WAITS);
    await line.click();
    const batch = line.batchWith("fadeout");
    expect(batch).toBe(line.batchWith("Words."));
    expect(timed(line)).toEqual([batch]);
    const start = await turnsAndEnters(line);
    expect(line.page.typedAt("Words.")).toBe(start);
  });

  test("nothing more goes to the page while the old page leaves", async () => {
    const line = await LinePage.open(`${TURN}\n[[show backdrop dusk]] Words.`, WAITS);
    await line.click();
    await line.page.run(20);
    const { end } = line.motion("fadeout");
    const sent = line.batches.length;
    await line.page.run(end - line.page.now - 50);
    expect(line.page.moving("fadeout")).toHaveLength(1);
    expect(line.batches.slice(sent)).toEqual([]);
  });

  test("a turn on the line with the words starts together with the directives before it", async () => {
    const line = await LinePage.open(`${PHONE}\n${TURN} Words.`, WAITS);
    await line.click();
    expect(timed(line)).toEqual([line.batchWith("fadeout")]);
    expect(line.motion("fadein").start).toBe(line.motion("fadeout").start);
    expect(line.page.typedAt("Words.")).toBe(line.motion("fadeout").start);
    await line.page.run(3000);
    expect(line.layouts).toEqual(["menu", "settings", "phone"]);
  });

  test("words inside what waits start once it comes in, on a line that starts together with the directives before it", async () => {
    const line = await LinePage.play(CAST_STORY, { holdPresence: true });
    line.page.h.releasePresence();
    await line.page.run(500);
    await line.click();
    const batch = line.batchWith("fadein");
    expect(timed(line)).toEqual([batch]);
    expect(JSON.stringify(batch.params.messages)).toContain('"presence":"hide"');
    const shown = () => wire(line.messages).filter(({ method, params }) => method === "ui/presence" && params.effects.some(({ presence }: any) => presence === "show"));
    await line.page.run(300);
    expect(shown()).toEqual([]);
    const gone = line.page.now;
    line.page.h.releasePresence();
    await line.page.run(20);
    expect(shown().length).toBeGreaterThan(0);
    for (let left = 20; left > 0 && !line.page.finished; left -= 1) {
      line.page.h.releasePresence();
      await line.page.run(100);
    }
    expect(line.page.typedAt("Words.")).toBeGreaterThanOrEqual(gone);
    expect(line.page.line).toBe("Words.");
    expect(line.page.finished).toBe(true);
  });

  test("a turn there and back before the words leaves the first page on screen", async () => {
    const line = await LinePage.open(`${TURN}\n[[open menu to home using fade over 1s]]\nWords.`, WAITS);
    await line.click();
    expect(timed(line)).toEqual([line.batchWith("Words.")]);
    await line.page.run(4000);
    expect(line.layouts).toEqual(["menu", "home"]);
    expect(line.page.finished).toBe(true);
  });

  test("the turn waits for the files of the next line", async () => {
    const line = await LinePage.open(`${TURN}\n[[show backdrop dusk]] Words.`, { ...WAITS, holdAssets: true });
    await line.click();
    await line.page.run(500);
    expect(line.page.h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(line.sent("fadeout")).toBe(false);
    const from = line.page.now;
    line.page.h.releaseAssets();
    await flushMicrotasks(30);
    await line.page.run(100);
    expect(line.batchWith("fadeout")).toBe(line.batchWith("Words."));
    expect(await turnsAndEnters(line)).toBeGreaterThanOrEqual(from);
  });

  test("one click finishes the turn and the words", async () => {
    const line = await LinePage.open(`${TURN}\n${LONG}\nNext.`, WAITS);
    await line.click();
    await line.page.run(200);
    expect(line.page.moving("fadeout")).toHaveLength(1);
    await line.page.click();
    await line.page.run(20);
    expect([...line.page.moving("fadeout"), ...line.page.moving("fadein")]).toEqual([]);
    expect(line.layouts).toEqual(["menu", "settings"]);
    expect(line.page.line).toBe(LONG);
    expect(line.page.finished).toBe(true);
  });

  test("a step back during the turn shows each line with its own page", async () => {
    const line = await LinePage.open(`${TURN}\nWords.`, WAITS);
    await line.click();
    await line.page.run(200);
    const reached: [string, string[]][] = [];
    for (let back = 0; back < 2; back += 1) {
      await line.page.h.game.rollBack("beat");
      await line.page.run(50);
      reached.push([line.page.line, line.layouts]);
    }
    expect(reached).toEqual([
      ["open menu settings", ["menu", "settings"]],
      ["First.", ["menu", "home"]],
    ]);
  });

  test("directives reached while the page of an earlier line is leaving do not wait for the files of the next line", async () => {
    const line = await LinePage.open(`${TURN} <wait=0.1>\n${PHONE}\n[[show backdrop dusk]] Words.`, { ...WAITS, holdAssets: true });
    await line.click();
    await line.page.run(200);
    expect(line.page.h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(line.page.moving("fadeout")).toHaveLength(1);
    expect(line.page.moving("fadein")).toHaveLength(1);
    expect(line.batchWith("fadeout")).not.toBe(line.batchWith("fadein"));
    expect(line.sent("Words.")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(3000);
    expect(line.layouts).toEqual(["menu", "settings", "phone"]);
    expect(line.page.line).toBe("Words.");
  });

  test("directives that close what the turn's line opened do not wait for the files of the next line once the turn has been sent", async () => {
    const lines = [`${TURN} [[open phone]]`, "[[close phone using fade over 1s]]", "[[show backdrop dusk]] Words."];
    const line = await LinePage.open(lines.join("\n"), { ...WAITS, holdAssets: true });
    await line.click();
    await line.page.run(200);
    expect(line.page.h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(line.page.h.game.module.ui.passing).toBe(false);
    expect(timed(line)).toHaveLength(2);
    expect(line.page.moving("fadeout")).toHaveLength(2);
    expect(line.sent("Words.")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(3000);
    expect(line.layouts).toEqual(["menu", "settings"]);
    expect(line.page.line).toBe("Words.");
  });
});

describe("the files of the next line (#5177)", () => {
  const waiting = async () => {
    const line = await LinePage.open(`${PHONE}\n[[show backdrop dusk]] Words.\nNext.`, { holdAssets: true });
    await line.click();
    await line.page.run(500);
    expect(line.page.h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(line.sent("fadein")).toBe(false);
    return line;
  };

  const startsTogether = async (line: LinePage, from: number) => {
    await flushMicrotasks(30);
    await line.page.run(100);
    const { start } = line.motion("fadein");
    expect(start).toBeGreaterThanOrEqual(from);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
    expect(line.page.typedAt("Words.")).toBe(start);
    expect(line.page.line).toBe("Words.");
  };

  test("the directives wait with the line until they are loaded, and both start together", async () => {
    const line = await waiting();
    const from = line.page.now;
    line.page.h.releaseAssets();
    await startsTogether(line, from);
  });

  test("a file that cannot be loaded lets both start", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const line = await waiting();
    const from = line.page.now;
    expect(line.failLoads()).toBeGreaterThan(0);
    await startsTogether(line, from);
  });

  test("the limit on a line's wait for its files lets both start", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const line = await waiting();
    const from = line.page.now;
    line.page.h.flushTimers();
    await startsTogether(line, from);
  });

  test("a click during the wait does what it does for a line that waits for its own files", async () => {
    const alone = await LinePage.open("[[show backdrop dusk]] Words.\nNext.", { holdAssets: true });
    await alone.click();
    await alone.page.run(500);
    const together = await waiting();
    for (const line of [alone, together]) {
      await line.page.click();
      await line.page.run(100);
      expect(line.page.line).toBe("Words.");
      expect(line.sent("Words.")).toBe(false);
      line.page.h.releaseAssets();
      await line.page.run(50);
      expect(line.sent("Words.")).toBe(true);
      expect(line.page.finished).toBe(false);
    }
    expect(together.page.moving("fadein")).toHaveLength(1);
  });

  test("a picture of the directives starts once the wait is over, and a click then finishes its motion", async () => {
    const line = await LinePage.open(`${PHONE} [[show backdrop dawn with shake over 1s]]\n[[show portrait dusk]] ${LONG}`, { holdAssets: true });
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(3000);
    expect(line.page.line).toBe(LONG);
    expect(line.sent("dawn.png")).toBe(false);
    const from = line.page.now;
    line.page.h.releaseAssets();
    await line.page.run(200);
    const { params } = line.batchWith("dawn.png");
    expect(params.time).toBeGreaterThanOrEqual(from);
    const times = params.messages.filter((message: any) => message.method === "ui/write-image").flatMap((message: any) => message.params.time ?? []);
    expect(new Set(times)).toEqual(new Set([params.time]));
    await line.page.click();
    const settled = wire(line.messages).filter((message) => message.method === "ui/write-image" && message.params.settles);
    expect(JSON.stringify(settled)).toContain("dawn.png");
  });

  test("a save made during the wait opens on the next line with what the directives opened", async () => {
    const line = await waiting();
    const { game } = line.page.h;
    const saved = game.saveHere()!.data;
    line.page.h.releaseAssets();
    await line.page.run(3000);
    await line.click();
    await line.page.run(1000);
    expect(line.page.line).toBe("Next.");
    game.reset();
    expect(game.loadToResume(saved)).toBe(true);
    game.start();
    await line.page.run(500);
    expect(line.page.line).toBe("Words.");
    expect(line.layouts).toEqual(["phone"]);
  });

  test("a restart during the wait forgets the directives", async () => {
    const line = await waiting();
    const { game } = line.page.h;
    game.reset();
    game.start();
    await line.page.run(500);
    expect(line.page.line).toBe("First.");
    expect(line.sent("fadein")).toBe(false);
  });

  test("a page that connects during the wait leaves no answer outstanding", async () => {
    const line = await waiting();
    const pending = () => Object.keys((line.page.h.game.connection as any)._outgoingRequestResolveCallbacks);
    const sent = wire(line.page.h.messages).map(({ id }) => id);
    const asked = pending().filter((id) => !sent.includes(id));
    expect(asked.length).toBeGreaterThan(0);
    void line.page.h.reconnect();
    await flushMicrotasks(30);
    expect(asked.filter((id) => pending().includes(id))).toEqual([]);
  });

  test("a debugger's step during the wait sends the directives", async () => {
    const line = await waiting();
    line.page.h.game.step("over");
    await line.page.run(50);
    expect(line.sent("fadein")).toBe(true);
  });

  const WAITS = "[[show backdrop dusk]] Words.";

  test.each([
    ["words that come after a pause", `<wait=1> ${WAITS}`, (line: LinePage) => line.page.h.releaseAssets()],
    ["a line that closes what they opened", `[[close phone using fade over 1s]] ${WAITS}`, (line: LinePage) => line.page.h.releaseAssets()],
    ["another change", WAITS, (line: LinePage) => line.page.h.game.module.ui.style.update("narrated", { opacity: "0.9" })],
    ["a debugger's step", WAITS, (line: LinePage) => line.page.h.game.step("over")],
  ])("directives that go alone after the wait, for %s, start when they go and not when they were kept", async (_, next, goes) => {
    const line = await LinePage.open(`${PHONE} [[show backdrop dawn with shake over 1s]]\n${next}`, { holdAssets: true });
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(1500);
    expect(line.sent("fadein")).toBe(false);
    const from = line.page.now;
    goes(line);
    await flushMicrotasks(30);
    await line.page.run(20);
    const { params } = line.batchWith("fadein");
    expect(params.time).toBeGreaterThanOrEqual(from);
    const times = wire([{ method: "ui/batch", params }]).flatMap(({ params: { time, instant } }) => (time === undefined || instant ? [] : [time]));
    expect(times.length).toBeGreaterThan(0);
    expect(new Set(times)).toEqual(new Set([params.time]));
    expect(line.motion("fadein").start).toBe(params.time);
  });

  const sentAlone = async (show: string, words = LONG, last = "Next."): Promise<LinePage> => {
    const line = await LinePage.open(`${PHONE} [[${show}]]\n[[show portrait dusk]] ${words}\n${last}`, { holdAssets: true });
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(1500);
    line.page.h.game.module.ui.style.update("narrated", { opacity: "0.9" });
    await flushMicrotasks(30);
    expect(line.sent("dawn.png")).toBe(true);
    line.page.h.releaseAssets();
    await line.page.run(700);
    expect(line.page.line).toBe(words);
    return line;
  };

  test("a click finishes the motion of a picture that went alone during the wait", async () => {
    const line = await sentAlone("show backdrop dawn with shake over 1s");
    await line.page.click();
    expect(line.settledPictures()).toEqual(["backdrop", "portrait"]);
  });

  test("a picture that went alone during the wait is taken back by a hide that comes before its delay is over", async () => {
    const line = await sentAlone("show backdrop dawn after 1s", "Words.", "[[hide backdrop]] Next.");
    expect(line.page.finished).toBe(true);
    const from = line.page.h.messages.length;
    await line.page.click();
    await line.page.run(50);
    expect(line.page.line).toBe("Next.");
    expect(line.writesTo("backdrop", from)).toEqual([
      [true, []],
      [false, ["hide"]],
    ]);
  });

  test("a picture with a delay is taken back by a hide in the line that kept it waiting", async () => {
    const line = await LinePage.open("[[open phone]] [[show backdrop dawn after 1s]]\n[[hide backdrop]] [[show portrait dusk]] Words.", { holdAssets: true });
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(1500);
    expect(line.sent("dawn.png")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(50);
    expect(line.batchWith("dawn.png")).toBe(line.batchWith("Words."));
    expect(line.writesTo("backdrop")).toEqual([
      [false, ["show"]],
      [true, []],
      [false, ["hide"]],
    ]);
  });

  test("a picture whose line went ahead of the wait is not finished again once it has ended", async () => {
    const line = await LinePage.open(`[[open phone]] [[show backdrop dawn with shake over 1s]]\n[[close phone using fade over 1s]]\n[[show portrait dusk]] ${LONG}`, { holdAssets: true });
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(1500);
    expect(line.sent("dawn.png")).toBe(true);
    expect(line.sent("fadeout")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(50);
    expect(line.batchWith("fadeout")).toBe(line.batchWith("Many"));
    await line.page.click();
    expect(line.settledPictures()).toEqual(["portrait"]);
  });

  test("what has left the screen during the wait is removed at once, and the directives still wait for the line", async () => {
    const line = await LinePage.open(`[[close menu using fade over 2s]]\nOn.\n${PHONE}\n[[show backdrop dusk]] Words.`, { before: "[[open menu]]", holdAssets: true });
    await line.click();
    await line.page.run(1000);
    expect(line.page.moving("fadeout")).toHaveLength(1);
    await line.click();
    await line.page.run(1500);
    expect(wire(line.messages).filter(({ method }) => method === "ui/destroy").map(({ params }) => params.element)).toEqual([expect.stringContaining("menu")]);
    expect(line.sent("fadein")).toBe(false);
    line.page.h.releaseAssets();
    await line.page.run(100);
    expect(line.batchWith("fadein")).toBe(line.batchWith("Words."));
    expect(line.layouts).toEqual(["phone"]);
  });

  test("another change made during the wait is not held back, and comes after the directives", async () => {
    const line = await waiting();
    line.page.h.game.module.ui.style.update("narrated", { opacity: "0.9" });
    await flushMicrotasks(30);
    const sent = JSON.stringify(wire(line.messages));
    expect(sent).toContain("0.9");
    expect(sent.indexOf("fadein")).toBeGreaterThanOrEqual(0);
    expect(sent.indexOf("fadein")).toBeLessThan(sent.indexOf("0.9"));
  });

  test("a step back during the wait sends the directives as part of what it leaves", async () => {
    const line = await waiting();
    const { epoch } = line.page.h.game.connection;
    await line.page.h.game.rollBack("beat");
    await line.page.run(50);
    expect(line.page.h.game.connection.epoch).toBeGreaterThan(epoch);
    expect(line.batchWith("fadein").epoch).toBe(epoch);
  });

  test("a step back during the wait shows the lines before it", async () => {
    const line = await waiting();
    const reached: [string, string[]][] = [];
    for (let back = 0; back < 2; back += 1) {
      await line.page.h.game.rollBack("beat");
      await line.page.run(50);
      reached.push([line.page.line, line.layouts]);
    }
    expect(reached).toEqual([
      ["open phone", ["phone"]],
      ["First.", []],
    ]);
  });

  test("a save loaded during the wait sends the directives before it", async () => {
    const line = await waiting();
    const { game } = line.page.h;
    expect(game.load(game.saveHere()!.data)).toBe(true);
    expect(line.sent("fadein")).toBe(true);
  });

  test.each([
    ["moved on by itself", (line: LinePage) => line.page.h.game.continue()],
    ["been destroyed", (line: LinePage) => line.page.h.game.destroy()],
  ])("a story that has just %s is not moved on by the line before", async (_, act) => {
    const line = await LinePage.open(`${PHONE}\n[[show backdrop dusk]] Words.\nNext.`, { holdAssets: true });
    const { game } = line.page.h;
    const { lines } = (game.module.ui as any).composer;
    expect(lines).toBeDefined();
    const moves = vi.spyOn(game, "autoAdvancedToContinue");
    const send = lines.sendLine.bind(lines);
    const sending = vi.spyOn(lines, "sendLine").mockImplementation((...sent: unknown[]) => {
      sending.mockRestore();
      send(...sent);
      act(line);
    });
    await line.click();
    await flushMicrotasks(30);
    expect(moves).not.toHaveBeenCalled();
  });

  test("a skip during the wait shows the next words with every motion finished", async () => {
    const line = await waiting();
    await line.page.h.game.skipForward("beat");
    await line.page.run(50);
    expect(line.page.line).toBe("Next.");
    expect(line.page.moving("fadein")).toEqual([]);
    expect(line.layouts).toEqual(["phone"]);
  });
});

describe("the files of directives whose next line still waits (#5177)", () => {
  test.each([
    ["a step back", async (line: LinePage) => void (await line.page.h.game.rollBack("beat"))],
    ["a load", async (line: LinePage, saved: any) => void expect(line.page.h.game.load(saved)).toBe(true)],
  ])("are let go by %s", async (_, leave) => {
    const line = await LinePage.open("[[open phone]] [[show backdrop dawn]]\n[[show portrait dusk]] Words.", { holdAssets: true });
    const saved = line.page.h.game.save();
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(200);
    const { pin } = line.messages.find(({ method, params }) => method === "assets/load" && JSON.stringify(params).includes("dawn")).params;
    expect(line.page.h.game.module.ui.passing).toBe(true);
    await leave(line, saved);
    await line.page.run(100);
    expect(line.messages.flatMap(({ method, params }) => (method === "assets/release" ? params.pins : []))).toContain(pin);
  });

  test.each([
    ["a debugger's step", "over"],
    ["a breakpoint ahead of the line after", "continue"],
  ] as const)("are let go by %s, and those of the waiting line are not", async (_, step) => {
    const story = source("[[open phone]] [[show backdrop dawn]]\n[[show portrait dusk]] Words.\n~ x = 1\nNext.", {}).replace("scene start", "store x = 0\n\nscene start");
    const line = await LinePage.play(story, { holdAssets: true });
    const { game } = line.page.h;
    game.setBreakpoints([{ file: Object.keys(game.program.scripts)[0]!, line: story.split("\n").findIndex((each) => each.includes("~ x = 1")) }]);
    await line.click();
    line.page.h.releaseAssets();
    await line.page.run(200);
    const pinOf = (name: string) => line.messages.find(({ method, params }) => method === "assets/load" && JSON.stringify(params).includes(name)).params.pin;
    const released = () => line.messages.flatMap(({ method, params }) => (method === "assets/release" ? params.pins : []));
    expect(game.module.ui.passing).toBe(true);
    game.step(step);
    await flushMicrotasks(30);
    expect(line.sent("fadein") || line.sent("Phone")).toBe(true);
    expect(line.page.line).toBe("Words.");
    expect(released()).toContain(pinOf("dawn"));
    expect(released()).not.toContain(pinOf("dusk"));
    line.page.h.releaseAssets();
    if (game.paused) {
      game.step("continue");
    }
    await line.page.run(1500);
    expect(line.sent("Words.")).toBe(true);
    expect(released()).toContain(pinOf("dusk"));
  });
});

describe("a batch kept while the next line waits (#5177)", () => {
  const kept = (...messages: any[]) => {
    const sent: any[] = [];
    const cancelled: (string | number)[] = [];
    const moved: [string, (string | number)[], number][] = [];
    const now = { starts: 2000 };
    const lines = new PassingLines((message) => sent.push(message), {
      composing: () => false,
      groupsWait: () => false,
      pinned: () => false,
      cancel: (id) => cancelled.push(id),
      startsNow: () => now.starts,
      retime: (requests, time) => moved.push(["pictures", [...requests], time]),
      linesSent: (numbers, time) => moved.push(["lines", [...numbers], time]),
      settledBy: () => undefined,
    });
    lines.sendLine({ beat: 1, time: 1000, messages }, { number: 1, time: 1000, passes: true, asks: [], held: [], motions: [] } as never, false);
    lines.claim();
    expect(lines.releaseUnclaimed()).toBe(false);
    expect(sent).toEqual([]);
    return { lines, sent, cancelled, moved, now };
  };
  const create = (element: string) => CreateElementMessage.type.request({ parent: "e", element, type: "div", name: "box", content: { text: "Phone" } } as never);
  const batch = (...messages: any[]) => BatchElementsMessage.type.notification({ messages });

  test.each([
    ["removes an element whose name begins another's", DestroyElementMessage.type.request({ element: "e-menu-1", retired: true })],
    ["hides an element", UpdateElementMessage.type.request({ element: "e-box-0", style: { display: "none" }, retired: true } as never)],
    ["empties words in a place with a common name", WriteTextMessage.type.request({ target: "content", elements: ["e-main-0"], instructions: [], instant: true, retired: true } as never)],
    ["counts a layout as closed", ShowingMessage.type.notification({ changes: { menu: -1 }, retired: true })],
  ])("does not hold back a change that %s", (_, change) => {
    const { lines, sent } = kept(create("e-menu-10"));
    lines.sendRemovals(batch(change));
    expect(sent).toEqual([batch(change)]);
    expect(lines.passing).toBe(true);
  });

  test("does not wait for words that are added after a pause to the ones shown", () => {
    const { lines, sent } = kept(create("e-menu-0"));
    const write = WriteTextMessage.type.request({ target: "action", shown: 1, instructions: [{ control: "show", text: "Hello." }, { control: "show", text: "Second.", after: 1 }] } as never);
    lines.sendLine({ beat: 2, time: 1500, messages: [write] }, { number: 2, time: 1500, asks: [], held: [], motions: [] } as never, false);
    expect(sent.map(({ params }) => [params.beat, params.time, params.messages.length])).toEqual([
      [1, 1500, 1],
      [2, 1500, 1],
    ]);
  });

  test("goes before a change to something inside what it makes", () => {
    const { lines, sent } = kept(create("e-menu-10"));
    const removal = batch(DestroyElementMessage.type.request({ element: "e-menu-10", retired: true }));
    lines.sendRemovals(removal);
    expect(sent.map(({ params }) => params.messages[0].method)).toEqual(["ui/create", "ui/destroy"]);
  });

  test("moves what the engine recorded for it each time it starts later", () => {
    const made = create("e-menu-0");
    const { lines, sent, moved, now } = kept(made);
    lines.startAt(1500);
    now.starts = 1700;
    lines.send(batch(create("e-menu-1")));
    expect(sent[0].params.time).toBe(1700);
    expect(moved).toEqual([
      ["pictures", [made.id], 1500],
      ["pictures", [made.id], 1700],
      ["lines", [1], 1700],
    ]);
  });

  test("is reported as sent alone when no line took it up", () => {
    const { lines } = kept(create("e-menu-0"));
    lines.sendLine({ messages: [create("e-menu-1")] }, undefined, false);
    expect(lines.releaseAlone()).toBe(true);
  });

  test("leaves no request outstanding when it is dropped, also in a batch within it", () => {
    const [outer, inner] = [create("e-menu-0"), create("e-menu-1")];
    const { lines, cancelled } = kept(outer, batch(inner));
    lines.drop();
    expect(cancelled).toEqual([outer.id, inner.id]);
  });
});
