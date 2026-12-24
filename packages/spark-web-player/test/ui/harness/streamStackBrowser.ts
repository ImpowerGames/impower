import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll } from "vitest";
import { VM_IN_PAGE } from "./vmInPage";

export const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).stackProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const FRAME_MS = 1000 / 60;

const FRAME_CONTROL_ARGS = ["--enable-begin-frame-control", "--run-all-compositor-stages-before-draw"];

async function frameControlledPage(browser: Browser, context: BrowserContext) {
  const opener = await context.newPage();
  const root = await browser.newBrowserCDPSession();
  const target = await context.newCDPSession(opener);
  const { targetInfo } = await target.send("Target.getTargetInfo");
  const { browserContextId } = targetInfo;
  const [page] = await Promise.all([
    context.waitForEvent("page"),
    root.send("Target.createTarget", { url: "about:blank", browserContextId, enableBeginFrameControl: true }),
  ]);
  await opener.close();
  return page;
}

async function driveFrames(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  let frameTime = Date.now();
  let interval = FRAME_MS;
  let driving = true;
  const drive = async () => {
    while (driving) {
      frameTime += interval;
      await cdp.send("HeadlessExperimental.beginFrame", { frameTimeTicks: frameTime, interval: FRAME_MS });
    }
  };
  const driven = drive();
  return {
    space: (ms: number) => {
      interval = ms;
    },
    stop: async () => {
      driving = false;
      await driven;
    },
  };
}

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
    await page.waitForFunction(() => "stackProbe" in window);
    await call(page, "start", source, css, frame);
    return { page, frames };
  };

  return { open, openDriven };
}
