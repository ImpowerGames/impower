import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import type { SynthPreviewState } from "../src/synth/SynthPreviewController";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { coded } from "@impower/sparkdown/test/reportText";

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
const message = coded("colon-in-field");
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

  it("shows the hovered key's note name centered over it without shifting the keyboard", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 600, height: 900 } });
      const markup = renderToString(h(SynthInspector, { state: states["ready"]!, onPlay() {}, onBack() {}, onTryNote() {} }));
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">
        <spark-web-player style="display:block;position:relative;width:600px;height:900px">${markup}</spark-web-player>
        </body></html>`);
      const rects = () =>
        page.evaluate(() => Array.from(document.querySelectorAll(".synth-keys, .synth-key"), (element) => JSON.stringify(element.getBoundingClientRect())));
      const before = await rects();
      const hovered = [];
      for (const name of ["C4", "C♯4", "B5"]) {
        const key = page.locator(`.synth-key[aria-label="${name}"]`);
        const box = (await key.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height - 3);
        hovered.push(
          await key.evaluate((element) => {
            const label = getComputedStyle(element, "::before");
            const rect = element.getBoundingClientRect();
            const center = rect.left + parseFloat(getComputedStyle(element).borderLeftWidth) + parseFloat(label.left);
            return {
              text: label.content,
              shown: label.display !== "none" && label.visibility !== "hidden" && parseFloat(label.width) > 0,
              centered: Math.abs(center - (rect.left + rect.width / 2)) < 1.5 && label.transform !== "none",
              passesPointer: label.pointerEvents === "none",
            };
          }),
        );
      }
      await page.mouse.move(0, 0);
      const idle = await page.locator('.synth-key[aria-label="C♯4"]').evaluate((element) => getComputedStyle(element, "::before").display);
      expect(hovered).toEqual(
        ["C4", "C♯4", "B5"].map((name) => ({ text: `"${name}"`, shown: true, centered: true, passesPointer: true })),
      );
      expect(idle).toBe("none");
      expect(await rects()).toEqual(before);
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("draws the sharp keys darker than the natural keys under light, dark and high-contrast theme paints", async () => {
    const themes = {
      dark: "--ink:#cccccc;--panel:#1f1f1f;--edge:#2b2b2b;--muted:#9d9d9d",
      light: "--ink:#3b3b3b;--panel:#ffffff;--edge:#e5e5e5;--muted:#767676",
      highContrast: "--ink:#ffffff;--panel:#000000;--edge:#6fc3df;--muted:#ffffff",
      highContrastLight: "--ink:#292929;--panel:#ffffff;--edge:#0f4a85;--muted:#292929",
    };
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 600, height: 900 } });
      const markup = renderToString(h(SynthInspector, { state: states["ready"]!, onPlay() {}, onBack() {}, onTryNote() {} }));
      for (const [theme, paints] of Object.entries(themes)) {
        await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">
          <spark-web-player style="display:block;position:relative;width:600px;height:900px;${paints}">${markup}</spark-web-player>
          </body></html>`);
        const measured = await page.evaluate(() => {
          const luminance = (element: Element) => {
            const [r, g, b] = getComputedStyle(element).backgroundColor.match(/\d+(\.\d+)?/g)!.map(Number);
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const black = document.querySelector(".synth-key-black:not([data-base])")!;
          const white = document.querySelector(".synth-key-white:not([data-base])")!;
          return { black: luminance(black), white: luminance(white) };
        });
        expect({ theme, sharpsDarker: measured.white - measured.black > 100 }).toEqual({ theme, sharpsDarker: true });
      }
    } finally {
      await browser.close();
    }
  }, 60_000);
});
