// @vitest-environment node
import type { Page } from "playwright";
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Entry {
  text: string;
  top: number;
  bottom: number;
  visibility: string;
}

interface Scrolled {
  top: number;
  client: number;
  atEnd: boolean;
  entries: Entry[];
}

const BOX = 240;
const message = (n: number) => `message ${n}`;

interface Options {
  wrapped?: boolean;
  smooth?: boolean;
  heading?: boolean;
  footer?: boolean;
  padding?: number;
  carry?: number;
  below?: boolean;
  boxless?: boolean;
  latestGone?: boolean;
  bareWords?: boolean;
  aside?: number;
  runs?: number[];
}

const script = ({
  wrapped = true,
  smooth = false,
  heading = false,
  footer = false,
  padding = 0,
  carry,
  below = false,
  boxless = false,
  latestGone = false,
  bareWords = false,
  aside,
  runs = [10, 14],
}: Options = {}) => {
  const settings = `#advance=auto #pause=0.6s${carry === undefined ? "" : ` #replace=run #carry=${carry}`}`;
  const template = bareWords
    ? "template.row #kind=dialogue { text }"
    : boxless
      ? "template.row { content.bubble #kind=dialogue { text } }"
      : "template.bubble #kind=dialogue { text }";
  return `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
${
  wrapped
    ? `  thread #height=${BOX}px {${heading ? '\n    chat_title "Chat"' : ""}
    stream.messages ${settings} {
      ${template}
    }${below ? "\n    stream.others #advance=auto #pause=0.6s #stack=bottom { template.bubble #kind=dialogue #variant=aside { text } }" : ""}${aside === undefined ? "" : "\n    stream.asides #advance=auto #pause=0.6s { template.bubble #kind=action { text } }"}${footer ? '\n    notes "Read receipts"' : ""}
  }`
    : `  stream.thread.messages ${settings} #height=${BOX}px {
    ${template}
  }`
}
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"
    padding_bottom = "${padding}px"${smooth ? '\n    scroll_behavior = "smooth"' : ""}
  }
  (>> chat_title) {
    height = "90px"
    flex_shrink = 0
  }
  (>> notes) {
    height = "300px"
    flex_shrink = 0
  }
  (>> messages) {
    gap = "6px"
  }
  (>> row) {
    display = "contents"${boxless && latestGone ? '\n    (@latest) { (>> bubble) { display = "none" } }' : ""}
  }${bareWords ? '\n  (>> messages) {\n    (>> text) { display = "contents" }\n  }' : ""}
  (>> bubble) {${latestGone && !boxless ? '\n    (@latest) { display = "none" }' : ""}
    min_height = "50px"
    flex_shrink = 0
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    transition_timing_function = "linear"
    (@initial) { opacity = 0, translate = "0 40px" }
  }
}

scene start
  [[open phone]]
${runs
  .flatMap((to, i) => {
    const from = i === 0 ? 1 : runs[i - 1]! + 1;
    return Array.from({ length: to - from + 1 }, (_, k) => `  ${from + k === aside ? "" : "RAFFLES: "}${message(from + k)}${from + k === to ? " >" : ""}`);
  })
  .join("\n")}
end
`;
};

const browser = streamStackBrowser();

const withPage = async (options: Options, body: (page: Page) => Promise<void>) => {
  const page = await browser.open(script(options));
  try {
    await body(page);
  } finally {
    await page.context().close();
  }
};

const follow = (page: Page, n: number) => call<Scrolled[]>(page, "follow", message(n));

const entry = ({ entries }: Scrolled, n: number) => entries.find(({ text }) => text === message(n))!;

const shownInView = ({ entries, client }: Scrolled) =>
  entries.filter(({ visibility, top, bottom }) => visibility === "visible" && bottom > 1 && top < client - 1);

const expectRestsOn = (sample: Scrolled, n: number, room = 0) => {
  const newest = entry(sample, n);
  expect(newest.visibility).toBe("visible");
  expect(newest.top, `${message(n)} is not above the box`).toBeGreaterThanOrEqual(-0.6);
  expect(newest.bottom, `${message(n)} is not below the box`).toBeLessThanOrEqual(sample.client + 0.6);
  if (sample.top > 0) {
    expect(Math.abs(newest.bottom - (sample.client - room)), `${message(n)} rests at the bottom of the box, at ${newest.bottom}`).toBeLessThan(1.1);
  }
};

const expectFollowed = async (page: Page, from: number, to: number, room = 0) => {
  for (let n = from; n <= to; n += 1) {
    const samples = await follow(page, n);
    for (const sample of samples.filter(({ entries }) => entries.some(({ visibility }) => visibility === "visible"))) {
      expect(shownInView(sample).length, `a shown line is in view on the way to ${message(n)}, at ${sample.top}`).toBeGreaterThan(0);
    }
    expectRestsOn(samples.at(-1)!, n, room);
  }
};

describe("in Chromium, a top-stacking thread whose run is taller than its box (I-5224)", () => {
  test.each([
    { name: "the stream itself scrolls", options: { wrapped: false } },
    { name: "the element around the stream scrolls", options: {} },
    { name: "its style asks for smooth scrolling", options: { smooth: true } },
    { name: "a heading stands above the stream", options: { heading: true } },
  ])("rests on each line as it starts, over two runs, when $name", async ({ options }) => {
    await withPage(options, async (page) => {
      await expectFollowed(page, 2, 10);
      expect((await call<Scrolled>(page, "scrolled")).atEnd, "the run's last line is the end").toBe(true);
      await call(page, "click");
      expect(shownInView(await call<Scrolled>(page, "still")).length, "the next run's room leaves shown lines in view").toBeGreaterThan(0);
      await expectFollowed(page, 11, 14);
    });
  }, 180_000);

  test("rests on each line when its entry has no box of its own", async () => {
    await withPage({ boxless: true }, async (page) => {
      for (const [n, top] of [[3, 0], [6, 90], [9, 258]] as const) {
        expect((await follow(page, n)).at(-1)!.top, `the thread's place on ${message(n)}`).toBe(top);
      }
    });
  }, 180_000);

  test("rests on the last line that is drawn when its style leaves out the newest one", async () => {
    await withPage({ latestGone: true }, async (page) => {
      expect((await follow(page, 8)).at(-1)!.top).toBe(7 * 56 - 6 - BOX);
    });
  }, 180_000);

  test("rests on the last line that is drawn when the newest entry has no box of its own and its style leaves out the box inside", async () => {
    await withPage({ boxless: true, latestGone: true }, async (page) => {
      const eighth = (await follow(page, 8)).at(-1)!.top;
      expect(eighth, "the thread does not go back to its start").toBeGreaterThan(0);
      expect((await follow(page, 9)).at(-1)!.top - eighth, "the thread goes on by one line").toBe(56);
    });
  }, 180_000);

  test("rests on each line when its entry is nothing but words", async () => {
    await withPage({ bareWords: true, runs: [30] }, async (page) => {
      const places: number[] = [];
      for (const n of [20, 21, 22]) {
        places.push((await follow(page, n)).at(-1)!.top);
      }
      expect(places[0], "the thread has moved on from its start").toBeGreaterThan(0);
      expect(places[1]).toBeGreaterThan(places[0]!);
      expect(places[2]).toBeGreaterThan(places[1]!);
      expect((await call<Scrolled>(page, "scrolled")).atEnd, "the room for later lines is not shown").toBe(false);
    });
  }, 180_000);

  test("rests on the line that started last when a stream further down already shows one", async () => {
    await withPage({ aside: 7 }, async (page) => {
      await expectFollowed(page, 2, 6);
      for (const n of [8, 9]) {
        expectRestsOn((await follow(page, n)).at(-1)!, n);
      }
    });
  }, 180_000);

  test("keeps the scroller's own padding under the newest line", async () => {
    await withPage({ padding: 24 }, (page) => expectFollowed(page, 2, 10, 24));
  }, 180_000);

  test("rests on the newest line while the run plays above other content, and at the end once it is over", async () => {
    await withPage({ footer: true }, async (page) => {
      await expectFollowed(page, 2, 9);
      expect((await follow(page, 10)).at(-1)!.atEnd).toBe(true);
    });
  }, 180_000);

  test("rests on the newest line of the top-stacking stream when a bottom-stacking one shares the scroller", async () => {
    await withPage({ below: true }, (page) => expectFollowed(page, 2, 10));
  }, 180_000);

  test("rests on each line of a page that replaces another", async () => {
    await withPage({ carry: 1 }, async (page) => {
      await expectFollowed(page, 2, 10);
      await call(page, "click");
      await expectFollowed(page, 11, 14);
    });
  }, 180_000);

  test("leaves a reader who scrolled up where they are, and follows again once they scroll down to the newest line", async () => {
    await withPage({}, async (page) => {
      await follow(page, 7);
      await call(page, "read", 20);
      for (const sample of await follow(page, 8)) {
        expect(sample.top, "the reader's place while the next line starts").toBe(20);
      }
      const reading = await call<Scrolled>(page, "scrolled");
      await call(page, "read", reading.top + entry(reading, 8).bottom - reading.client);
      await expectFollowed(page, 9, 10);
    });
  }, 180_000);
});
