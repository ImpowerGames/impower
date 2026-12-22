import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { analyzeLine, formatReport, portraitFades } from "./line-timing-analysis.mjs";
import { lineProbe, lineState, startLine, stopLine } from "./line-timing-probe.mjs";
import { privateLaunch } from "./measure.mjs";
import { QUIET_LIMIT_PERCENT, quietness } from "./pacing-analysis.mjs";
import { PACING_DEFAULTS, pacingEnvironment, readFixture, sampleCpu } from "./pacing-run.mjs";
import { gameStateWatch } from "./pacing.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const LINE_TIMING_FIXTURE = path.join(here, "fixtures", "line-timing");
export const GAME_VIEW = { width: 1280, height: 720 };
const PAGE_VIEW = { width: 1900, height: 926 };
const SETTLED_MS = 1500;
const FINISH_TIMEOUT_MS = 60_000;

export const LINE_TIMING_USAGE = [
  "line-timing [options]: play lines in the web editor's preview and report how long after each click each part of the line shows",
  "  --project <dir>        play a real project instead of the fixture; needs --cases",
  "  --cases <line>:<clicks>[,<line>:<clicks>...]  the main.sd lines to play from, and how many clicks to follow each for",
  "  --browsers <n>         how many fresh browsers play the cases (default 1)",
  "  --repeat <n>           how many times each browser plays them (default 2)",
  "  --slow <n>             slow the page's own thread n times with the browser's CPU throttling, which does not reach its workers",
  `  --quiet-limit <pct>    CPU load at or over which a run is marked not quiet (default ${QUIET_LIMIT_PERCENT})`,
  "  --out <dir>            evidence directory (default: a new temporary directory)",
  "  --keep-frames          keep the frames read after each click",
  "  --headless             run headless; the default is a visible browser, whose frames and sound reach real devices",
];

export function parseCases(text) {
  return text.split(",").map((part) => {
    const [, line, clicks] = part.match(/^([1-9]\d*):([1-9]\d*)$/) ?? [];
    if (!line) throw new Error(`--cases takes <line>:<clicks>, separated by commas; got ${JSON.stringify(part)}`);
    return { line: Number(line), clicks: Number(clicks) };
  });
}

const isInside = (dir, parent) => {
  const relative = path.relative(parent, dir);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

export function parseLineTimingArgs(args) {
  const out = { browsers: 1, repeat: 2, slow: 1, quietLimit: QUIET_LIMIT_PERCENT, keepFrames: false, headed: true };
  const value = (i, name) => {
    const v = args[i + 1];
    if (v == null || v === "" || v.startsWith("--")) throw new Error(`${name} needs a value`);
    return v;
  };
  const count = (text, name) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be an integer of at least 1`);
    return n;
  };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--project":
        out.project = path.resolve(value(i++, name));
        break;
      case "--cases":
        out.cases = parseCases(value(i++, name));
        break;
      case "--browsers":
        out.browsers = count(value(i++, name), name);
        break;
      case "--repeat":
        out.repeat = count(value(i++, name), name);
        break;
      case "--slow": {
        out.slow = Number(value(i++, name));
        if (!(out.slow >= 1 && Number.isFinite(out.slow))) throw new Error("--slow must be a number of at least 1");
        break;
      }
      case "--quiet-limit":
        out.quietLimit = count(value(i++, name), name);
        break;
      case "--out":
        out.out = path.resolve(value(i++, name));
        break;
      case "--keep-frames":
        out.keepFrames = true;
        break;
      case "--headless":
        out.headed = false;
        break;
      default:
        throw new Error(`unknown line-timing argument ${name}`);
    }
  }
  if (out.project && !out.cases) throw new Error("--project needs --cases <line>:<clicks>");
  if (!out.project && out.cases) throw new Error("--cases needs --project; the fixture has lines of its own");
  if (out.project && !isInside(out.project, root) && out.out && isInside(out.out, root)) throw new Error("--out must be outside the repository when --project is, since the evidence holds the project's words and pictures");
  return out;
}

const playerFrame = (page) => page.frames().find((f) => f !== page.mainFrame() && /\/__player\//.test(f.url()));

async function sizeGameView(page) {
  const splitter = await page.locator('[aria-label="Resize script and preview panes"]').boundingBox();
  const iframe = page.locator("iframe").first();
  const pane = await iframe.boundingBox();
  const x = splitter.x + splitter.width / 2;
  const y = splitter.y + splitter.height / 4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - (GAME_VIEW.width - pane.width), y, { steps: 6 });
  await page.mouse.up();
  await sleep(800);
  const game = await iframe.boundingBox();
  if (Math.abs(game.width - GAME_VIEW.width) > 10) throw new Error(`the game view is ${Math.round(game.width)}x${Math.round(game.height)}, not ${GAME_VIEW.width} wide`);
}

async function openProject(page, url, project, deps) {
  await page.setViewportSize(PAGE_VIEW);
  await deps.openEditorPage(page, url);
  await deps.waitForApp(page);
  const seed = await deps.seedProject(page, project, { expectMainSd: true });
  if (seed.reason) throw new Error(`seed failed: ${seed.reason}`);
  await deps.reloadEditorPage(page);
  await deps.waitForApp(page);
  await deps.switchScreen(page, "logic", { followedByMain: true }).catch(() => {});
  await deps.switchScreen(page, "main").catch(() => {});
  await deps.scriptEditorPresent(page, 60_000);
  await deps.settleEditor(page, 120_000);
  const mount = await deps.waitForGame(page);
  if (!mount.mounted) throw new Error(`the game never mounted; try \`down\` then \`up\`${mount.error ? ` (${mount.error})` : ""}`);
  const program = await deps.waitForProgram(page, 180_000);
  if (!program.loaded) throw new Error("the player loaded no program within 180 s");
  await sizeGameView(page);
  const frame = playerFrame(page);
  if (!frame) throw new Error("no same-origin player frame; the line-timing command needs `up` without --cross-origin");
  await page.evaluate(gameStateWatch);
  return frame;
}

const expectFinish = (page) =>
  page.evaluate(() => {
    window.__pacingState.finished = null;
  });
const finished = (page) => page.evaluate(() => window.__pacingState.finished === true);

async function untilFinished(page, inGame, isShown, timeoutMs) {
  const by = Date.now() + timeoutMs;
  while (Date.now() < by) {
    const state = await inGame(lineState);
    if (isShown(state) && state.now - state.fired > SETTLED_MS && (await finished(page))) return true;
    await sleep(100);
  }
  return false;
}

export const slowNote = (factor) => `the page's own thread runs ${factor} times slower, and the browser cannot slow workers. The story's part of "click to received" and the picture work done in workers ran at full speed; only the page's part of them is slowed.`;

export function planCases(options, fixture) {
  if (options.project) return options.cases.map(({ line, clicks }) => ({ line, clicks, lines: null }));
  return [{ line: fixture.start, clicks: fixture.lines.length, lines: fixture.lines }];
}

export function checkLine(result, plan) {
  if (!plan) return result;
  const named = { ...result, kind: plan.kind };
  if (!result.failure && result.line !== plan.line) named.failure = `the click fired line ${result.line}, not line ${plan.line}`;
  return named;
}

async function playCase({ page, frame, inGame, plan, context, onResult }) {
  const stop = page.locator('[aria-label="Stop"]');
  if (await stop.count()) {
    await stop.first().click();
    await sleep(1200);
  }
  const scrub = await context.deps.clickLine(page, plan.line);
  if (!scrub.clicked || scrub.position?.line !== plan.line - 1) throw new Error(`the preview did not move to line ${plan.line}: ${JSON.stringify(scrub)}`);
  await sleep(1500);
  await inGame(lineProbe);
  await inGame(startLine);
  await expectFinish(page);
  await page.locator('[aria-label="Play From Here"]').click();
  if (!(await untilFinished(page, inGame, ({ fired }) => fired != null, FINISH_TIMEOUT_MS))) throw new Error(`line ${plan.line} never finished after Play From Here`);
  await inGame(stopLine);
  const game = frame.locator("#game");
  await game.hover();
  let after = plan.line;
  for (let n = 1; n <= plan.clicks; n++) {
    const planned = plan.lines?.[n - 1] ?? null;
    await sleep(500);
    await inGame(startLine);
    await sleep(200);
    await expectFinish(page);
    await game.click({ timeout: 10_000 });
    const done = await untilFinished(page, inGame, ({ click, fired }) => click != null && fired != null && fired >= click, PACING_DEFAULTS.fireTimeoutMs);
    const record = await inGame(stopLine);
    const result = checkLine(analyzeLine(record, { hasWords: Boolean(planned?.text) }), planned);
    if (!done) result.failure ??= "the line never finished";
    await onResult({ record, result, click: n, after });
    if (result.line == null) break;
    after = result.line;
  }
}

export function failureOf(result, after, planned) {
  const where = result.line != null ? `line ${result.script}:${result.line}` : planned ? `line ${planned}` : `the click after line ${after}`;
  return `${where}: ${result.failure}`;
}

async function runBrowser(browser, options, cases, out, report, deps) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-line-timing-"));
  const run = { browser, environment: null, quiet: null, sound: null, userAgent: null };
  report.runs.push(run);
  const played = new Set();
  let pageConsole = [];
  try {
    await deps.withEditor(
      async ({ page, url, consoleLines }) => {
        pageConsole = consoleLines;
        const frame = await openProject(page, url, options.project ?? path.join(LINE_TIMING_FIXTURE, "project"), deps);
        const inGame = (fn, arg) => frame.evaluate(({ source, arg }) => (0, eval)(`(${source})`)(window, arg), { source: fn.toString(), arg: arg ?? null });
        run.environment = await inGame(pacingEnvironment);
        run.userAgent = await page.evaluate(() => navigator.userAgent);
        const loadBefore = await sampleCpu(PACING_DEFAULTS.quietSampleMs);
        run.quiet = quietness(loadBefore, options.quietLimit);
        deps.log(`line-timing: browser ${browser}: ${run.quiet.verdict}`);
        const cdp = await page.context().newCDPSession(page);
        if (options.slow > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: options.slow });
        for (let round = 1; round <= options.repeat; round++) {
          for (const plan of cases) {
            const onResult = async ({ record, result, click, after }) => {
              const name = result.line == null ? null : `${result.script}:${result.line}`;
              const row = { browser, round, start: plan.line, click, slow: options.slow, firstTime: name != null && !played.has(name), loadBefore, ...result };
              for (const line of [name, ...(result.followedBy ?? [])]) if (line) played.add(line);
              report.results.push(row);
              run.sound = result.sound ?? run.sound;
              if (row.failure) report.failed.push(`browser ${browser} round ${round}, ${failureOf(row, after, plan.lines?.[click - 1]?.line)}`);
              const file = `browser-${browser}-round-${round}-from-${plan.line}-click-${String(click).padStart(2, "0")}`;
              if (options.keepFrames) fs.writeFileSync(path.join(out, `${file}.frames.json`), JSON.stringify(record));
              if (round === 1) await page.screenshot({ path: path.join(out, `${file}.png`) }).catch(() => {});
              deps.log(`line-timing: browser ${browser} round ${round} ${name ?? `click ${click}`}: first change ${row.firstChange ?? "-"} ms after the click, first letter ${row.firstLetter ?? "-"} ms after the line fired${row.failure ? ` FAILED ${row.failure}` : ""}`);
            };
            await playCase({ page, frame, inGame, plan, context: { deps }, onResult });
          }
        }
        await cdp.detach().catch(() => {});
      },
      { headless: !options.headed, launch: privateLaunch(deps, path.join(scratch, "profile")) },
    );
  } catch (error) {
    report.failed.push(`browser ${browser}: ${String(error?.stack ?? error)}`);
  } finally {
    run.consoleErrors = pageConsole.filter((l) => /error/i.test(l)).slice(-10);
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

export async function lineTiming(args, deps) {
  let options;
  try {
    options = parseLineTimingArgs(args);
  } catch (error) {
    return deps.die([error.message, "", ...LINE_TIMING_USAGE].join("\n"));
  }
  const cases = planCases(options, options.project ? null : readFixture(LINE_TIMING_FIXTURE));
  const out = options.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "impower-line-timing-out-"));
  if (fs.existsSync(path.join(out, "report.json"))) return deps.die(`Evidence directory already used: ${out}`);
  fs.mkdirSync(out, { recursive: true });
  let commit = null;
  try {
    commit = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { cwd: root, encoding: "utf8", windowsHide: true }).trim();
  } catch {}
  const report = {
    surface: "web editor preview",
    project: options.project ?? "fixture",
    commit,
    machine: { platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model ?? null, cores: os.cpus().length },
    headed: options.headed,
    slow: options.slow,
    ...(options.slow > 1 ? { slowNote: slowNote(options.slow) } : {}),
    cases: cases.map(({ line, clicks }) => ({ line, clicks })),
    runs: [],
    results: [],
    failed: [],
  };
  for (let browser = 1; browser <= options.browsers; browser++) await runBrowser(browser, options, cases, out, report, deps);
  report.portraits = portraitFades(report.results);
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2));
  deps.log(formatReport(report));
  deps.log(`report: ${path.join(out, "report.json")}`);
  if (report.failed.length) process.exitCode = 1;
  return report;
}
