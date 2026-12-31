// @vitest-environment node
import { describe, expect, test } from "vitest";
import { boot, onPage, openWordsPage, wholeOf } from "./harness/wordsWaitBrowser";
import type { Followed, Place } from "./harness/wordsWaitPage";
import { defineHeader } from "@impower/sparkdown/test/amendedHeaders";

openWordsPage();

const TOGETHER_MS = 51;

const WORDS = "Look at that over there.";

const [OLD, NEW, PICTURE] = [110, 220, 330];

const fading = (name: string, width: number) => `${defineHeader(`style.${name}`)} {
  position = "static"
  display = "block"
  width = "${width}px"
  height = "60px"
  opacity = 1
  transition = "opacity 0.4s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`;

const SOURCE = (startAfter: string) => `override config.ui {
  layouts_initial = { }
}

define character.sam {
  name = "SAM"
}

define image.mia {
  src = "https://example.com/mia.png"
}

override typewriter.dialogue {
  start_after = "${startAfter}"
}

store shown = false

replace layout main {
  spot #swap=wait {
    if shown then
      badge { content #kind=dialogue #clear { text } }
    else
      plate { text "Off" }
    end
  }
  scenery #clear { image }
  content #kind=action #clear { text }
}

define style.spot {
  position = "static"
}

define style.scenery {
  position = "static"
  width = "${PICTURE}px"
  height = "40px"
}

${fading("badge", NEW)}
${fading("plate", OLD)}

scene start
  One.
  & shown = true
  SAM: [[show scenery mia]] ${WORDS}
  The last line.
end
`;

interface Pause {
  at: number;
  ms: number;
}

const follow = (startAfter: string, latency: number, pause?: Pause) =>
  onPage(async (page) => {
    await boot(page, SOURCE(startAfter), latency);
    return page.evaluate(([pause]) => (window as any).wordsProbe.follow(".plate, .badge, .scenery", 6000, pause), [pause] as const) as Promise<Followed>;
  });

const read = ({ seen, told: messages, heard }: Followed, latency: number, pause?: Pause) => {
  const [sounded] = heard as [number];
  const cutBeforeHeard = pause && pause.at > sounded && pause.at < sounded + latency ? pause.ms : 0;
  const scale = seen[0]!.places.find(({ shown }) => shown > 0)!.width / OLD;
  const of = (places: readonly Place[], width: number) => places.find((place) => Math.round(place.width / scale) === width);
  const frames = seen.map(({ at, places }) => ({
    at,
    old: of(places, OLD)?.shown ?? 0,
    next: of(places, NEW)?.shown ?? 0,
    words: of(places, NEW)?.words ?? 0,
    picture: of(places, PICTURE)?.shown ?? 0,
  }));
  const told = frames.map(({ at, old, next, words }, i) => `${i}: ${Math.round(at)} old=${old.toFixed(2)} new=${next.toFixed(2)} words=${words}`).join("\n");
  const sounds = messages.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));
  expect(sounds, told).toHaveLength(1);
  expect(frames.some(({ words }) => words > 0), JSON.stringify(seen.filter((_, i) => i % 8 === 0))).toBe(true);
  const fades = frames.filter(({ old }, i) => i > 0 && old < 1 && old > 0);
  return {
    told,
    frames,
    fades,
    gone: frames[frames.findLastIndex(({ old }) => old > 0) + 1]!.at,
    comes: frames.find(({ next }) => next > 0)!.at,
    settled: frames.find(({ next }) => next === 1)!.at,
    typed: frames.find(({ words }) => words > 0)!.at,
    heard: sounded + latency + cutBeforeHeard,
  };
};

describe.each([0, 250])("in Chromium, the words and sounds of a line inside a waiting group, with %i ms of sound delay (#3802)", (latency) => {
  test.each([
    ["with no pause", undefined],
    ["with a pause while the old one leaves", { at: latency + 200, ms: 500 }],
    ["with a pause while the new one comes in", { at: latency + 620, ms: 500 }],
  ])("start together once the group is on screen, %s", async (_, pause) => {
    const { told, frames, fades, gone, comes, typed, heard } = read(await follow("resize", latency, pause), latency, pause);
    expect(frames.filter(({ old, next }) => old > 0.03 && next > 0), told).toEqual([]);
    expect(fades.length, told).toBeGreaterThan(5);
    expect(comes - gone, told).toBeLessThan(90);
    expect(typed - comes, told).toBeGreaterThan(-TOGETHER_MS);
    expect(Math.abs(typed - heard), told).toBeLessThan(TOGETHER_MS);
    expect(frames.at(-1), told).toMatchObject({ old: 0, next: 1, words: wholeOf(WORDS) });
  }, 60_000);

  test("start once the group has faded in, where `start_after` says so", async () => {
    const { told, settled, typed, heard } = read(await follow("motion", latency), latency);
    expect(Math.abs(typed - settled), told).toBeLessThan(TOGETHER_MS);
    expect(Math.abs(typed - heard), told).toBeLessThan(TOGETHER_MS);
  }, 60_000);
});
