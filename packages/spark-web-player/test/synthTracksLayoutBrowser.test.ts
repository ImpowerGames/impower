import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import type { SynthPreviewState } from "../src/synth/SynthPreviewController";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";

const css = readFileSync(resolve("src/spark-web-player.css"), "utf8");
const audio: RenderSynthResult = {
  samples: Float32Array.of(0, 1, -1, 0),
  sampleRate: 48_000,
  envelope: [0, 1, 0],
  pitch: [440, 440],
};
const target = {
  uri: "file:///main.sd",
  name: "bell",
  parent: "synth",
  version: 1,
  range: { start: { line: 0, character: 0 }, end: { line: 4, character: 3 } },
  synth: { volume: 0.4, pitch: { frequency: 440 } },
};
const message = "Expected '=' when parsing field, got ':'";
const states: Record<string, SynthPreviewState> = {
  pending: { target: { ...target, synth: undefined, diagnostic: message, unresolved: true }, message, explicit: false, muted: false },
  ready: { target, audio, message, explicit: false, muted: false },
};

describe("synth inspector tracks and keyboard", () => {
  it.each([280, 600])("in Chromium at %i px, keeps the status off the track labels and the keys out of scrolling", async (width) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const [name, state] of Object.entries(states)) {
        const markup = renderToString(h(SynthInspector, { state, onPlay() {}, onBack() {}, onTryNote() {} }));
        await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">
          <spark-web-player style="display:block;position:relative;width:${width}px;height:900px">${markup}</spark-web-player>
          </body></html>`);
        const measured = await page.evaluate(() => {
          const status = document.querySelector(".synth-tracks .synth-status")!.getBoundingClientRect();
          const labels = Array.from(document.querySelectorAll(".synth-track-label"), (label) => label.getBoundingClientRect().right);
          const keys = document.querySelector(".synth-keys");
          const key = document.querySelector(".synth-key-black");
          return {
            statusLeft: status.left,
            labelsRight: Math.max(...labels),
            keysTouch: keys ? getComputedStyle(keys).touchAction : null,
            keyTouch: key ? getComputedStyle(key).touchAction : null,
          };
        });
        expect({ name, clear: measured.statusLeft >= measured.labelsRight }).toEqual({ name, clear: true });
        if (name === "ready") expect({ name, keys: measured.keysTouch, key: measured.keyTouch }).toEqual({ name, keys: "none", key: "none" });
      }
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("keeps all 24 keys inside a phone-width keyboard when the host gives touch buttons a minimum size", async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 360, height: 900 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      const host = "@layer base { @media (pointer: coarse) { button { min-width: 44px; min-height: 44px; } } }";
      const markup = renderToString(h(SynthInspector, { state: states["ready"]!, onPlay() {}, onBack() {}, onTryNote() {} }));
      await page.setContent(`<!doctype html><html><head><style>${host}</style><style>${css}</style></head><body style="margin:0">
        <spark-web-player style="display:block;position:relative;width:340px;height:900px">${markup}</spark-web-player>
        </body></html>`);
      const measured = await page.evaluate(() => {
        const keys = document.querySelector(".synth-keys")!.getBoundingClientRect();
        const rects = Array.from(document.querySelectorAll(".synth-key"), (key) => key.getBoundingClientRect());
        const blacks = Array.from(document.querySelectorAll(".synth-key-black"), (key) => key.getBoundingClientRect().width);
        const whites = Array.from(document.querySelectorAll(".synth-key-white"), (key) => key.getBoundingClientRect().width);
        return {
          coarse: matchMedia("(pointer: coarse)").matches,
          count: rects.length,
          inside: rects.every((rect) => rect.left >= keys.left - 0.5 && rect.right <= keys.right + 0.5),
          narrowerBlacks: Math.max(...blacks) < Math.min(...whites),
        };
      });
      expect(measured).toEqual({ coarse: true, count: 24, inside: true, narrowerBlacks: true });
    } finally {
      await browser.close();
    }
  }, 60_000);
});
