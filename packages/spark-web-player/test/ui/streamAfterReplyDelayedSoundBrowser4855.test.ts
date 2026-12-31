// @vitest-environment node
import { describe, expect, test } from "vitest";
import { boot, onPage, openWordsPage, SHORT } from "./harness/wordsWaitBrowser";
import type { Followed, Pause } from "./harness/wordsWaitPage";

openWordsPage();

const TOGETHER_MS = 50;

const REPLY = "Anything you can do?";

const ENTRY = 1;

interface Look {
  from?: string;
  bubble?: string;
  draft?: string;
}

const FADES = `transition = "opacity 0.3s linear, layout 0.3s linear"
  (@initial) { opacity = 0.05 }`;

const GROWS = `transition = "width 0.5s linear, layout 0.3s linear"
  (@initial) { width = "60px" }`;

const SOURCE = ({ from = "", bubble = FADES, draft = "0.2s" }: Look) => `override config.ui {
  layouts_initial = { "phone" }
}

layout phone {
  stream.thread {
    template.bubble.reply #kind=dialogue #variant=send #add=after { text }
    template.bubble.answer #kind=dialogue #variant=receive ${from} { text }
  }
  content.draft #kind=dialogue #variant=send #clear { text }
}

define style.phone {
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
    left = "400px"
    top = "0"
    width = "60px"
    height = "40px"
    transition = "opacity ${draft} linear"
    (@hide) { opacity = 0 }
  }
  (>> bubble) {
    position = "static"
    width = "100px"
    flex_shrink = "0"
    height = "40px"
  }
  (>> reply) {
    transition = "translate 0.3s linear"
    (@initial) { translate = "0 12px" }
  }
  (>> answer) {
    ${bubble}
  }
}

scene start
  SAM [send]: ${REPLY}
  SAM [receive]: ${SHORT}
end
`;

const play = async (look: Look, latency: number, pause?: Pause) => {
  const { seen, heard } = await onPage(async (page) => {
    await boot(page, SOURCE(look), latency);
    return page.evaluate((pause) => (window as any).wordsProbe.follow(".bubble", 5000, pause), pause) as Promise<Followed>;
  });
  const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, width, shown }) => `${words}+${width.toFixed(1)}*${shown.toFixed(2)}`).join(" ")}`).join(" | ");
  const entry = (i: number) => seen[i]!.places[ENTRY];
  const appears = seen.findIndex((_, i) => (entry(i)?.shown ?? 0) > 0);
  const typed = seen.findIndex((_, i) => (entry(i)?.words ?? 0) > 0);
  const replied = seen.findIndex(({ places }) => (places[0]?.shown ?? 0) > 0);
  expect(replied, told).toBeGreaterThan(0);
  expect(appears, told).toBeGreaterThan(replied);
  expect(typed, told).toBeGreaterThan(0);
  const at = (i: number) => seen[i]!.at;
  const sound = heard[0]! + latency;
  const ran = seen.findLast(({ at }) => at <= sound)!.ran;
  const grown = (i: number) => entry(i)!.width / entry(seen.length - 1)!.width;
  return { told, at, grown, appears, typed, sound, busy: Math.max(0, ran - sound) };
};

describe("in Chromium, the first line after a player's reply in a stream (I-4855)", () => {
  test.each<[string, Look, number]>([
    ["with no sound delay", {}, 0],
    ["with 250 ms of sound delay", {}, 250],
    ["with `#from` and 250 ms of sound delay", { from: "#from=draft" }, 250],
    ["with 250 ms of sound delay, while the draft still fades out", { draft: "0.45s" }, 250],
  ])("%s, its entry appears with its first words and their sound", async (_, look, latency) => {
    const { told, at, appears, typed, sound, busy } = await play(look, latency);
    expect(at(typed) - at(appears), told).toBeLessThan(busy + TOGETHER_MS);
    expect(at(appears), told).toBeGreaterThan(sound - TOGETHER_MS);
    expect(at(typed), told).toBeLessThan(sound + busy + TOGETHER_MS);
  }, 120_000);

  test("a pause while the entry waits for its sound holds both back together", async () => {
    const pause = { at: 700, ms: 500 };
    const { told, at, appears, typed } = await play({}, 250, pause);
    expect(at(appears), told).toBeGreaterThan(pause.at + pause.ms);
    expect(at(typed) - at(appears), told).toBeLessThan(TOGETHER_MS);
  }, 120_000);

  test("an entry that grows as it comes in still types once it has its size", async () => {
    const { told, at, grown, appears, typed } = await play({ bubble: GROWS }, 250);
    expect(grown(appears), told).toBeLessThan(0.8);
    expect(grown(typed), told).toBeGreaterThan(0.95);
    expect(at(typed) - at(appears), told).toBeGreaterThan(400);
  }, 120_000);
});
