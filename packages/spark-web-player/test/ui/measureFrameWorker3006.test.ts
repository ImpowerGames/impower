// @vitest-environment node
import { build } from "esbuild";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  replaced: boolean | null;
  settled: boolean;
  width: number;
  liveWidth: number;
  liveImage: number;
  replicaImage: number;
  replicaBackdrop: string;
  frameRequests: string[];
}

const SCENARIOS = {
  direct: { relay: false, late: false },
  relay: { relay: true, late: false },
  late: { relay: false, late: true },
} as const;

type Scenario = keyof typeof SCENARIOS;

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`;

const worker = (relay: boolean) => `
const RELAY = ${relay};
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>';
const log = [];
const pending = new Map();
let next = 0;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  const answer = pending.get(event.data && event.data.id);
  if (answer) {
    pending.delete(event.data.id);
    answer(event.data.body);
  }
});
const relayed = async (clientId, path) => {
  const client = await self.clients.get(clientId);
  if (!client) return new Response("no client", { status: 500 });
  const id = ++next;
  const body = await new Promise((resolve) => {
    pending.set(id, resolve);
    client.postMessage({ id, path });
  });
  return new Response(body, { headers: { "Content-Type": "image/svg+xml" } });
};
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.endsWith("/log")) {
    event.respondWith(new Response(JSON.stringify({ log, self: event.clientId }), { headers: { "Content-Type": "application/json" } }));
  } else if (url.pathname.includes("/file/")) {
    log.push({ path: url.pathname.split("/").pop(), clientId: event.clientId });
    event.respondWith(RELAY ? relayed(event.clientId, url.pathname) : new Response(SVG, { headers: { "Content-Type": "image/svg+xml" } }));
  }
});
`;

let outDir: string;
let server: Server;
let origin: string;
const hostFileHits: string[] = [];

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
    const [, scope, ...rest] = new URL(request.url ?? "/", "http://localhost").pathname.split("/");
    const name = rest.join("/");
    const scenario = SCENARIOS[scope as Scenario];
    if (scenario && name === "page.html") {
      response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
    } else if (scenario && name === "page.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
    } else if (scenario && name === "sw.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(worker(scenario.relay));
    } else {
      if (name.startsWith("file/")) hostFileHits.push(`/${scope}/${name}`);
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
    const runs = new Map<Scenario, { result: Measured; failed: string[]; hits: string[] }>();

    beforeAll(async () => {
      if (need !== "required" && !existsSync(engine.executablePath())) {
        console.log(`${name}: not installed here, so its check is skipped`);
        return;
      }
      browser = await engine.launch();
      for (const scenario of Object.keys(SCENARIOS) as Scenario[]) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await context.newPage();
        const failed: string[] = [];
        page.on("pageerror", (error) => console.error(`${name} ${scenario}: ${error.message}`));
        page.on("response", (response) => {
          if (response.url().includes("/file/") && response.status() !== 200) failed.push(`${response.status()} ${response.url()}`);
        });
        const before = hostFileHits.length;
        await page.goto(`${origin}/${scenario}/page.html`);
        await page.waitForFunction(() => "measureFrameWorkerProbe" in window);
        const result = await page.evaluate(
          (late) => (window as unknown as { measureFrameWorkerProbe: { measure(late: boolean): Promise<Measured> } }).measureFrameWorkerProbe.measure(late),
          SCENARIOS[scenario].late,
        );
        const hits = hostFileHits.slice(before);
        runs.set(scenario, { result, failed, hits });
        console.log(`${name} ${scenario}: ${JSON.stringify({ result, failed, hits })}`);
        await context.close();
      }
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
    });

    for (const scenario of Object.keys(SCENARIOS) as Scenario[]) {
      test(`${scenario}: the frame is controlled by the page's worker, the replica's picture is served by it, it keeps its backdrop, and none of the stage's files reaches the host or fails`, (context) => {
        if (!browser) return context.skip();
        const { result, failed, hits } = runs.get(scenario)!;
        expect(result.pageControlled).toBe(true);
        expect(result.frameControlled).toBe(true);
        expect(result.frameRequests).toContain("front.svg");
        expect(result.replicaImage).toBe(40);
        expect(result.replicaBackdrop).toContain("file/back.svg");
        expect(hits).toEqual([]);
        expect(failed).toEqual([]);
      });

      test(`${scenario}: the frame still settles and the replica lays out as the stage`, (context) => {
        if (!browser) return context.skip();
        const { result } = runs.get(scenario)!;
        expect(result.settled).toBe(true);
        expect(result.liveImage).toBe(40);
        expect(result.width).toBe(result.liveWidth);
      });
    }

    test("a frame made before the worker took the page over is replaced by one the worker controls", (context) => {
      if (!browser) return context.skip();
      expect(runs.get("late")!.result.replaced).toBe(true);
    });
  },
);
