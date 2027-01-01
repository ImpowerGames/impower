// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface ScrollSample {
  top: number;
  height: number;
  client: number;
  atEnd: boolean;
  entries: { text: string; top: number; bottom: number; visibility: string; reserved: boolean }[];
}

const RISES = `transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  transition_timing_function = "linear"
  (@initial) { opacity = 0, translate = "0 40px" }`;

const PLAIN = `template.bubble #kind=dialogue { text }`;

const INSIDE = `template.bubble { content.card #kind=dialogue { text } }`;

const thread = ({ wrapped = false, inside = false, run = false, short = false } = {}) => {
  const entry = inside ? INSIDE : PLAIN;
  const settings = `#stack=bottom${run ? " #advance=auto #pause=0.6s" : ""}`;
  const ends = run ? [6, 9] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const room = short ? 'height = "20px"' : 'min_height = "50px"';
  return `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
${
  wrapped
    ? `  thread #height=240px {
    stream.messages ${settings} {
      ${entry}
    }
  }`
    : `  stream.thread.messages ${settings} #height=160px {
    ${entry}
  }`
}
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"
  }
  (>> messages) {
    gap = "6px"
  }
  (>> bubble) {
    flex_shrink = 0
    ${room}
    ${inside ? 'transition = "layout 0.38s linear"' : RISES}
  }
  (>> card) {
    ${room}
    ${inside ? RISES : ""}
  }
}

scene start
  [[open phone]]
${Array.from({ length: 9 }, (_, i) => `  RAFFLES: message ${i + 1}${ends.includes(i + 1) ? " >" : ""}`).join("\n")}
end
`;
};

const browser = streamStackBrowser();

const told = (samples: ScrollSample[]) =>
  samples
    .map(({ top, height, entries }, i) => `${i}: ${top.toFixed(1)}/${height} ${entries.map((e) => `${e.text}@${e.top.toFixed(1)}`).join(" ")}`)
    .join("\n");

const expectSlidesOnce = (samples: ScrollSample[], newest: string) => {
  const film = told(samples);
  const settled = samples.at(-1)!;
  expect(settled.atEnd, film).toBe(true);
  expect(settled.top, film).toBeGreaterThan(samples[0]!.top + 20);
  expect(settled.entries.find(({ text }) => text === newest)!.visibility, film).toBe("visible");
  for (const { top } of samples) {
    expect(top, film).toBeLessThan(settled.top + 1.1);
  }
  const shown = samples[0]!.entries.map(({ text }) => text);
  for (const [i, sample] of samples.slice(1).entries()) {
    for (const text of shown) {
      const before = samples[i]!.entries.find((entry) => entry.text === text)!;
      const now = sample.entries.find((entry) => entry.text === text)!;
      expect(now.top, `${text} moves back down in frame ${i + 1}\n${film}`).toBeLessThan(before.top + 1.1);
    }
  }
};

describe("in Chromium, a bottom-stacking thread at its end whose new entry rises 40px into place (I-3992)", () => {
  test.each([
    ["the stream scrolls", {}],
    ["the element around the stream scrolls", { wrapped: true }],
    ["the entry's content rises inside it", { inside: true }],
    ["the entry's content rises inside it and the element around the stream scrolls", { inside: true, wrapped: true }],
  ])("slides its messages up once to their final place when %s", async (_, look) => {
    const page = await browser.open(thread(look));
    try {
      for (const n of [2, 3, 4, 5]) {
        await call(page, "ride", `message ${n}`);
      }
      expectSlidesOnce(await call<ScrollSample[]>(page, "ride", "message 6"), "message 6");
      expectSlidesOnce(await call<ScrollSample[]>(page, "ride", "message 7", true), "message 7");
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("slides its messages up once to their final place while a run of lines lands in entries whose words are taller than their box", async () => {
    const page = await browser.open(thread({ run: true, short: true }));
    try {
      await call(page, "follow", "message 6");
      expectSlidesOnce(await call<ScrollSample[]>(page, "ride", "message 9"), "message 9");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
