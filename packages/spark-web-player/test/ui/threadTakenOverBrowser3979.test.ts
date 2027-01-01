// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Sample {
  entries: { text: string; top: number }[];
}

interface ScrollSample {
  height: number;
  client: number;
  atEnd: boolean;
}

const SETTINGS = "#advance=auto #pause=0.6s #stack=bottom";

const TEMPLATE = "template.bubble #kind=dialogue { text }";

const SCROLLERS = [
  { name: "the stream itself", layout: `stream.thread ${SETTINGS} { ${TEMPLATE} }` },
  { name: "the element around the stream", layout: `thread {
    stream ${SETTINGS} { ${TEMPLATE} }
  }` },
];

const script = (layout: string) => `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  ${layout}
}

define style.phone {
  (>> thread) {
    height = "150px"
    overflow_y = "auto"
  }
  (>> bubble) {
    height = "50px"
    flex_shrink = 0
    transition_property = "opacity, layout"
    transition_duration = "0.38s"
    transition_timing_function = "linear"
    (@initial) { opacity = 0 }
  }
}

scene start
  [[open phone]]
  RAFFLES: message 1
  RAFFLES: message 2
  RAFFLES: message 3 >
  RAFFLES: message 4
  RAFFLES: message 5
end
`;

const browser = streamStackBrowser();

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const top = (sample: Sample) => sample.entries.find((entry) => entry.text === "message 1")!.top;

describe("in Chromium, a thread that a new game takes over from the game before it (I-3979)", () => {
  test.each(SCROLLERS)("slides up once when its messages first outgrow $name", async ({ layout }) => {
    const source = script(layout);
    const page = await browser.open(source);
    try {
      const thread = await page.evaluateHandle(() => document.querySelector("#game-ui .stream"));
      await call(page, "start", source, "", "", true);
      expect(
        await thread.evaluate((stream) => stream === document.querySelector("#game-ui .stream")),
        "the new game keeps the thread that was on screen",
      ).toBe(true);
      await call(page, "follow", "message 3");
      const before = top(await call<Sample>(page, "finish"));
      const resting = await call<ScrollSample>(page, "scrolled");
      expect(resting.height, "three messages fit").toBe(resting.client);

      const { frames, moves, settled } = await call<{ frames: Sample[]; moves: Sample[][]; settled: Sample }>(
        page,
        "across",
        "message 4",
      );

      expect(moves, "one slide").toHaveLength(1);
      const [first, middle, last] = moves[0]!.map(top);
      near(first!, before, "message 1 when the slide starts");
      near(middle!, before - 25, "message 1 halfway");
      near(last!, before - 50, "message 1 when the slide ends");
      near(top(settled), before - 50, "message 1 once message 4 has landed");
      for (const sample of frames) {
        expect(top(sample), "message 1 never drops below where it was").toBeLessThan(before + 0.6);
        expect(top(sample), "message 1 never passes where it stops").toBeGreaterThan(before - 50.6);
      }
      const scrolled = await call<ScrollSample>(page, "scrolled");
      expect(scrolled.height, "the messages have outgrown the thread").toBeGreaterThan(scrolled.client);
      expect(scrolled.atEnd).toBe(true);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});
