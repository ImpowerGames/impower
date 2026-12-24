import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import { driveFrames, FRAME_CONTROL_ARGS, frameControlledPage } from "./frameControl";
import { VM_IN_PAGE } from "./vmInPage";

export const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).stackProbe[name](...args),
    { name, args },
  ) as Promise<T>;

export function streamStackBrowser({ frameControl = false } = {}) {
  let outDir: string;
  let browser: Browser;
  let css: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "stream-stack-"));
    await build({
      entryPoints: [resolve(__dirname, "streamStackPage.ts")],
      bundle: true,
      define: VM_IN_PAGE,
      format: "iife",
      outfile: join(outDir, "page.js"),
      loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
      logLevel: "silent",
    });
    writeFileSync(
      join(outDir, "page.html"),
      `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`,
    );
    css = readFileSync(resolve(__dirname, "../../../src/spark-web-player.css"), "utf8");
    browser = await chromium.launch({ args: frameControl ? FRAME_CONTROL_ARGS : [] });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    rmSync(outDir, { recursive: true, force: true });
  }, 60_000);

  const open = async (
    source: string,
    frame = "position: relative; width: 640px; height: 480px;",
    hasTouch = false,
  ) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 }, hasTouch });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "stackProbe" in window);
    await call(page, "start", source, css, frame);
    return page;
  };

  const openDriven = async (source: string, frame = "position: relative; width: 640px; height: 480px;") => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
    const page = await frameControlledPage(browser, context);
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    const frames = await driveFrames(context, page);
    onTestFinished(async () => {
      try {
        await frames.stop();
      } finally {
        await context.close();
      }
    });
    await page.waitForFunction(() => "stackProbe" in window);
    await call(page, "start", source, css, frame);
    return { page, frames };
  };

  return { open, openDriven };
}
