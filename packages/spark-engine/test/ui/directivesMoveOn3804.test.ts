import { describe, expect, test } from "vitest";
import { storyWays } from "./harness/storyWays";
import { tick } from "./harness/reactiveDrivers";
import { answer, clickOn, entryIds, phone, playUntil, settleAll, shown } from "./harness/streamPages";
import { atRest, destroyed } from "./harness/swapStage";
import { TimedPage } from "./harness/timedPage";
import { wire } from "./harness/wireMessages";

const NAMED = `override config.ui {
  layouts_initial = { "main" }
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

define image.dusk {
  src = "https://example.com/dusk.png"
}

override typewriter.dialogue {
  suffix = "!"
}

define animation.forever {
  keyframes { { opacity = "1" }, { opacity = "0.5" } }
  timing { duration = "1s", iterations = "infinite" }
}
`;

const source = (lines: string, swap = "") => `${NAMED}
replace layout stage {
  backdrop { image }
}
replace layout main {
  sign { text }
  caption {
    content #kind=dialogue #clear {
      speakername { text }
      text
    }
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
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const SOON = 60;

const INTRO = { uri: "inmemory:///intro.webm", type: "video", name: "intro", ext: "webm", src: "/file:/proj/intro.webm?v=1" };

const open = (lines: string, swap = "", transitions = true) => TimedPage.open(source(lines, swap), { transitions, assets: [INTRO] as never });

describe("a line with only directives moves on at once (#3804)", () => {
  test.each([
    ["an open", "[[open phone using fade over 0.4s]]", ""],
    ["an open inside another layout", "[[open menu]]\n[[open menu to settings using fade over 0.4s]]", ""],
    ["an open inside a layout whose pages take turns", "[[open menu]]\n[[open menu to settings using fade over 0.4s]]", "#swap=wait"],
    ["a close", "[[open menu]]\n[[close menu using fade over 0.4s]]", ""],
  ])("%s", async (_, lines, swap) => {
    const page = await open(`${lines}\nWords.`, swap);
    await page.runTo("Words.");
    expect(page.now).toBeLessThanOrEqual(5 * SOON);
    await page.run(1500);
    const [moved] = page.motions.filter(({ names }) => names.some((name) => name.startsWith("fade")));
    expect(moved!.end - moved!.start).toBe(400);
    expect(page.at("Words.")).toBeLessThan(moved!.end);
    expect(page.motions.filter(({ cut }) => cut !== undefined)).toEqual([]);
    expect(page.typedAt("Words.")!).toBeLessThan(moved!.end);
  });
});

describe("`wait` holds until its motion has ended (#3804)", () => {
  test.each([
    ["an open", "[[open phone using fade over 0.4s wait]]", "", 400],
    ["both halves at the same time", "[[open menu]]\n[[open menu to settings using fade over 2s wait]]", "", 2000],
    ["one half after the other", "[[open menu]]\n[[open menu to settings using fade over 2s wait]]", "#swap=wait", 4000],
    ["a `with` that starts late", "[[open phone using fade over 0.4s with shake after 0.5s over 0.3s wait]]", "", 800],
    ["nothing to play", "[[open menu]]\n[[open menu wait]]", "", 0],
    ["a motion without an end", "[[open phone using fade over 0.4s with forever wait]]", "", 400],
  ])("at the end of a line with no words, for %s", async (_, lines, swap, hold) => {
    for (const transitions of [true, false]) {
      const page = await open(`${lines}\nWords.`, swap, transitions);
      const waiting = lines.split("\n").length - 1;
      await page.runTo("Words.");
      const began = page.turns[waiting]!.at;
      expect(page.now - began).toBeGreaterThanOrEqual(hold);
      expect(page.now - began).toBeLessThanOrEqual(hold + 2 * SOON);
    }
  });

  test("before the words it holds the words, and a sound with them", async () => {
    const page = await open("[[open menu]]\n[[close menu using fade over 1s wait]] Words. >>\nNext.");
    await page.runTo("Next.");
    const [left] = page.motions.filter(({ names }) => names.includes("fadeout"));
    expect(page.typedAt("Words.")!).toBeGreaterThanOrEqual(left!.end);
    expect(page.typedAt("Words.")!).toBeLessThanOrEqual(left!.end + SOON);
    expect(page.sounds.at(0)).toBe(page.typedAt("Words."));
  });

  test("after the words it holds the end of the line, and the words type at once", async () => {
    const page = await open("[[open menu]]\nWords. [[close menu using fade over 1s wait]] >>\nNext.");
    await page.runTo("Next.");
    const [left] = page.motions.filter(({ names }) => names.includes("fadeout"));
    expect(page.typedAt("Words. ") ?? page.typedAt("Words.")).toBeLessThanOrEqual(left!.start + SOON);
    expect(page.now).toBeGreaterThanOrEqual(left!.end);
    expect(page.now).toBeLessThanOrEqual(left!.end + SOON);
  });

  test("between two words it holds them both", async () => {
    const page = await open("[[open menu]]\nBefore [[close menu using fade over 1s wait]] after. >>\nNext.");
    await page.runTo("Next.");
    const [left] = page.motions.filter(({ names }) => names.includes("fadeout"));
    const typed = page.h.startedTexts().find(({ text }) => text.startsWith("Before"));
    expect(typed!.at).toBeGreaterThanOrEqual(left!.end);
  });

  test.each([
    ["a sound", "Words. [[open phone using fade over 1s wait]] ((play sound beep))"],
    ["a picture", "Words. [[open phone using fade over 1s wait]] [[show backdrop dusk]]"],
    ["a pause", "Words. [[open phone using fade over 1s wait]] <wait=0.3>"],
    ["a text of another element", "Words. [[open phone using fade over 1s wait]] (write sign Closed)"],
    ["the mark its typewriter puts after the words", "ANNA: Words. [[open phone using fade over 1s wait]]"],
  ])("after the words it holds neither them nor their sound, with %s after it", async (_, line) => {
    for (const transitions of [true, false]) {
      const page = await open(`${line} >>\nNext.`, "", transitions);
      await page.runTo("Next.");
      const typed = page.h.startedTexts().find(({ text }) => text.startsWith("Words."))!.at;
      expect(typed).toBeLessThanOrEqual(SOON);
      expect(page.sounds.at(0)).toBe(typed);
      expect(page.now).toBeGreaterThanOrEqual(1000);
      expect(page.now).toBeLessThanOrEqual(1300);
    }
  });

  test("on a line with no words it holds the sound after it", async () => {
    for (const transitions of [true, false]) {
      const page = await open("[[open phone using fade over 1s wait]] ((play sound beep))", "", transitions);
      await page.run(1500);
      expect(page.sounds).toHaveLength(1);
      expect(page.sounds[0]).toBeGreaterThanOrEqual(1000);
      expect(page.sounds[0]).toBeLessThanOrEqual(1000 + SOON);
    }
  });

  test("before the words of a named speaker it holds the words and not the name", async () => {
    for (const transitions of [true, false]) {
      const page = await open("ANNA: [[open phone using fade over 1s wait]] Words. >>\nNext.", "", transitions);
      await page.runTo("Next.");
      expect(page.typedAt("ANNA")!).toBeLessThanOrEqual(SOON);
      expect(page.typedAt("Words.!")!).toBeGreaterThanOrEqual(1000);
      expect(page.typedAt("Words.!")!).toBeLessThanOrEqual(1000 + SOON);
    }
  });

  test("before the words that go on in a box it holds them, and the page is told that the game starts them", async () => {
    const page = await TimedPage.open(
      source("Abso.. >\n.. [[open phone using fade over 1s wait]] lutely. >>\nNext.").replace("scene start", "override style.main {\n  (>> narrated) {\n    transition = \"height 0.2s\"\n  }\n}\n\nscene start"),
    );
    await page.run(500);
    await page.click();
    await page.runTo("Next.");
    const [fade] = page.motions.filter(({ names }) => names.includes("fadein"));
    const asked = wire(page.h.messages)
      .filter((message: any) => message?.method === "ui/start-words")
      .flatMap(({ params }: any) => params.texts)
      .filter(({ elements, told }: any) => elements.length > 0 && told);
    expect(asked).toHaveLength(1);
    expect(page.h.startedTexts().findLast(({ text }) => text.includes("lutely"))!.at).toBeGreaterThanOrEqual(fade!.end);
  });

  test.each([
    ["before a menu it holds the options", "[[open phone using fade over 1s wait]]\nchoose", "Go", 1000, 1100],
    ["after a line's words it holds none of the options that follow them", "choose\nWords. [[open phone using fade over 1s wait]]", "Go", 100, 300],
    ["on an option after a line's words it holds none of them", "choose\nWords.", "[[open phone using fade over 1s wait]] Go", 100, 300],
  ])("%s", async (_, line, option, from, to) => {
    for (const transitions of [true, false]) {
      const page = await open(`${line}\n+ [${option}]\n  Went.\n+ [Stay]\n  Stayed.\nend`, "", transitions);
      await page.run(1500);
      const options = page.h.startedTexts().filter(({ text }) => /Go|Stay/.test(text));
      expect(options).toHaveLength(2);
      for (const { at } of options) {
        expect(at).toBeGreaterThanOrEqual(from);
        expect(at).toBeLessThanOrEqual(to);
      }
      expect(page.sounds.at(0)).toBe(page.typedAt("Words. ") ?? page.typedAt("Words."));
    }
  });

  test.each([
    ["one that waits beside a longer one that does not", "[[open phone using fade over 0.4s wait]] [[close menu using fade over 3s]]", undefined, 3000],
    ["two that wait", "[[open phone using fade over 1s wait]] [[close menu using fade over 1s wait]]", undefined, 1000],
    ["one that waits beside a longer one, before words", "[[open phone using fade over 0.4s wait]] [[close menu using fade over 3s]] Words.", 3000, 3170],
    ["two that wait, before words", "[[open phone using fade over 1s wait]] [[close menu using fade over 1s wait]] Words.", 1000, 1170],
    ["one before the words and a longer one after them", "[[open phone using fade over 0.4s wait]] Words. [[close menu using fade over 3s wait]]", 3175, 3350],
    ["one after the words and a longer one that does not wait", "Words. [[close menu using fade over 0.1s wait]] [[open phone using fade over 1s]]", 0, 1175],
    ["one between two words", "Before [[close menu using fade over 1s wait]] after.", 1175, 1500],
  ])("a line holds once, for the longest motion it plays: %s", async (_, line, words, hold) => {
    for (const transitions of [true, false]) {
      const page = await open(`[[open menu]]\n${line}${words === undefined ? "" : " >>"}\nNext.`, "", transitions);
      await page.runTo("Next.");
      const began = page.turns[1]!.at;
      if (words !== undefined) {
        const typed = page.h.startedTexts().find(({ text }) => /Words|Before/.test(text))!.at - began;
        expect(typed).toBeGreaterThanOrEqual(words);
        expect(typed).toBeLessThanOrEqual(words + SOON);
      }
      expect(page.now - began).toBeGreaterThanOrEqual(hold);
      expect(page.now - began).toBeLessThanOrEqual(hold + SOON);
    }
  });

  test("a click while it holds finishes the motion and does not skip the line", async () => {
    const page = await open("[[open phone using fade over 2s wait]]\nWords.\nNext.");
    await page.run(300);
    expect(page.line).toBe("open phone");
    await page.click();
    expect(page.moving("fadein")).toEqual([]);
    await page.run(1000);
    expect(page.line).toBe("Words.");
  });

  test.each([
    ["a picture", "[[show backdrop dusk]]", 0],
    ["a sound", "((play sound beep))", 0],
    ["a pause", "<wait=0.3>", 300],
    ["a text of another element", "(write sign Closed)", 0],
  ])("a click while it holds %s after it finishes the motion and does not skip the line", async (_, after, left) => {
    const page = await open(`[[open phone using fade over 2s wait]] ${after}\nWords.\nNext.`);
    await page.run(300);
    expect(page.moving("fadein")).toHaveLength(1);
    await page.click();
    expect(page.moving("fadein")).toEqual([]);
    expect(page.line).toBe("open phone");
    const clicked = page.now;
    if (after.startsWith("((")) {
      await page.click();
    }
    await page.runTo("Words.");
    expect(page.now - clicked).toBeGreaterThanOrEqual(left - SOON);
    expect(page.now - clicked).toBeLessThanOrEqual(left + SOON);
    await page.run(1000);
    expect(page.line).toBe("Words.");
  });

  test("a click while it holds the end of a line with words finishes the motion, and the next click moves on", async () => {
    const page = await open("[[open menu]]\nHi. [[close menu using fade over 5s wait]]\nNext.");
    await page.runTo("Hi.");
    await page.run(1500);
    expect(page.finished).toBe(false);
    await page.click();
    await page.run(100);
    expect(page.line).toBe("Hi.");
    expect(page.finished).toBe(true);
    expect(page.moving("fadeout")).toEqual([]);
    await page.click();
    await page.run(100);
    expect(page.line).toBe("Next.");
  });
});

describe("the motion of the lines before (#3804)", () => {
  test("a click while the words type finishes it, and the next click moves on", async () => {
    const page = await open("[[open phone using fade over 3s]]\n[[open menu using fade over 3s]]\nMany words that take their time.\nNext.");
    await page.runTo("Many words that take their time.");
    await page.run(200);
    expect(page.finished).toBe(false);
    expect(page.moving("fadein")).toHaveLength(2);
    await page.click();
    await page.run(50);
    expect(page.moving("fadein")).toEqual([]);
    expect(page.line).toBe("Many words that take their time.");
    expect(page.finished).toBe(true);
    await page.click();
    await page.run(100);
    expect(page.line).toBe("Next.");
  });

  test.each([
    ["a line that picks an option", "choose\n+ [Go]\n  Went.\nend"],
    ["a sound by itself", "((play sound beep))\nWords."],
    ["a picture by itself", "[[show backdrop dusk]]\nWords."],
    ["a cutscene", "[[play intro]]\nWords."],
    ["a `load`", "[[load start]]\nWords."],
  ])("runs to its end beside %s", async (_, lines) => {
    const page = await open(`[[open phone using fade over 0.4s]]\n${lines}`);
    await page.run(1500);
    expect(page.motions.filter(({ cut }) => cut !== undefined)).toEqual([]);
    expect(page.turns.length).toBeGreaterThanOrEqual(2);
    expect(page.turns[1]!.at).toBeLessThanOrEqual(2 * SOON);
  });

  test.each([
    ["while the words after a line without words type", "[[open phone using fade over 3s]]\nWords.\nNext.", "Words.", 100, "Next."],
    ["once the words after a line without words are complete", "[[open phone using fade over 3s]]\nWords.\nNext.", "Words.", 1000, "Next."],
    ["while a `wait` holds a line without words", "[[open phone using fade over 3s wait]]\nWords.\nNext.", "open phone", 300, "Words."],
    ["while a `wait` holds a line's words", "[[open phone using fade over 3s wait]] Words.\nNext.", "Words.", 300, "Next."],
    ["while a `wait` holds the end of a line", "Words. [[open phone using fade over 3s wait]]\nNext.", "Words.", 1000, "Next."],
    ["over a line that would wait", "Words.\n[[open phone using fade over 3s wait]]\nNext.", "Words.", 1000, "Next."],
  ])("a skip %s finishes every motion and shows the next words", async (_, lines, from, after, to) => {
    const page = await open(lines);
    await page.runTo(from);
    await page.run(after);
    await page.h.game.skipForward("beat");
    await page.run(20);
    expect(page.line).toBe(to);
    expect(page.moving("fadein")).toEqual([]);
    expect(page.h.game.module.ui.holding).toBe(false);
    await page.run(300);
    expect(page.line).toBe(to);
    expect(page.finished).toBe(true);
  });

  test("runs to its end after the story has ended", async () => {
    const page = await open("[[open phone using fade over 0.4s]]\nfin");
    await page.run(50);
    expect(page.h.game.ending).toBeTruthy();
    expect(page.moving("fadein").some(({ elements }) => elements.some((id) => id.includes("phone")))).toBe(true);
    await page.run(1500);
    expect(page.motions.filter(({ cut }) => cut !== undefined)).toEqual([]);
    expect((page.h.game.module.ui as any).findIds("phone")).toHaveLength(1);
  });

  test("one click finishes what two lines without words left running, and skips no line", async () => {
    const page = await open("[[open menu]]\n[[open menu to settings using fade over 3s]]\n[[close menu using fade over 3s]]\n[[open phone using fade over 3s wait]]\nWords.\nNext.", "#swap=wait");
    await page.runTo("open phone");
    await page.run(200);
    await page.click();
    await page.run(50);
    expect([...page.moving("fadein"), ...page.moving("fadeout")]).toEqual([]);
    expect(page.line).toBe("Words.");
    expect(atRest(page.h)).toEqual([]);
    const ui = page.h.game.module.ui as any;
    expect([ui.findIds("menu").length, ui.findIds("settings").length, ui.findIds("phone").length]).toEqual([0, 0, 1]);
  });

  test("a step back while it runs, and playing on again, show each line's own screen", async () => {
    const page = await open("First.\n[[open menu to settings using fade over 3s]]\n[[open phone using fade over 3s]]\nWords. [[close phone using fade over 3s]]\nNext.");
    const shown = () => ["menu", "settings", "phone"].map((name) => (page.h.game.module.ui as any).findIds(name).length);
    await page.runTo("First.");
    await page.run(1000);
    await page.click();
    await page.runTo("Words.");
    await page.run(200);
    await page.h.game.rollBack("beat");
    await page.run(200);
    expect(page.moving("fadein")).toEqual([]);
    expect(atRest(page.h)).toEqual([]);
    for (let back = 0; back < 5 && page.line !== "First."; back += 1) {
      await page.h.game.rollBack("beat");
      await page.run(50);
    }
    expect(page.line).toBe("First.");
    expect(shown()).toEqual([0, 0, 0]);
  });

  test("a step back, a loaded save and the preview of the line after a directive show the settled screen", async () => {
    const { played, steppedBack, loaded, resumed, previewed } = storyWays();
    const story = source("[[open menu to home using fade over 2s]]\n[[open phone using fade over 2s]]\nWords.\n[[open menu to settings using fade over 2s]]\n[[close phone using fade over 2s]]\nNext.");
    const shown = (h: Awaited<ReturnType<typeof played>>) => {
      const ui = h.game.module.ui as any;
      return ["menu", "home", "settings", "phone"].filter((name) => ui.findIds(name).length === 1);
    };
    const words = ["menu", "home", "phone"];
    const next = ["menu", "settings"];
    expect(shown(await played(story, "Next."))).toEqual(next);
    expect(shown(await resumed(story, "Next."))).toEqual(next);
    expect(shown(await previewed(story, "Next."))).toEqual(next);
    expect(shown(await steppedBack(story, "Words.", "Next."))).toEqual(words);
    expect(shown(await loaded(story, "Words.", "Next."))).toEqual(words);
    expect(shown(await previewed(story, "Words."))).toEqual(words);
  });

  test("a save made while it runs is the save made after it has ended", async () => {
    const page = await open("[[open menu]]\n[[open menu to settings using fade over 3s]]\n[[open phone using fade over 3s]]\nWords.\nNext.", "#swap=wait");
    await page.runTo("Words.");
    await page.run(1500);
    expect(page.moving("fadein").length).toBeGreaterThan(0);
    const saved = JSON.parse(page.h.game.save());
    await page.run(8000);
    expect(page.moving("fadein")).toEqual([]);
    expect(page.line).toBe("Words.");
    expect(saved).toEqual(JSON.parse(page.h.game.save()));
  });

  test.each(["", "#swap=wait"])("a second change of the same layout while the first still moves leaves only the last one, with `%s`", async (swap) => {
    const page = await open("[[open menu]]\n[[open menu to settings using fade over 0.4s]]\n[[open menu to home using fade over 0.4s]]\n[[close menu using fade over 0.4s]]\n[[close menu]]\n[[open menu to settings using fade over 0.4s]]\nWords.", swap);
    await page.runTo("Words.");
    await page.run(4000);
    const ui = page.h.game.module.ui as any;
    expect(ui.findIds("settings")).toHaveLength(1);
    expect(ui.findIds("home")).toEqual([]);
    expect(ui.findIds("menu")).toHaveLength(1);
  });
});

describe("a `[[clear]]` on a line of its own (#3804)", () => {
  const cleared = async (lines: string) => {
    const h = await playUntil(phone({ stream: "#swap=wait" }, `MIA [receive]: one >\n[[clear phone]]\n${lines}`), "one");
    const [one] = entryIds(h, "one");
    await clickOn(h);
    for (let i = 0; i < 4; i += 1) {
      await tick(h, 0, 20);
    }
    const typed = (inside: boolean) =>
      h.startedTexts().flatMap(({ text, target, elements = [] }) => ([target, ...elements].some((name) => name.includes("bubble")) === inside ? [text] : []));
    return { h, one: one!, typed };
  };

  test("words beside the stream start while the old page leaves", async () => {
    const { h, one, typed } = await cleared("SAM: outside words >\nSAM: later");
    expect(shown(h)).toBe("outside words");
    h.releaseWords();
    expect(typed(false)).toContain("outside words");
    expect(destroyed(h.messages)).not.toContain(one);
    await settleAll(h);
    expect(destroyed(h.messages)).toContain(one);
    expect(atRest(h)).toEqual([]);
  });

  test("what a later line puts into the stream waits until the old page is gone", async () => {
    const { h, one, typed } = await cleared("MIA [receive]: two >\nMIA [receive]: three");
    expect(shown(h)).toBe("two");
    h.releaseWords();
    expect(typed(false)).toContain("two");
    expect(typed(true)).toEqual([]);
    await answer(h, "hide", "incoming");
    expect(destroyed(h.messages)).toContain(one);
    await settleAll(h);
    expect(typed(true)).toEqual(["two"]);
    expect(atRest(h)).toEqual([]);
  });

  test.each(["", "#swap=wait"])("with `wait` the next line starts once the old page is gone, and a click takes it away, on a stream with `%s`", async (stream) => {
    for (const clicks of [false, true]) {
      const h = await playUntil(phone({ stream }, "MIA [receive]: one >\n[[clear phone wait]]\nSAM: outside words >\nSAM: later"), "one");
      const [one] = entryIds(h, "one");
      await clickOn(h);
      await tick(h, 200, 20);
      expect(shown(h)).toBe("");
      expect(destroyed(h.messages)).not.toContain(one);
      if (clicks) {
        await clickOn(h);
      } else {
        await answer(h, "hide", "incoming");
        await settleAll(h);
      }
      h.game.context.system.now = () => 100;
      await tick(h, 0, 20);
      await tick(h, 0, 20);
      expect(shown(h)).toBe("outside words");
      expect(destroyed(h.messages)).toContain(one);
      await settleAll(h);
      expect(atRest(h)).toEqual([]);
    }
  });

  test("one click finishes the page and the words of the line after it", async () => {
    const { h, one } = await cleared("MIA [receive]: two >\nMIA [receive]: three");
    await clickOn(h);
    expect(shown(h)).toBe("two");
    expect(destroyed(h.messages)).toContain(one);
    expect(atRest(h)).toEqual([]);
  });
});
