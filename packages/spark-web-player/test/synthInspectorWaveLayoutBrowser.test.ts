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
  parent: "tone",
  version: 1,
  range: { start: { line: 0, character: 0 }, end: { line: 4, character: 3 } },
};
const long = 'The parent "toneeeeeeeeeeeeeeeeeeeee" does not resolve to a synth.';
const unbroken = `The parent "tone${"ThisParentNameIsStillBeingTyped".repeat(4)}" does not resolve to a synth.`;
const tall = Array.from({ length: 8 }, (_, index) => `Sentence ${index + 1} of a diagnostic that runs taller than the plot.`).join(" ");
const states: Record<string, SynthPreviewState> = {
  waiting: { target, explicit: false, muted: false },
  rendering: { target: { ...target, synth: { volume: 0.4 } }, explicit: false, muted: false },
  ready: { target: { ...target, synth: { volume: 0.4 } }, audio, explicit: false, muted: false },
  readyWithMessage: { target: { ...target, synth: { volume: 0.4 } }, audio, message: long, explicit: false, muted: false },
  invalid: { target: { ...target, diagnostic: long, unresolved: true }, message: long, explicit: false, muted: false },
  unbroken: { target: { ...target, synth: { volume: 0.4 } }, audio, message: unbroken, explicit: false, muted: false },
  tall: { target: { ...target, synth: { volume: 0.4 } }, audio, message: tall, explicit: false, muted: false },
  tallWaiting: { target: { ...target, diagnostic: tall }, message: tall, explicit: false, muted: false },
};

describe("synth inspector wave box", () => {
  it.each([280, 600])("in Chromium at %i px, keeps one height and shows the whole message in every state", async (width) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 700 } });
      const measure = async (state: SynthPreviewState) => {
        const markup = renderToString(h(SynthInspector, { state, onPlay() {}, onBack() {} }));
        await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">
          <spark-web-player style="display:block;position:relative;width:${width}px;height:700px">${markup}</spark-web-player>
          </body></html>`);
        return page.evaluate(() => {
          const wave = document.querySelector(".synth-wave")!.getBoundingClientRect();
          const fields = document.querySelector(".synth-inspector-fields")!.getBoundingClientRect();
          const status = document.querySelector<HTMLElement>('.synth-inspector [role="status"]');
          let clipped = false;
          if (status) {
            const style = getComputedStyle(status);
            const scrolls = ["auto", "scroll"].includes(style.overflowY) && style.touchAction.includes("pan-y");
            const text = document.createRange();
            text.selectNodeContents(status);
            const box = status.getBoundingClientRect();
            const outside = (rect: DOMRect | undefined) => rect != null && (rect.bottom > box.bottom + 1 || rect.top < box.top - 1);
            status.scrollTop = 0;
            const first = Array.from(text.getClientRects())[0];
            status.scrollTop = status.scrollHeight;
            const last = Array.from(text.getClientRects()).at(-1);
            clipped = status.scrollWidth > status.clientWidth + 1 ||
              (status.scrollHeight > status.clientHeight + 1 && (!scrolls || status.tabIndex < 0)) ||
              outside(first) || outside(last);
          }
          return { wave: wave.height, fieldsTop: fields.top, text: status?.textContent ?? "", clipped };
        });
      };
      const results: Record<string, Awaited<ReturnType<typeof measure>>> = {};
      for (const [name, state] of Object.entries(states)) results[name] = await measure(state);
      const ready = results["ready"]!;
      for (const [name, result] of Object.entries(results)) {
        expect({ name, wave: result.wave, fieldsTop: result.fieldsTop }).toEqual({ name, wave: ready.wave, fieldsTop: ready.fieldsTop });
        expect({ name, clipped: result.clipped }).toEqual({ name, clipped: false });
      }
      expect(results["invalid"]!.text).toBe(long);
      expect(results["unbroken"]!.text).toBe(unbroken);
      expect(results["tall"]!.text).toBe(tall);
      expect(results["readyWithMessage"]!.text).toBe(long);
      expect(results["waiting"]!.text).toBe("Waiting for synth definition…");
      expect(results["rendering"]!.text).toBe("Rendering waveform…");
    } finally {
      await browser.close();
    }
  }, 60_000);
});
