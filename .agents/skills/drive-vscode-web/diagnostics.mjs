import fs from "node:fs";
import path from "node:path";

import {
  SERVER_WORKER,
  deadline,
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
  waitServerQuiet,
} from "../drive-web-editor/diagnostic-timing.mjs";
import { resolveChromiumExecutablePath } from "../drive-web-editor/driver.mjs";
import { connectCDP } from "./cdp.mjs";
import { freePort } from "./desktop.mjs";
import { diagnosticsOnPage, extensionOnPage, isSettled, liveDeps, normalizeMonacoText, revealExplorerRow, shareServer } from "./driver.mjs";

export function lineOnPage({ line }, doc = document) {
  const editor = doc.querySelector(".editor-instance .monaco-editor.focused") ?? doc.querySelector(".editor-instance .monaco-editor");
  if (!editor) return null;
  const number = [...editor.querySelectorAll(".margin-view-overlays .line-numbers")].find((el) => el.textContent.trim() === String(line));
  const top = number?.parentElement?.style.top;
  if (!top) return null;
  const view = [...editor.querySelectorAll(".view-lines .view-line")].find((el) => el.style.top === top);
  return view ? view.textContent : null;
}

export async function serverSession(wire, timeout, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const until = Date.now() + timeout;
  for (;;) {
    const { targetInfos } = await wire.send("Target.getTargets");
    const target = targetInfos.find((t) => t.type === "worker" && (t.title?.includes(SERVER_WORKER) || t.url?.includes(SERVER_WORKER)));
    if (target) {
      const { sessionId } = await wire.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return { sessionId, title: target.title };
    }
    if (Date.now() >= until) throw new Error(`no ${SERVER_WORKER} worker started within ${timeout} ms`);
    await sleep(500);
  }
}

async function evaluateIn(wire, sessionId, fn) {
  const result = await wire.send("Runtime.evaluate", { expression: `(${fn.toString()})()`, returnByValue: true, awaitPromise: true }, sessionId, 30_000);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

async function openFromExplorer(page, file) {
  const parts = file.split("/");
  for (let i = 0; i < parts.length; i++) {
    const row = page.locator(`.explorer-folders-view .monaco-list-row[aria-level="${i + 1}"]`).filter({ has: page.locator(".label-name", { hasText: exactly(parts[i]) }) }).first();
    await revealExplorerRow(page, row, Date.now);
    if (i < parts.length - 1) {
      if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
      await page.locator(`.explorer-folders-view .monaco-list-row[aria-level="${i + 2}"]`).first().waitFor({ timeout: 30_000 });
    } else {
      await row.click();
    }
  }
  await page.locator(".tabs-container .tab.active .label-name", { hasText: exactly(parts.at(-1)) }).first().waitFor({ timeout: 30_000 });
  await page.waitForSelector(".editor-instance .view-lines", { timeout: 60_000 });
}

async function goTo(page, line, column) {
  await page.keyboard.press("Control+g");
  const input = page.locator(".quick-input-widget input:visible").first();
  await input.fill(`:${line}:${column}`, { timeout: 5_000 });
  const destination = await page.locator(".quick-input-widget .quick-input-list .monaco-list-row:visible").first().innerText({ timeout: 5_000 });
  if (destination.trim() !== `Press 'Enter' to go to line ${line} at column ${column}.`) {
    await input.press("Escape", { timeout: 5_000 });
    throw new Error(`Go to Line offered ${JSON.stringify(destination.trim())} for ${line}:${column}`);
  }
  await input.press("Enter", { timeout: 5_000 });
  await input.waitFor({ state: "hidden", timeout: 5_000 });
}

async function waitDiagnosticsSettled(page, extensionId, file, budgetMs, deps) {
  const readings = [];
  const started = Date.now();
  for (;;) {
    readings.push(await page.evaluate(diagnosticsOnPage));
    const signal = await page.evaluate(extensionOnPage, { id: extensionId, file: file.split("/").at(-1) });
    if (isSettled(readings, undefined, signal)) return { settled: true, afterS: Math.round((Date.now() - started) / 1000), last: readings.at(-1) };
    if (Date.now() - started >= budgetMs) return { settled: false, afterS: Math.round((Date.now() - started) / 1000), last: readings.at(-1) };
    await deps.sleep(1000);
  }
}

const samePath = (a, b) => {
  const norm = (p) => path.resolve(p).toLowerCase();
  return norm(a) === norm(b);
};

export async function diagnostics(args, deps = liveDeps) {
  let options;
  try {
    options = parseDiagnosticsArgs(args, "vscode");
  } catch (error) {
    return deps.die([error.message, "", ...diagnosticsUsage("vscode")].join("\n"));
  }
  const s = deps.readState();
  if (!s?.url) deps.die("no server URL; run `node .agents/skills/drive-vscode-web/driver.mjs up --project <folder>` first");
  if (!(await deps.recordStands(s))) deps.die(`${deps.stateFile} records pid ${s.pid}, which is not the server it started; \`down\` then \`up\``);
  if (!(await deps.isUp(s.url))) deps.die(`${s.url} does not answer; \`down\` then \`up\``);
  if (options.project && !samePath(options.project, s.project)) deps.die(`the server serves ${s.project}, not ${options.project}; \`down\` then \`up --project ${options.project}\``);
  await shareServer(s, deps);
  const report = { editor: "vscode", url: s.url, project: s.project, file: options.file, line: options.line, word: options.word, warmup: options.warmup, build: deps.checkBuild("editor"), samples: [] };
  let pageConsole = [];
  let wire;
  try {
    const lineText = readProjectLine(s.project, options.file, options.line);
    if (lineText == null) throw new Error(`${options.file} has no line ${options.line}`);
    options.options ??= defaultOptions(s.project, lineText, options.word);
    if (!options.options.length) throw new Error(`no image file shares the start of the word on line ${options.line}: pass --options`);
    const port = await freePort();
    const launch = async ({ headless }) => {
      const { chromium } = await import("playwright");
      const executablePath = resolveChromiumExecutablePath(chromium);
      return chromium.launch({ headless, args: [`--remote-debugging-port=${port}`], ...(executablePath ? { executablePath } : {}) });
    };
    await deps.withWorkbench(s.url, { headless: !options.headed, launch }, async ({ page, consoleLines }) => {
      pageConsole = consoleLines;
      await page.waitForSelector(".monaco-workbench", { timeout: 120_000 });
      await openFromExplorer(page, options.file);
      wire = await connectCDP(`http://127.0.0.1:${port}`);
      const { sessionId, title } = await serverSession(wire, 120_000);
      report.serverWorker = title;
      deps.log(`opened ${options.file}; waiting for its diagnostics to settle`);
      await evaluateIn(wire, sessionId, installServerHook);
      await page.evaluate(installPageHook);
      report.initial = await waitDiagnosticsSettled(page, deps.extensionId(), options.file, DIAGNOSTICS_FIRST_BUDGET_MS, deps);
      if (!report.initial.settled) throw new Error(`the diagnostics of ${options.file} did not settle within ${DIAGNOSTICS_FIRST_BUDGET_MS / 1000} s of opening it`);
      const adapter = {
        evaluateServer: (fn) => evaluateIn(wire, sessionId, fn),
        evaluatePage: (fn) => deadline(page.evaluate(fn), options.timeout, `the workbench page did not answer within ${options.timeout} ms`),
        readLine: async () => {
          await goTo(page, options.line, 1);
          const text = await page.evaluate(lineOnPage, { line: options.line });
          return text == null ? null : normalizeMonacoText(text);
        },
        peekLine: async () => {
          const text = await page.evaluate(lineOnPage, { line: options.line });
          return text == null ? null : normalizeMonacoText(text);
        },
        selectToken: async (start, length) => {
          const status = page.locator('.statusbar-item[id*="status.editor.selection"]');
          const want = new RegExp(`^Ln ${options.line}, Col ${start + 1} \\(${length} selected\\)$`);
          let seen = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            await goTo(page, options.line, start + length + 1);
            await page.waitForTimeout(150);
            for (let i = 0; i < length; i++) await page.keyboard.press("Shift+ArrowLeft");
            seen = (await status.first().innerText({ timeout: 5_000 }).catch(() => "")).replace(/\s+/g, " ").trim();
            if (want.test(seen)) return;
            if (await status.filter({ hasText: want }).first().waitFor({ timeout: 2_000 }).then(() => true, () => false)) return;
          }
          throw new Error(`could not select ${length} characters from line ${options.line} column ${start + 1}; the status bar reads ${JSON.stringify(seen)}`);
        },
        dismiss: async () => {
          await page.keyboard.press("Escape");
        },
        press: (key) => page.keyboard.press(key),
        type: (text) => page.keyboard.type(text),
        screenshot: async (outPath) => {
          const target = path.resolve(outPath);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          await deadline(page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))), options.timeout, `the workbench page did not paint within ${options.timeout} ms`);
          await page.screenshot({ path: target });
        },
        progress: (line) => deps.log(line),
      };
      await waitServerQuiet(adapter, options.settle, options.timeout);
      report.clock = await readClock(adapter);
      await runDiagnosticSamples(options, adapter, report);
      if (report.lineText !== lineText) report.error ??= `line ${options.line} reads ${JSON.stringify(report.lineText)} in the editor and ${JSON.stringify(lineText)} on disk`;
    });
  } catch (error) {
    report.error = String(error?.message ?? error);
  } finally {
    wire?.close();
    report.consoleErrors = pageConsole.filter((l) => /^\[(error|pageerror)\]/.test(l)).map((l) => l.split("\n")[0]).slice(-10);
  }
  const printed = finishReport(report);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(report, null, 2));
  deps.log(JSON.stringify(printed, null, 2));
  return { report, exitCode: runFailed(report) ? 1 : 0 };
}

const DIAGNOSTICS_FIRST_BUDGET_MS = 300_000;
