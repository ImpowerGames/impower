// @vitest-environment node
import { describe, expect, test } from "vitest";
import { BEFORE, boot, onPage, openWordsPage, SHORT } from "./harness/wordsWaitBrowser";
import type { Fault, Followed } from "./harness/wordsWaitPage";

openWordsPage();

const GROWS_MS = 200;

const TOGETHER_MS = 28;

const GROWS_AND_BENDS = `override config.ui {
  layouts_initial = { }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
  }
}

replace layout main {
}

replace layout textbox {
  box {
    shape { image }
    slot { dialogue | action }
  }
}

replace layout dialogue {
  content.said #kind=dialogue #clear { text }
}

replace layout action {
  content.told #kind=action #clear { text }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "80px"
}

override style.textbox {
  (>> shape) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "100px"
    height = "80px"
    image = "ui_box:shape.speech"
  }
  (@showing(dialogue)) { (>> shape) { image = "ui_box:shape.action" } }
}

override style.dialogue {
  (>> said) {
    position = "static"
    width = "280px"
    height = "40px"
    transition = "width 0.2s linear"
    (@initial) { width = "60px" }
  }
}

scene start
  ${BEFORE}
  SAM: ${SHORT}
end
`;

const UI_BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${[
  ["speech default", "M0,0 L100,0 L100,100 L0,100Z"],
  ["action", "M30,0 L70,0 L70,100 L30,100Z"],
]
  .map(([name, d]) => `<g data-name="shape.${name}"><path data-name="shape" d="${d}" fill="#204060"/></g>`)
  .join("")}</svg>`;

const show = async (latency: number, fault: Fault) => {
  const followed: Followed = await onPage(async (page) => {
    await boot(page, GROWS_AND_BENDS, latency, fault, { ui_box: UI_BOX });
    return page.evaluate(() => (window as any).wordsProbe.follow(".said", 5000));
  });
  const { seen, heard, loaded } = followed;
  const tale = `heard ${heard.map((at) => Math.round(at + latency))} | ${seen.map(({ at, places, bent }) => `${Math.round(at)}:${places.map(({ words, width }) => `${words}w${width.toFixed(0)}`)}/${bent.toFixed(0)}`).join(" ")}`;
  const whole = seen.at(-1)!.places[0]!.width;
  const growth = seen.flatMap(({ at, places, bent }) => {
    const left = places[0] ? (GROWS_MS * (whole - places[0].width)) / (whole * (1 - 60 / 280)) : 0;
    return left > 1 && left < GROWS_MS - 1 ? [{ at, left, bent }] : [];
  });
  const typed = seen.findIndex(({ places }) => (places[0]?.words ?? 0) > 0);
  return { seen, heard: heard[0]! + latency, loaded, tale, growth, typed };
};

const growsWhole = ({ seen, heard, tale, growth, typed }: Awaited<ReturnType<typeof show>>) => {
  expect(growth.length, tale).toBeGreaterThan(5);
  expect(growth[0]!.left, tale).toBeGreaterThan(GROWS_MS - 60);
  const apart = growth.map(({ left, bent }) => Math.round(bent - left));
  expect(Math.min(...apart), `${apart} ${tale}`).toBeGreaterThan(80);
  expect(Math.max(...apart), `${apart} ${tale}`).toBeLessThan(120);
  expect(seen[typed]!.bent, tale).toBeLessThanOrEqual(1);
  expect(seen[typed]!.at, tale).toBeGreaterThan(growth.at(-1)!.at);
  expect(seen[typed]!.at, tale).toBeGreaterThan(heard - TOGETHER_MS);
  expect(seen[typed - 1]!.at, tale).toBeLessThan(heard + TOGETHER_MS);
};

describe.each([0, 250])("in Chromium, with %i ms of sound delay, a box grows whole, in step with its bending picture, before the words (I-4550)", (latency) => {
  test.each([400, 1200])("where its line was due before the page was busy for %i ms", async (overdue) => {
    growsWhole(await show(latency, { overdue }));
  }, 120_000);

  test.each([400, 1200])("where its line's picture loaded while the page was busy for %i ms", async (busy) => {
    const shown = await show(latency, { loads: { after: latency + 100, busy } });
    expect(shown.loaded, shown.tale).toBe(1);
    growsWhole(shown);
  }, 120_000);
});
