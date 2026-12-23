import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  SERVER_WORKER,
  defaultOptions,
  diagnosticsUsage,
  finishReport,
  installPageHook,
  installServerHook,
  parseDiagnosticsArgs,
  readClock,
  readProjectLine,
  runDiagnosticSamples,
  runFailed,
  deadline,
  sameFile,
  waitServerQuiet,
} from "./diagnostic-timing.mjs";
import { privateLaunch } from "./measure.mjs";

const SETUP_STEP_MS = 300_000;
const SEED_MS = 600_000;

const send = (page, method, params = {}, timeout = 30_000) =>
  page.evaluate(({ method, params, timeout }) => window.__editorProtocol.send({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }, timeout), { method, params, timeout });
const notify = (page, method, params = {}) => page.evaluate(({ method, params }) => window.__editorProtocol.send({ jsonrpc: "2.0", method, params }), { method, params });

async function openScript(page, file, timeout) {
  const root = page.locator('section[aria-label="Scripts"] nav[aria-label="Folder path"] button[aria-label="Scripts"]').first();
  if (await root.isVisible().catch(() => false)) await root.click();
  const parts = file.split("/");
  const rowFor = (label) => page.locator(`section[aria-label="Scripts"] button[aria-label="${label}"], section[aria-label="Scripts"] button[aria-label^="${label},"]`).first();
  const press = async (label) => {
    const row = rowFor(label);
    const shown = await row.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false);
    if (!shown) {
      const labels = await page.evaluate(() => [...document.querySelectorAll('section[aria-label="Scripts"] button[aria-label]')].map((b) => b.getAttribute("aria-label")));
      throw new Error(`the Scripts page has no "${label}" row; its rows are ${JSON.stringify(labels)}`);
    }
    await row.click();
  };
  await rowFor(`Open script Main`).waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
  for (const [i, folder] of parts.slice(0, -1).entries()) {
    if (i === 0 && folder.toLowerCase() === "scripts" && !(await rowFor(`Open folder ${folder}`).isVisible().catch(() => false))) continue;
    await press(`Open folder ${folder}`);
  }
  await press(`Open script ${parts.at(-1)}`);
  const until = Date.now() + timeout;
  let held = null;
  for (;;) {
    held = (await send(page, "editor/read").catch(() => null))?.textDocument?.uri ?? null;
    if (sameFile(held, file)) return held;
    if (Date.now() >= until) throw new Error(`the script editor holds ${held ?? "no document"}, not ${file}, ${timeout} ms after opening it from the Scripts page`);
    await page.waitForTimeout(250);
  }
}

async function serverWorker(page, timeout) {
  const until = Date.now() + timeout;
  for (;;) {
    const worker = page.workers().find((w) => w.url().includes(SERVER_WORKER));
    if (worker) return worker;
    if (Date.now() >= until) throw new Error(`no ${SERVER_WORKER} worker started within ${timeout} ms`);
    await page.waitForTimeout(250);
  }
}

export async function diagnostics(args, deps) {
  let options;
  try {
    options = parseDiagnosticsArgs(args, "web");
  } catch (error) {
    return deps.die([error.message, "", ...diagnosticsUsage("web")].join("\n"));
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-diagnostics-"));
  const report = { editor: "web", file: options.file, line: options.line, word: options.word, warmup: options.warmup, samples: [] };
  let pageConsole = [];
  try {
    let project = options.project;
    if (options.fixture) {
      const { writePreviewFixture } = await import("../../../scripts/bench/preview-fixture.mjs");
      project = path.join(scratch, "fixture");
      const target = writePreviewFixture(project);
      if (options.file === "main.sd") {
        options.line ??= target.line;
        options.word ??= target.word;
      }
      report.line = options.line;
      report.word = options.word;
    }
    report.project = path.resolve(project);
    if (!options.options) {
      if (!fs.statSync(report.project).isDirectory()) throw new Error("pass --options: the default replacements are read from a project directory's image files");
      options.options = defaultOptions(report.project, readProjectLine(report.project, options.file, options.line), options.word);
      if (!options.options.length) throw new Error(`no image file shares the start of the word on line ${options.line}: pass --options`);
    }
    await deps.withEditor(
      async ({ page, url, consoleLines }) => {
        pageConsole = consoleLines;
        const step = async (name, run, budget = SETUP_STEP_MS) => {
          const started = Date.now();
          const result = await deadline(run(), budget, `${name} did not finish within ${budget / 1000} s; the editor page may have crashed or hung`);
          deps.log(`${name} (${Date.now() - started} ms)`);
          return result;
        };
        await step("the editor is up", async () => {
          await deps.openEditorPage(page, url);
          await deps.waitForApp(page);
        });
        report.seed = await step("seeded the project", () => deps.seedProject(page, project, { expectMainSd: true }), SEED_MS);
        if (report.seed.reason) throw new Error(`seed failed: ${report.seed.reason}`);
        await step("reloaded", async () => {
          await deps.reloadEditorPage(page);
          await deps.waitForApp(page);
        });
        await step("main.sd is open", async () => {
          await deps.switchScreen(page, "logic", { followedByMain: true }).catch(() => {});
          await deps.switchScreen(page, "main").catch(() => {});
          await deps.scriptEditorPresent(page, 60_000);
        });
        await step("main.sd's diagnostics settled", () => deps.settleEditor(page, 120_000));
        const worker = await step("hooked the language server", async () => {
          const found = await serverWorker(page, 60_000);
          await found.evaluate(installServerHook);
          await page.evaluate(installPageHook);
          return found;
        });
        if (options.file !== "main.sd") {
          await step(`opened ${options.file}`, async () => {
            await deps.switchScreen(page, "scripts");
            await openScript(page, options.file, 60_000);
          });
        }
        const opened = (await step("read the editor", () => send(page, "editor/read"))).textDocument;
        report.uri = opened.uri;
        if (!sameFile(opened.uri, options.file)) throw new Error(`the editor holds ${opened.uri}, not ${options.file}`);
        const settleMs = options.timeout * 5;
        const settled = await step(`${options.file}'s diagnostics settled`, () => send(page, "textDocument/diagnosticsSettled", { textDocument: { uri: opened.uri }, version: opened.version }, settleMs), settleMs + 10_000);
        report.initialDiagnostics = settled?.diagnostics?.length ?? null;
        const bounded = (promise) => deadline(promise, options.timeout, `the editor page did not answer within ${options.timeout} ms`);
        const readLine = async () => (await bounded(send(page, "editor/read"))).textDocument.text.split("\n")[options.line - 1] ?? null;
        const adapter = {
          evaluateServer: (fn) => bounded(worker.evaluate(fn)),
          evaluatePage: (fn) => bounded(page.evaluate(fn)),
          readLine,
          peekLine: readLine,
          selectToken: async (start, length) => {
            const at = (character) => ({ line: options.line - 1, character });
            await bounded(notify(page, "editor/select", { textDocument: { uri: opened.uri }, range: { start: at(start), end: at(start + length) }, takeFocus: true, scrollIntoView: "center" }));
            await page.waitForTimeout(100);
          },
          dismiss: async () => {
            await page.keyboard.press("Escape");
          },
          press: (key) => page.keyboard.press(key),
          type: (text) => page.keyboard.type(text),
          screenshot: async (outPath) => {
            const target = path.resolve(outPath);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            await bounded(page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
            await page.screenshot({ path: target });
          },
          progress: (line) => deps.log(line),
        };
        await waitServerQuiet(adapter, options.settle, options.timeout);
        report.clock = await readClock(adapter);
        await runDiagnosticSamples(options, adapter, report);
      },
      { headless: !options.headed, launch: privateLaunch(deps, path.join(scratch, "profile")) },
    );
  } catch (error) {
    report.error = String(error?.message ?? error);
  } finally {
    report.consoleErrors = pageConsole.filter((l) => /error/i.test(l)).slice(-10);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  const printed = finishReport(report);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(report, null, 2));
  deps.log(JSON.stringify(printed, null, 2));
  if (runFailed(report)) process.exitCode = 1;
  return report;
}
