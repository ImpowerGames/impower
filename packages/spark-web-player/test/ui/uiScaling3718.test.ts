// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { SetThemeParams } from "../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";

const BREAKPOINTS = { xs: 600, sm: 960, md: 1152, lg: 1536, xl: 1920 };
const REF = { width: 1920, height: 1080 };
const DESKTOP_COLOR = "rgb(10, 20, 30)";
const SM_COLOR = "rgb(200, 30, 40)";

interface Reading {
  width: string;
  height: string;
  transform: string;
  transformOrigin: string;
  rect: { width: number; height: number };
  panelColor: string;
  rootFontSize: string;
}

type ScaleStyles = Pick<Reading, "width" | "height" | "transform" | "transformOrigin">;

interface ProbeResult {
  initial: Reading;
  resized: Reading | null;
  beforeDispose: ScaleStyles;
  afterDispose: ScaleStyles;
  afterNext: ScaleStyles | null;
}

let outDir: string;
let pageUrl: string;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "ui-scaling-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/uiScalingPage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    logLevel: "silent",
  });
  const html = join(outDir, "page.html");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  pageUrl = pathToFileURL(html).href;
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 2000, height: 1200 } })).newPage();
  await page.goto(pageUrl);
  await page.waitForFunction(() => "uiScalingProbe" in window);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
});

const measure = (options: {
  width: number;
  height: number;
  theme: SetThemeParams;
  resizeTo?: { width: number; height: number };
  nextTheme?: SetThemeParams;
}) =>
  page.evaluate(
    (opts) =>
      (window as unknown as { uiScalingProbe: { measureScaling: (o: unknown) => Promise<unknown> } }).uiScalingProbe.measureScaling(opts),
    options,
  ) as Promise<ProbeResult>;

const scaleOf = (transform: string) => Number(/scale\(([^)]+)\)/.exec(transform)?.[1] ?? NaN);

describe("#game-ui scales uniformly from config.ui.reference_resolution (#3718)", () => {
  test("computes logical (W/S x H/S) and transform: scale(S) across match (0, 0.5, 1), expand, shrink and scale_with_screen_size = false", async () => {
    const W = 960;
    const H = 1080;
    const rx = W / REF.width;
    const ry = H / REF.height;

    const cases: {
      name: string;
      theme: SetThemeParams;
      expectedScale: number;
    }[] = [
      {
        name: "match=0 (width)",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "match", match: 0 },
        expectedScale: rx,
      },
      {
        name: "match=0.5 (geometric mean)",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "match", match: 0.5 },
        expectedScale: Math.sqrt(rx * ry),
      },
      {
        name: "match=1 (height -> S=1 clears inline styles)",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "match", match: 1 },
        expectedScale: ry,
      },
      {
        name: "expand (min)",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "expand", match: 1 },
        expectedScale: Math.min(rx, ry),
      },
      {
        name: "shrink (max -> S=1 clears inline styles)",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "shrink", match: 1 },
        expectedScale: Math.max(rx, ry),
      },
      {
        name: "scale_with_screen_size=false",
        theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: false, reference_resolution: REF, screen_match_mode: "match", match: 0 },
        expectedScale: 1,
      },
    ];

    for (const c of cases) {
      const { initial } = await measure({ width: W, height: H, theme: c.theme });
      expect(initial.rootFontSize, c.name).toBe("");
      expect(initial.rect.width, c.name).toBeCloseTo(W, 1);
      expect(initial.rect.height, c.name).toBeCloseTo(H, 1);
      if (Math.abs(c.expectedScale - 1) < 1e-9) {
        expect(initial.width, c.name).toBe("");
        expect(initial.height, c.name).toBe("");
        expect(initial.transform, c.name).toBe("");
      } else {
        expect(scaleOf(initial.transform), c.name).toBeCloseTo(c.expectedScale, 6);
        expect(parseFloat(initial.width), c.name).toBeCloseTo(W / c.expectedScale, 2);
        expect(parseFloat(initial.height), c.name).toBeCloseTo(H / c.expectedScale, 2);
        expect(initial.transformOrigin, c.name).toMatch(/^0(px)? 0(px)?$/);
      }
    }
  });

  test("the picture keeps its scale after its manager is disposed, until the next manager applies its own (#3828)", async () => {
    const scaled: SetThemeParams = {
      breakpoints: BREAKPOINTS,
      variables: [],
      scale_with_screen_size: true,
      reference_resolution: REF,
      screen_match_mode: "match",
      match: 1,
    };
    const unscaledStyles = { width: "", height: "", transform: "", transformOrigin: "" };
    const nexts: { name: string; nextTheme: SetThemeParams; scale: number }[] = [
      { name: "same scaling", nextTheme: scaled, scale: 360 / 1080 },
      { name: "different scaling", nextTheme: { ...scaled, reference_resolution: { width: 1280, height: 720 } }, scale: 0.5 },
      { name: "scaling off", nextTheme: { ...scaled, scale_with_screen_size: false }, scale: 1 },
      { name: "pane at the reference size", nextTheme: { ...scaled, reference_resolution: { width: 640, height: 360 } }, scale: 1 },
    ];

    for (const { name, nextTheme, scale } of nexts) {
      const { beforeDispose, afterDispose, afterNext } = await measure({ width: 640, height: 360, theme: scaled, nextTheme });
      expect(scaleOf(beforeDispose.transform), name).toBeCloseTo(360 / 1080, 6);
      expect(afterDispose, name).toEqual(beforeDispose);
      if (scale === 1) {
        expect(afterNext, name).toEqual(unscaledStyles);
      } else {
        expect(scaleOf(afterNext!.transform), name).toBeCloseTo(scale, 6);
        expect(parseFloat(afterNext!.width), name).toBeCloseTo(640 / scale, 2);
        expect(parseFloat(afterNext!.height), name).toBeCloseTo(360 / scale, 2);
      }
    }
  });

  test("shrink mode scales up with max(W/Wref, H/Href)", async () => {
    const W = 960;
    const H = 270;
    const { initial } = await measure({
      width: W,
      height: H,
      theme: { breakpoints: BREAKPOINTS, variables: [], scale_with_screen_size: true, reference_resolution: REF, screen_match_mode: "shrink", match: 1 },
    });
    expect(scaleOf(initial.transform)).toBeCloseTo(0.5, 6);
    expect(parseFloat(initial.width)).toBeCloseTo(1920, 2);
    expect(parseFloat(initial.height)).toBeCloseTo(540, 2);
  });

  test("@screen_size(sm) evaluates against #game-ui's logical width W/S and updates on ResizeObserver", async () => {
    const theme: SetThemeParams = {
      breakpoints: BREAKPOINTS,
      variables: [],
      scale_with_screen_size: true,
      reference_resolution: REF,
      screen_match_mode: "match",
      match: 1,
    };
    const { initial, resized } = await measure({
      width: 640,
      height: 360,
      theme,
      resizeTo: { width: 360, height: 640 },
    });
    expect(parseFloat(initial.width)).toBeCloseTo(1920, 1);
    expect(initial.panelColor).toBe(DESKTOP_COLOR);
    expect(initial.rootFontSize).toBe("");

    expect(resized).not.toBeNull();
    expect(parseFloat(resized!.width)).toBeCloseTo(607.5, 1);
    expect(resized!.panelColor).toBe(SM_COLOR);
    expect(resized!.rootFontSize).toBe("");
  });

  test("clears inline scaling styles when host width or height collapses to zero", async () => {
    const theme: SetThemeParams = {
      breakpoints: BREAKPOINTS,
      variables: [],
      scale_with_screen_size: true,
      reference_resolution: REF,
      screen_match_mode: "match",
      match: 1,
    };
    const { initial, resized } = await measure({
      width: 640,
      height: 360,
      theme,
      resizeTo: { width: 0, height: 360 },
    });
    expect(scaleOf(initial.transform)).toBeCloseTo(360 / 1080, 6);
    expect(resized).not.toBeNull();
    expect(resized!.width).toBe("");
    expect(resized!.height).toBe("");
    expect(resized!.transform).toBe("");
  });

  test("BatchPage replays SetThemeMessage scaling onto copy.root so @screen_size probes use logical width W/S", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    try {
      await page.goto(pathToFileURL(join(outDir, "page.html")).href);
      await page.waitForFunction(() => "uiScalingProbe" in window);
      const result = await page.evaluate(
        (args) => (window as any).uiScalingProbe.measureBatchThemeContainer(args),
        {
          width: 640,
          height: 360,
          theme: {
            breakpoints: BREAKPOINTS,
            variables: [],
            scale_with_screen_size: true,
            reference_resolution: REF,
            screen_match_mode: "match",
            match: 1,
          },
        },
      );
      expect(parseFloat(result.rootWidth)).toBeCloseTo(1920, 1);
      expect(scaleOf(result.rootTransform)).toBeCloseTo(360 / 1080, 6);
      expect(result.panelColor).toBe(DESKTOP_COLOR);
    } finally {
      await context.close();
    }
  });
});
