// @vitest-environment node
import { describe, expect, test } from "vitest";
import { BEFORE, boot, onPage, openWordsPage, SHORT } from "./harness/wordsWaitBrowser";
import type { Followed } from "./harness/wordsWaitPage";

openWordsPage();

const TOGETHER_MS = 50;

const ORIGIN_LEFT = 400;

const SOURCE = ({
  from = "",
  before = "",
  templates = `template.bubble #kind=dialogue ${from} { text }`,
  draft = "draft",
  first = `SAM: ${BEFORE}`,
  lines = `SAM: ${SHORT}`,
}: { from?: string; before?: string; templates?: string; draft?: string; first?: string; lines?: string }) => `override config.ui {
  layouts_initial = { "phone" }
}

define image.mia {
  src = "https://example.com/mia.png"
}

layout phone {
  portrait { image }
  stream.thread {
    ${templates}
  }
  ${draft}
}

define style.phone {
  (>> portrait) {
    position = "absolute"
    left = "0"
    top = "200px"
    width = "100px"
    height = "100px"
    opacity = 1
    transition = "opacity 0.2s linear"
    (@hide) { opacity = 0 }
  }
  (>> thread) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "300px"
    display = "flex"
    flex_direction = "row"
  }
  (>> draft) {
    position = "absolute"
    left = "${ORIGIN_LEFT}px"
    top = "0"
    width = "60px"
    height = "40px"
  }
  (>> bubble) {
    position = "static"
    width = "100px"
    flex_shrink = "0"
    height = "40px"
    transition = "layout 0.5s linear"
  }
}

scene start
  ${before}${first}
  ${lines}
end
`;

const play = (source: string, latency: number) =>
  onPage(async (page) => {
    await boot(page, source, latency);
    const followed = (await page.evaluate(() => (window as any).wordsProbe.follow(".bubble", 5000))) as Followed;
    const marked = await page.evaluate(() => document.querySelectorAll("[data-stream-from]").length);
    return { followed, marked };
  });

const read = ({ seen, heard }: Followed, latency: number) => {
  const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, left, shown }) => `${words}@${left.toFixed(1)}*${shown.toFixed(2)}`).join(" ")}`).join(" | ");
  const entry = (i: number) => seen[i]!.places[1];
  const appears = seen.findIndex((_, i) => (entry(i)?.shown ?? 0) > 0);
  const typed = seen.findIndex((_, i) => (entry(i)?.words ?? 0) > 0);
  expect(appears, told).toBeGreaterThan(0);
  expect(typed, told).toBeGreaterThan(0);
  const sound = heard[0]! + latency;
  const busy = Math.max(0, seen.findLast(({ at }) => at <= sound)!.ran - sound);
  return { told, appears, typed, busy, sound, at: (i: number) => seen[i]!.at, travelled: entry(appears)!.left - entry(seen.length - 1)!.left };
};

describe("in Chromium, a stream entry's first frame when the sound comes out late (I-4488)", () => {
  test.each([
    ["with `#from` and no delay", "#from=draft", 0],
    ["with `#from` and 250 ms of delay", "#from=draft", 250],
    ["without `#from` and 250 ms of delay", "", 250],
  ])("an entry %s appears with its words", async (_, from, latency) => {
    const { followed, marked } = await play(SOURCE({ from }), latency);
    const { told, appears, typed, busy, sound, at, travelled } = read(followed, latency);
    expect(at(typed) - at(appears), told).toBeLessThan(busy + TOGETHER_MS);
    expect(at(appears), told).toBeGreaterThan(sound - TOGETHER_MS);
    if (from) {
      expect(travelled, told).toBeGreaterThan(100);
    } else {
      expect(Math.abs(travelled), told).toBeLessThan(1);
    }
    expect(marked).toBe(0);
  }, 120_000);

  test("an entry with `#from` on a line that also hides a picture appears with its words", async () => {
    const { followed, marked } = await play(SOURCE({ from: "#from=draft", before: "[[show portrait mia]] ", lines: `[[hide portrait]] SAM: ${SHORT}` }), 250);
    const { told, appears, typed, busy, at, travelled } = read(followed, 250);
    expect(at(typed) - at(appears), told).toBeLessThan(busy + TOGETHER_MS);
    expect(travelled, told).toBeGreaterThan(100);
    expect(marked).toBe(0);
  }, 120_000);

  test("an entry with `#from` that comes in with the reply before it waits until the line is due", async () => {
    const source = SOURCE({
      templates: `template.bubble.reply #kind=dialogue #variant=out #add=after { text }
    template.bubble #kind=dialogue #variant=in #from=draft { text }`,
      draft: "content.draft #kind=dialogue #variant=out #clear { text }",
      first: `SAM [out]: ${BEFORE}`,
      lines: `SAM [in]: ${SHORT}`,
    });
    const { followed, marked } = await play(source, 250);
    const { told, appears, at, travelled } = read(followed, 250);
    expect(at(appears), told).toBeGreaterThan(250);
    expect(travelled, told).toBeGreaterThan(100);
    expect(marked).toBe(0);
  }, 120_000);
});
