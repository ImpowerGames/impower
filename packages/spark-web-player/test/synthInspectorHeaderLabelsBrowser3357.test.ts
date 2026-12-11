import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import type { SynthPreviewState } from "../src/synth/SynthPreviewController";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";

const playerCss = readFileSync(resolve("src/spark-web-player.css"), "utf8");
const uiCss = readFileSync(resolve("../impower-ui/src/style.css"), "utf8");
const audio: RenderSynthResult = {
  samples: Float32Array.of(0, 1, -1, 0),
  sampleRate: 48_000,
  envelope: [0, 1, 0],
  pitch: [440, 440],
};
const state: SynthPreviewState = {
  target: {
    uri: "file:///main.sd",
    name: "coin",
    version: 1,
    range: { start: { line: 0, character: 0 }, end: { line: 4, character: 3 } },
    synth: { volume: 0.4 },
  },
  audio,
  explicit: false,
  muted: false,
};

describe("synth inspector header buttons", () => {
  it("in Chromium with a coarse pointer, centre each label vertically in its 44px button", async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      const markup = renderToString(h(SynthInspector, { state, onPlay() {}, onBack() {} }));
      await page.setContent(`<!doctype html><html><head><style>${uiCss}</style><style>${playerCss}</style></head><body style="margin:0">
        <spark-web-player style="display:block;position:relative;width:360px;height:780px">${markup}</spark-web-player>
        </body></html>`);
      const measure = () => page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".synth-inspector-header :is(button, .synth-inspector-tab)")).map((button) => {
          const box = button.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(button);
          const label = text.getBoundingClientRect();
          return {
            name: button.textContent?.trim() ?? "",
            height: Math.round(box.height),
            skew: (label.top - box.top) - (box.bottom - label.bottom),
          };
        }),
      );
      const tall = await measure();
      await page.addStyleTag({ content: "spark-web-player .synth-inspector-header button { min-height: 0 }" });
      const natural = await measure();
      expect(tall.map((button) => button.name)).toEqual(expect.arrayContaining(["Edit", "Randomize", "Play"]));
      tall.forEach((button, index) => {
        const short = natural[index]!;
        expect({ name: button.name, height: button.height }).toEqual({ name: button.name, height: 44 });
        expect(short.height).toBeLessThan(44);
        expect({ name: button.name, centred: Math.abs(button.skew - short.skew) <= 1 }).toEqual({ name: button.name, centred: true });
      });
    } finally {
      await browser.close();
    }
  }, 60_000);
});
