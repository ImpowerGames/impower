// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox, webkit, type Browser, type BrowserType } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ENGINES: [string, BrowserType, "required" | "when installed"][] = [
  ["chromium", chromium, "required"],
  ["webkit", webkit, "when installed"],
  ["firefox", firefox, "when installed"],
];

interface Measured {
  pageControlled: boolean;
  frameControlled: boolean;
  settled: boolean;
  width: number;
  liveWidth: number;
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`;

const WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/file/")) {
    event.respondWith(new Response('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>', { headers: { "Content-Type": "image/svg+xml" } }));
  }
});
`;

let outDir: string;
let server: Server;
let origin: string;
const fileHits: string[] = [];

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "measure-frame-worker-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/measureFrameWorkerPage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    logLevel: "silent",
  });
  const script = readFileSync(join(outDir, "page.js"));
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/page.html") {
      response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
    } else if (path === "/page.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
    } else if (path === "/sw.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(WORKER);
    } else {
      if (path.startsWith("/file/")) fileHits.push(path);
      response.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  await new Promise((done) => server?.close(done));
  rmSync(outDir, { recursive: true, force: true });
});

describe.each(ENGINES)(
  "in %s, the measuring frame of a page a service worker serves asks that worker for the stage's files, so the host never answers 404 for them (#3006)",
  (name, engine, need) => {
    let browser: Browser | undefined;
    let result: Measured;
    const failed: string[] = [];
    let hits: string[] = [];

    beforeAll(async () => {
      try {
        browser = await engine.launch();
      } catch (error) {
        if (need === "required") throw error;
        console.log(`${name}: not installed here, so its check is skipped`);
        return;
      }
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
      page.on("pageerror", (error) => console.error(`${name}: ${error.message}`));
      page.on("response", (response) => {
        if (response.url().includes("/file/") && response.status() !== 200) failed.push(`${response.status()} ${response.url()}`);
      });
      fileHits.length = 0;
      await page.goto(`${origin}/page.html`);
      await page.waitForFunction(() => "measureFrameWorkerProbe" in window);
      result = await page.evaluate(() => (window as unknown as { measureFrameWorkerProbe: { measure(): Promise<Measured> } }).measureFrameWorkerProbe.measure());
      hits = [...fileHits];
      console.log(`${name}: ${JSON.stringify({ result, failed, hits })}`);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
    });

    test("the frame is controlled by the page's worker, and none of the stage's files reaches the host or fails", (context) => {
      if (!browser) return context.skip();
      expect(result.pageControlled).toBe(true);
      expect(result.frameControlled).toBe(true);
      expect(hits).toEqual([]);
      expect(failed).toEqual([]);
    });

    test("the frame still settles and the replica lays out as the stage", (context) => {
      if (!browser) return context.skip();
      expect(result.settled).toBe(true);
      expect(result.width).toBe(result.liveWidth);
    });
  },
);
