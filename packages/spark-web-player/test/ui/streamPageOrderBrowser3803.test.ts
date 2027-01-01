// @vitest-environment node
import { describe, expect, test } from "vitest";
import type { Moment } from "./harness/leavingPage";
import {
  BUBBLE,
  BUBBLE_LOOK,
  call,
  goesOnce,
  LONG,
  named,
  near,
  OLD,
  parted,
  press,
  SCROLLED,
  SLOW_LEAVE,
  story,
  streamPagesBrowser,
} from "./harness/streamPagesBrowser";

const { inPage, styles } = streamPagesBrowser();

const TURNS = '(@hide) { opacity = 0, transition_duration = "0.9s, 0.4s" }';

describe("in Chromium, an entry's own `translate` and the moves of its thread go together (#3803)", () => {
  test("in a long thread, an entry still coming in by a slow `translate` never goes back when later lines move it up", async () => {
    const source = story({
      stream: "#stack=bottom",
      pause: "0.2s",
      thread: `transition = "none"
  ${SCROLLED.replace("100px", "250px")}`,
      bubble: `transition_property = "opacity, translate, layout"
  transition_duration = "0.4s, 0.8s, 0.12s"
  (@initial) { opacity = 0, translate = "0 30px" }`,
      first: LONG.map((line) => `mia [in]: <speed=0>${line}`).join("\n") + " >",
      next: ["ten", "eleven", "twelve"].map((line) => `mia [in]: <speed=0>${line}`).join("\n") + " >",
    });
    await inPage(source, "nine", async (page) => {
      const { frames, told } = await press(page, LONG, 1300);
      const places = frames.flatMap(({ next }) => named(next, "ten") ?? []).filter(({ shown }) => shown > 0).map(({ y }) => y);
      expect(places.length, told).toBeGreaterThan(20);
      places.slice(1).forEach((place, i) => expect(place - places[i]!, told).toBeLessThan(1));
    });
  }, 60_000);

  test.each([
    ["with a fade", 'transition = "opacity 0.2s linear, layout 0.4s linear"'],
    ["with a `translate` of its own", 'transition = "opacity 0.2s linear, translate 0.2s linear, layout 0.4s linear"\n  (@initial) { opacity = 0, translate = "0 12px" }'],
  ])("an entry %s after a reply travels from its `#from` element's place once the reply is there", async (_name, bubble) => {
    const source = story({
      stream: "",
      template: "template.bubble.told #kind=dialogue #variant=other #from=draft { text }",
      bubble,
      extra: 'override style.main {\n  (>> draft) {\n    height = "30px"\n    margin_top = "100px"\n  }\n}',
      first: "mia [in]: <speed=0>one\nmia [out]: <speed=0>reply >",
      next: "mia [other]: <speed=0>three >",
    });
    await inPage(source, undefined, async (page) => {
      for (let i = 0; i < 100; i += 1) {
        const { seen } = (await call<Moment[]>(page, "watch", [".draft"], 60)).at(-1)!;
        if (seen[".draft"]!.some(({ text }) => text === "reply")) {
          break;
        }
      }
      await call(page, "settled");
      const moments = await call<Moment[]>(page, "press", [BUBBLE, ".draft"], 1400);
      const told = tell(moments);
      const draft = moments[0]!.seen[".draft"]![0]!;
      const three = moments.flatMap(({ seen }) => seen[BUBBLE]!.filter(({ text, shown }) => text === "three" && shown > 0));
      const reply = moments.findIndex(({ seen }) => seen[BUBBLE]!.some(({ text, shown }) => text === "three" && shown > 0));
      expect(moments[reply]!.seen[BUBBLE]!.find(({ text }) => text === "reply")!.shown, told).toBeGreaterThan(0.95);
      expect(Math.abs(three[0]!.y + three[0]!.height / 2 - (draft.y + draft.height / 2)), told).toBeLessThan(12);
      near(three.at(-1)!.y, 92, told);
      goesOnce(three.map(({ y }) => y), told);
    });
  }, 60_000);
});

const SAM = 'define character.sam {\n  name = "SAM"\n}';

const comes = (moments: readonly Moment[], selector: string, text: string): number =>
  moments.find(({ seen }) => seen[selector]!.some((entry) => entry.text === text && entry.shown > 0))?.at ?? Infinity;

const longest = (moments: readonly Moment[], from: number, to: number): number => to - moments.findLast(({ at }) => at < from)!.at;

const tell = (moments: readonly Moment[]): string =>
  moments.map(({ at, seen }) => `${Math.round(at)} ${JSON.stringify(Object.values(seen).map((entries) => entries.map(({ text, y, shown }) => [text, Math.round(y), shown.toFixed(2)])))}`).join("\n");

test("in Chromium, an entry with a `translate` of its own starts level with its `#from` element (#3803)", async () => {
  const source = story({
    stream: "",
    template: "template.bubble.told #kind=dialogue #variant=other #from=below { text }",
    bubble: 'transition = "opacity 0.2s linear, translate 0.4s linear, layout 0.4s linear"\n  (@initial) { opacity = 0, translate = "0 60px" }',
    extra: 'override style.main {\n  (>> below) {\n    margin_top = "100px"\n  }\n}',
    next: "mia [other]: <speed=0>four >",
  });
  await inPage(source, "three", async (page) => {
    const { frames, told } = await press(page, OLD, 1000);
    const four = frames.flatMap(({ next }) => named(next, "four") ?? []);
    near(four.at(-1)!.y, 138, told);
    expect(Math.abs(four[0]!.y + four[0]!.height / 2 - (frames[0]!.below + 10)), told).toBeLessThan(16);
    goesOnce(four.map(({ y }) => y), told);
  });
}, 60_000);

describe("in Chromium, only the old entries hold a page back (#3803)", () => {
  const quick = 'transition = "opacity 0.2s linear, layout 0.2s linear"';

  test("not a box beside the stream that still changes its size, and the pause counts from the page", async () => {
    const source = story({
      stream: "#replace=run #swap=wait",
      pause: "0.25s",
      beside: 'card { text "Card" }',
      bubble: quick,
      extra: `${SAM}

override style.card {
  height = "40px"
  transition = "layout 0.9s linear"
  (@speaker(sam)) { height = "140px" }
}`,
      next: "sam [in]: <speed=0>four\nsam [in]: <speed=0>five >",
    });
    await inPage(source, "three", async (page) => {
      const moments = await call<Moment[]>(page, "press", [BUBBLE, ".card"], 1300);
      const told = tell(moments);
      const [four, five] = [comes(moments, BUBBLE, "four"), comes(moments, BUBBLE, "five")];
      expect(four, told).toBeGreaterThan(180);
      expect(four, told).toBeLessThan(450);
      expect(five, told).toBeLessThan(Infinity);
      expect(longest(moments, four, five), told).toBeGreaterThan(215);
      expect(moments.find(({ at }) => at >= four)!.seen[".card"]![0]!.height, told).toBeLessThan(110);
      expect(moments.at(-1)!.seen[".card"]![0]!.height, told).toBeCloseTo(140, 0);
    });
  }, 60_000);

  test("not the carried entry of a stream beside it that still moves", async () => {
    const source = story({
      stream: "#replace=run #swap=wait",
      beside: "stream.log #advance=auto #replace=run #carry=1 {\n      template.said #kind=dialogue #variant=in { text }\n    }",
      bubble: quick,
      extra: `override style.main {
  (>> log) {
    display = "flex"
    flex_direction = "column"
  }
  (>> said) {
    height = "30px"
    transition = "opacity 0.2s linear, layout 0.9s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

`,
      next: "mia [in]: <speed=0>four >",
    });
    await inPage(source, "three", async (page) => {
      const moments = await call<Moment[]>(page, "press", [BUBBLE, ".said"], 1300);
      const told = tell(moments);
      const four = comes(moments, BUBBLE, "four");
      expect(four, told).toBeGreaterThan(180);
      expect(four, told).toBeLessThan(450);
      const placed = moments.map(({ seen }) => seen[".said"]!.find(({ text }) => text === "three")!.y);
      expect(placed[moments.findIndex(({ at }) => at >= four)]! - placed.at(-1)!, told).toBeGreaterThan(10);
    });
  }, 60_000);
});

test("in Chromium, a stream with `#clear` and `#swap=wait` keeps its size until its entries are gone, and starts empty after (#3803)", async () => {
  const source = story({ stream: "#clear #swap=wait", bubble: SLOW_LEAVE, next: "They look up. >\nmia [in]: <speed=0>four >" });
  await inPage(source, "three", async (page) => {
    const { frames, told } = await press(page, OLD, 1500);
    const { before, turning, after } = parted(frames, told);
    turning.forEach(({ height, below }) => {
      near(height, before.height, told);
      near(below, before.below, told);
    });
    near(after.at(-1)!.height, 0, told);
    expect(after.at(-1)!.old, told).toEqual([]);
    const next = await press(page, OLD, 700);
    expect(next.frames.at(-1)!.next.map(({ text, shown }) => [text, shown]), next.told).toEqual([["four", 1]]);
  });
}, 60_000);

describe("in Chromium, words that do not wait for their box start with their entry (#3803)", () => {
  test("in a page that waits, typed text begins when the entry comes, not while the old page leaves", async () => {
    const look = {
      stream: "#replace=run #swap=wait",
      bubble: SLOW_LEAVE,
      extra: 'override typewriter.dialogue {\n  letter_pause = 0.08\n  start_after = "nothing"\n}',
      next: "mia [in]: ABCDEFGHIJKLMNOPQRST >",
    };
    await inPage(story(look), "three", async (page) => {
      await call(page, "press", [BUBBLE], 0);
      const typed = () =>
        page.evaluate(() => {
          const entry = Array.from(document.querySelectorAll<HTMLElement>("#game-ui .thread .bubble")).find(
            (el) => !el.closest("[data-leaving]") && el.textContent!.startsWith("ABC") && Number(getComputedStyle(el).opacity) > 0 && getComputedStyle(el).visibility === "visible",
          );
          const letters = Array.from(entry?.querySelectorAll("span") ?? []).filter((el) => el.textContent!.length === 1);
          return entry && [letters.length, letters.filter((el) => Number(getComputedStyle(el).opacity) > 0.5 && getComputedStyle(el).visibility === "visible").length];
        });
      let first: number[] | undefined;
      for (let i = 0; i < 200 && !first; i += 1) {
        await call(page, "watch", [BUBBLE], 16);
        first = await typed();
      }
      expect(first![0]).toBe(20);
      expect(first![1]).toBeLessThan(5);
      await call(page, "watch", [BUBBLE], 2200);
      expect(await typed()).toEqual([20, 20]);
    });
  }, 60_000);
});

describe("in Chromium, a stream that keeps to its end while old entries leave (#3803)", () => {
  test("follows an entry that grows in the moment the reader turns the wheel", async () => {
    const look = {
      stream: "#replace=run #stack=bottom",
      thread: SCROLLED,
      bubble: SLOW_LEAVE,
      next: LONG.slice(3, 7).map((line) => `mia [in]: <speed=0>${line} >>`).join("\n") + "\nmia [in]: <speed=0>eight >",
    };
    await inPage(story(look), "three", async (page) => {
      await call(page, "press", [BUBBLE], 250);
      const left = () =>
        page.evaluate(() => {
          const thread = document.querySelector<HTMLElement>("#game-ui .thread")!;
          return [thread.querySelectorAll("[data-leaving]").length, thread.scrollHeight - thread.clientHeight - thread.scrollTop];
        });
      expect(await left()).toEqual([3, 0]);
      await page.evaluate(() => {
        const thread = document.querySelector<HTMLElement>("#game-ui .thread")!;
        const last = Array.from(thread.querySelectorAll<HTMLElement>(".bubble:not([data-leaving])")).at(-1)!;
        last.style.height = "90px";
        thread.dispatchEvent(new WheelEvent("wheel", { deltaY: 1 }));
      });
      expect(await left()).toEqual([3, 0]);
    });
  }, 60_000);
});

describe("in Chromium, words outside a stream whose page waits start with the line (#3803)", () => {
  test.each([
    ["a box that changes its size", "echo { content #kind=dialogue #clear { text } }", ".echo"],
    ["a stream that does not wait", "stream.log #advance=auto {\n      template.told #kind=dialogue #variant=in { text }\n    }", ".log .told:last-child"],
  ])("in %s", async (_name, beside, place) => {
    const look = {
      stream: "#replace=run #swap=wait",
      bubble: SLOW_LEAVE,
      beside,
      extra: 'override style.main {\n  (>> echo) {\n    position = "static"\n    transition = "layout 0.1s linear"\n  }\n  (>> told) {\n    position = "static"\n    transition = "opacity 0.1s linear, layout 0.1s linear"\n  }\n}\n\noverride typewriter.dialogue {\n  letter_pause = 0.03\n}',
      next: "mia [in]: ABCDEFGHIJKLMNOPQRST\n",
    };
    await inPage(story(look), "three", async (page) => {
      await call(page, "press", [BUBBLE], 0);
      const typed = () =>
        page.evaluate((where) => {
          const lettersOf = (selector: string) =>
            Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector} span`)).filter(
              (el) => !el.closest("[data-leaving]") && /^[A-T]$/.test(el.textContent!) && el.childElementCount === 0 && Number(getComputedStyle(el).opacity) > 0.5 && getComputedStyle(el).visibility === "visible",
            ).length;
          return { outside: lettersOf(where), inside: lettersOf(".thread .bubble"), leaving: document.querySelectorAll("#game-ui .thread [data-leaving]").length };
        }, place);
      const frames: Awaited<ReturnType<typeof typed>>[] = [];
      for (let i = 0; i < 80 && (frames.at(-1)?.inside ?? 0) < 20; i += 1) {
        await call(page, "watch", [BUBBLE], 16);
        frames.push(await typed());
      }
      const told = JSON.stringify(frames);
      expect(Math.max(...frames.filter(({ leaving }) => leaving > 0).map(({ outside }) => outside)), told).toBeGreaterThan(3);
      expect(frames.every(({ outside }, i) => outside >= (frames[i - 1]?.outside ?? 0)), told).toBe(true);
      expect(frames.filter(({ leaving }) => leaving > 0).every(({ inside }) => inside === 0), told).toBe(true);
      expect(frames.at(-1), told).toMatchObject({ outside: 20, inside: 20 });
    });
  }, 60_000);
});

describe("in Chromium, a click, a save, a step back and the preview around a turn (#3803)", () => {
  test("a click finishes the turn of a line that went on by itself", async () => {
    const look = {
      stream: "#swap=wait",
      bubble: '(@hide) { opacity = 0, transition_duration = "0.9s, 0.4s" }',
      first: "mia [in]: <speed=0>one >",
      next: "[[clear main]] <speed=0>They look up. >>\nmia [in]: <speed=0>three >",
    };
    await inPage(story(look), "one", async (page) => {
      const leaving = (await call<Moment[]>(page, "press", [BUBBLE], 150)).at(-1)!;
      expect(leaving.seen[BUBBLE]!.some(({ text, leaving }) => text === "one" && leaving)).toBe(true);
      const clicked = (await call<Moment[]>(page, "press", [BUBBLE], 150)).at(-1)!;
      expect(clicked.seen[BUBBLE]!.map(({ text, leaving }) => [text, leaving])).toEqual([["three", false]]);
      expect(clicked.seen[BUBBLE]![0]!.shown).toBeGreaterThan(0);
    });
  }, 60_000);

  test("a click during the turn of a line that went on by itself does not skip the line after it", async () => {
    const look = {
      stream: "#swap=wait",
      bubble: '(@hide) { opacity = 0, transition_duration = "0.9s, 0.4s" }',
      first: "mia [in]: <speed=0>one >",
      next: "[[clear main]] <speed=0>They look up. >>\nmia [in]: <speed=0>three >\nmia [in]: <speed=0>four >",
    };
    await inPage(story(look), "one", async (page) => {
      await call(page, "press", [BUBBLE], 150);
      const texts = async () => (await call<Moment[]>(page, "press", [BUBBLE], 200)).at(-1)!.seen[BUBBLE]!.map(({ text }) => text);
      expect(await texts()).toEqual(["three"]);
      expect(await texts()).toEqual(["three", "four"]);
    });
  }, 60_000);

  test("while two lines in a row turn their pages, each click ends one page and skips no line", async () => {
    const look = {
      stream: "#swap=wait",
      beside: "side",
      extra: `layout side {
  stream.aside #advance=auto #swap=wait {
    template.bubble #kind=dialogue #variant=other { text }
  }
}

define style.side {
  (>> bubble) {
    ${BUBBLE_LOOK}
    ${TURNS}
  }
}`,
      bubble: TURNS,
      first: "[[open side]]\nmia [other]: <speed=0>two >>\nmia [in]: <speed=0>one >",
      next: "[[clear side]] <speed=0>They look up. >>\n[[clear main]] mia [in]: <speed=0>three >\nmia [in]: <speed=0>four >",
    };
    await inPage(story(look), "one", async (page) => {
      const click = async () => {
        const { seen } = (await call<Moment[]>(page, "press", [".aside .bubble", BUBBLE], 150)).at(-1)!;
        return [seen[".aside .bubble"]!, seen[BUBBLE]!].map((entries) => entries.filter(({ shown }) => shown > 0).map(({ text, leaving }) => [text, leaving]));
      };
      expect(await click()).toEqual([[["two", true]], [["one", false]]]);
      expect(await click()).toEqual([[], [["one", true]]]);
      expect(await click()).toEqual([[], [["three", false]]]);
    });
  }, 60_000);

  test("a click during the turn of a line before a choice finishes it, and the choices come", async () => {
    const look = {
      stream: "#swap=wait",
      extra: "replace layout choices {\n  options {\n    choice.0 #clear { text }\n    choice.1 #clear { text }\n  }\n}",
      bubble: '(@hide) { opacity = 0, transition_duration = "0.9s, 0.4s" }',
      first: "mia [in]: <speed=0>one >",
      next: "[[clear main]] <speed=0>They look up. >>\nchoose\n  + [Stay.]\n    mia [in]: <speed=0>stayed >\n  + [Go.]\n    mia [in]: <speed=0>went >\nend",
    };
    await inPage(story(look), "one", async (page) => {
      const turning = await call<Moment[]>(page, "press", [BUBBLE, ".choice"], 150);
      expect(turning.at(-1)!.seen[".choice"]).toEqual([]);
      const moments = await call<Moment[]>(page, "press", [BUBBLE, ".choice"], 300);
      const { seen } = moments.at(-1)!;
      expect(seen[BUBBLE], tell(moments)).toEqual([]);
      expect(seen[".choice"]!.map(({ text, shown }) => [text, shown]), tell(moments)).toEqual([["Stay.", 1], ["Go.", 1]]);
    });
  }, 60_000);

  test("after a line that went on by itself, the next line's pause counts from when it is there", async () => {
    const look = {
      stream: "#swap=wait",
      pause: "0.3s",
      bubble: '(@hide) { opacity = 0, transition_duration = "0.7s, 0.4s" }',
      first: "mia [in]: <speed=0>one >",
      next: "[[clear main]] <speed=0>They look up. >>\nmia [in]: <speed=0>three\nmia [in]: <speed=0>four >",
    };
    await inPage(story(look), "one", async (page) => {
      const moments = await call<Moment[]>(page, "press", [BUBBLE], 1600);
      const told = tell(moments);
      expect(comes(moments, BUBBLE, "three"), told).toBeGreaterThan(650);
      expect(comes(moments, BUBBLE, "four"), told).toBeLessThan(Infinity);
      expect(longest(moments, comes(moments, BUBBLE, "three"), comes(moments, BUBBLE, "four")), told).toBeGreaterThan(265);
    });
  }, 60_000);

  const settledPage = (frame: Moment) => frame.seen[BUBBLE]!.map(({ text, y, shown, leaving }) => [text, Math.round(y), shown, leaving]);

  test.each([
    ["together", "#replace=run", 200],
    ["waiting, while the old page leaves", "#replace=run #swap=wait", 200],
    ["waiting, while the new page arrives", "#replace=run #swap=wait", 600],
  ])("%s: a click shows the page the run ends on, and a save loads as that page", async (_name, stream, ms) => {
    const source = story({ stream });
    await inPage(source, "three", async (page) => {
      await press(page, OLD, ms);
      const saved = await call<string>(page, "save");
      const clicked = await call<Moment[]>(page, "press", [BUBBLE], 150);
      expect(settledPage(clicked.at(-1)!)).toEqual([["four", 0, 1, false], ["five", 46, 1, false]]);
      await call(page, "loadSave", source, styles(), BUBBLE, saved);
      const loaded = await call<Moment[]>(page, "watch", [BUBBLE], 700);
      for (const frame of loaded) {
        expect(frame.seen[BUBBLE]!.filter(({ text, leaving }) => leaving || OLD.includes(text))).toEqual([]);
      }
      expect(loaded.at(-1)!.seen[BUBBLE]![0]).toMatchObject({ text: "four", shown: 1 });
    });
  }, 60_000);

  test.each(["#replace=run #swap=wait"])("with %s the preview and a step back show the settled page", async (stream) => {
    const source = story({ stream });
    const lineOf = (text: string) => source.split("\n").findIndex((line) => line.endsWith(text));
    await inPage(source, "three", async (page) => {
      await press(page, OLD, 1500);
      await call(page, "stepBack", BUBBLE);
      const [back] = await call<Moment[]>(page, "watch", [BUBBLE], 1);
      expect(back!.seen[BUBBLE]!.filter(({ text, shown, leaving }) => leaving || (shown > 0 && !OLD.includes(text)))).toEqual([]);
    });
    await inPage(
      source,
      undefined,
      async (page) => {
        const seen = async (line: string) => {
          await call(page, "preview", lineOf(line), BUBBLE);
          const [frame] = await call<Moment[]>(page, "watch", [BUBBLE], 1);
          return frame!.seen[BUBBLE]!.filter(({ shown }) => shown > 0).map(({ text, y, leaving }) => [text, Math.round(y), leaving]);
        };
        expect(await seen("three >")).toEqual([["three", 0, false]]);
        expect(await seen("four")).toEqual([["four", 0, false]]);
      },
      false,
    );
  }, 60_000);
});
