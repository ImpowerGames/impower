import { describe, expect, test, vi } from "vitest";
import { TimedPage } from "./harness/timedPage";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const INTRO = { uri: "inmemory:///intro.webm", type: "video", name: "intro", ext: "webm", src: "/file:/proj/intro.webm?v=1" };

interface StoryOptions {
  before?: string;
  swap?: string;
  holdAssets?: boolean;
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

const LONG = "Many words that take their time.";

class LinePage {
  protected constructor(
    readonly page: TimedPage,
    protected _from = 0,
  ) {}

  static async open(lines: string, options: StoryOptions = {}): Promise<LinePage> {
    const page = await TimedPage.open(source(lines, options), { assets: [INTRO] as never, holdAssets: options.holdAssets });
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

describe("what keeps its own start (#5177)", () => {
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

  test("a page that waits for the one before it to leave does not share its batch with the words", async () => {
    const line = await LinePage.open("[[open menu to settings using fade over 1s]]\nWords.", { before: "[[open menu to home]]", swap: "#swap=wait" });
    await line.click();
    expect(line.sent("fadeout")).toBe(true);
    await line.page.run(3000);
    expect(line.page.line).toBe("Words.");
    expect(line.batchWith("fadeout")).not.toBe(line.batchWith("Words."));
    expect(line.layouts).toEqual(["menu", "settings"]);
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
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const line = await waiting();
    const from = line.page.now;
    expect(line.failLoads()).toBeGreaterThan(0);
    await startsTogether(line, from);
    warned.mockRestore();
  });

  test("the limit on a line's wait for its files lets both start", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const line = await waiting();
    const from = line.page.now;
    line.page.h.flushTimers();
    await startsTogether(line, from);
    warned.mockRestore();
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
    const line = await LinePage.open(`${PHONE} [[show backdrop dawn with shake over 1s]]\n[[show backdrop dusk]] ${LONG}`, { holdAssets: true });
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

  test("a skip during the wait shows the next words with every motion finished", async () => {
    const line = await waiting();
    await line.page.h.game.skipForward("beat");
    await line.page.run(50);
    expect(line.page.line).toBe("Next.");
    expect(line.page.moving("fadein")).toEqual([]);
    expect(line.layouts).toEqual(["phone"]);
  });
});
