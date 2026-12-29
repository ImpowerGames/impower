import type { Browser, BrowserContext, Page } from "playwright";

export const FRAME_MS = 1000 / 60;

export const FRAME_CONTROL_ARGS = ["--enable-begin-frame-control", "--run-all-compositor-stages-before-draw"];

export async function frameControlledPage(browser: Browser, context: BrowserContext) {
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

export async function driveFrames(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  let frameTime = Date.now();
  let nextInterval = async () => FRAME_MS;
  let driving = true;
  const drive = async () => {
    while (driving) {
      frameTime += await nextInterval();
      await cdp.send("HeadlessExperimental.beginFrame", { frameTimeTicks: frameTime, interval: FRAME_MS });
    }
  };
  const driven = drive();
  driven.catch(() => undefined);
  return {
    spaceBy: (next: () => Promise<number>) => {
      nextInterval = next;
    },
    stop: async () => {
      driving = false;
      await driven;
    },
  };
}
