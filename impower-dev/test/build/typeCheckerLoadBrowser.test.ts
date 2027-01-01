// @vitest-environment node
import { exec } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANALYSIS_ARTIFACT_NAME } from "../../../packages/sparkdown/src/analysis-backend/artifact";
import { report } from "@impower/sparkdown/src/compiler/diagnostics";
import entries from "../../../packages/sparkdown/src/typecheck/ProgramTypeChecks.diagnostics";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUTDIR = "out/type-checker-load";
const PUBLIC = path.join(ROOT, OUTDIR, "public");
const BUILD_LIMIT = 900_000;
const VISIT_LIMIT = 120_000;

const SCRIPT = `---
typecheck: strict
---
scene start
  local n: number = "text"
end
`;

const TYPE_WARNING = ["warning", "Expected this to be 'number', but got 'string'", ""];
const UNAVAILABLE = report(entries["unloaded-type-checker"], { failure: "" }).message.value;

const MIME: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

type Change = (name: string, body: Buffer) => Buffer | undefined;

const asBuilt: Change = (_name, body) => body;

const withoutArtifact: Change = (name, body) =>
  name === ANALYSIS_ARTIFACT_NAME ? undefined : body;

const withUnparsableAnalysisWorker: Change = (name, body) => {
  if (!name.startsWith("sparkdown-language-server.")) return body;
  const bundle = body.toString("utf-8");
  const worker = bundle.indexOf("The analysis worker has no module");
  const handler = bundle.indexOf("self.onmessage", worker);
  if (worker < 0 || handler < 0) throw new Error("The bundle holds no inlined analysis worker");
  return Buffer.from(`${bundle.slice(0, handler)}}${bundle.slice(handler)}`);
};

let browser: Browser;

beforeAll(async () => {
  const { NODE_ENV: _testEnvironment, ...env } = process.env;
  await promisify(exec)(`npm run build -- --outdir=${OUTDIR}`, {
    cwd: ROOT,
    env: { ...env, VITE_SPARKDOWN_PLAYER_ORIGIN: "http://player.invalid" },
    maxBuffer: 64 * 1024 * 1024,
  });
  browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
}, BUILD_LIMIT);

afterAll(async () => {
  await browser?.close();
  await fs.promises.rm(path.join(ROOT, OUTDIR), { recursive: true, force: true });
});

const serve = async (change: Change) => {
  const requested: string[] = [];
  const server = http.createServer((request, response) => {
    const name = new URL(request.url!, "http://127.0.0.1").pathname.slice(1) || "index.html";
    requested.push(name);
    if (name === "seed") {
      response.setHeader("Content-Type", "text/html");
      response.end("<!doctype html>");
      return;
    }
    const file = path.join(PUBLIC, name);
    const body = fs.existsSync(file) ? change(name, fs.readFileSync(file)) : undefined;
    if (!body) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", MIME[path.extname(name)] ?? "application/octet-stream");
    response.end(body);
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    artifactReads: () => requested.filter((name) => name === ANALYSIS_ARTIFACT_NAME).length,
    async close() {
      server.closeAllConnections();
      await new Promise((closed) => server.close(closed));
    },
  };
};

const withEditor = async (
  change: Change,
  use: (page: Page, server: Awaited<ReturnType<typeof serve>>) => Promise<void>,
) => {
  const server = await serve(change);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(VISIT_LIMIT);
    await page.goto(`${server.origin}/seed`);
    await page.evaluate(async (script) => {
      const root = await navigator.storage.getDirectory();
      const project = await root.getDirectoryHandle("local", { create: true });
      const file = await project.getFileHandle("main.sd", { create: true });
      const writable = await file.createWritable();
      await writable.write(script);
      await writable.close();
    }, SCRIPT);
    await page.goto(server.origin);
    await use(page, server);
  } finally {
    await context.close();
    await server.close();
  }
};

const shownProblems = async (page: Page) => {
  await page.getByTitle("Show problems").click();
  const entries = page.locator("#problems-panel [data-problem-entry]");
  await entries.first().waitFor();
  return entries.evaluateAll((all) =>
    all.map((entry) => entry.getAttribute("data-problem-entry")!.split("\n").slice(1)),
  );
};

describe("the type checker in the built web editor", () => {
  it(
    "reports the script's one type mistake, reading the checker from the service worker's cache",
    async () => {
      await withEditor(asBuilt, async (page, server) => {
        expect(await shownProblems(page)).toEqual([TYPE_WARNING]);

        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
        const readsBefore = server.artifactReads();
        const answer = page.waitForResponse((response) =>
          response.url().endsWith(ANALYSIS_ARTIFACT_NAME),
        );
        await page.reload();

        expect((await answer).fromServiceWorker()).toBe(true);
        expect(await shownProblems(page)).toEqual([TYPE_WARNING]);
        expect(server.artifactReads()).toBe(readsBefore);
      });
    },
    VISIT_LIMIT * 2,
  );

  it.each([
    ["the built output lacks the checker's file", withoutArtifact, `${ANALYSIS_ARTIFACT_NAME} answered 404`],
    ["the analysis worker cannot start", withUnparsableAnalysisWorker, "SyntaxError"],
  ])(
    "says that types could not be checked when %s",
    async (_name, change, reason) => {
      await withEditor(change, async (page) => {
        expect(await shownProblems(page)).toEqual([
          ["warning", expect.stringMatching(new RegExp(`^${UNAVAILABLE}.*${reason}`)), ""],
        ]);
      });
    },
    VISIT_LIMIT * 2,
  );
});
