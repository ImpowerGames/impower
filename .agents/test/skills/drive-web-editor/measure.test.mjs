#!/usr/bin/env node

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as measureModule from "../../../skills/drive-web-editor/measure.mjs";
import { systemTemp, worktreeTempDir } from "../../../skills/drive-web-editor/worktree-temp.mjs";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { LOADED_PERCENT, startLoad } from "../../../../scripts/bench/quiet-machine.mjs";
import { acquire, acquireWaiting, slotFile } from "../../../../scripts/test-suite-process.mjs";

const { analyzeBurst, attributeClickSample, attributeEditSample, attributePreviewSample, measure: measureCommand, overBudget, parseMeasureArgs, runFailed, phaseName, replacedSpan, summarize, summarizeBurst } = measureModule;
const { STRUCTURAL_KEYS, STRUCTURAL_TEXT } = measureModule;
const attributeStructuralSample = (...args) => measureModule.attributeStructuralSample(...args);
const restoreSpan = (...args) => measureModule.restoreSpan(...args);

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

await check("a project run needs a line and a word, and takes the defaults otherwise", () => {
  assert.deepEqual(parseMeasureArgs(["--project", "rb", "--line", "3515", "--word", "concerned"]), {
    project: "rb",
    line: 3515,
    word: "concerned",
    samples: 10,
    warmup: 2,
    edit: false,
    timeout: 20000,
    settle: 1500,
    wait: 600,
    headed: false,
  });
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--line", "3515"]), /--line and --word/);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--word", "x"]), /--line and --word/);
});

await check("the fixture run needs nothing else, and excludes --project", () => {
  const parsed = parseMeasureArgs(["--fixture", "--edit", "--samples", "12", "--warmup", "0", "--json", "out.json", "--headed"]);
  assert.equal(parsed.fixture, true);
  assert.equal(parsed.edit, true);
  assert.equal(parsed.samples, 12);
  assert.equal(parsed.warmup, 0);
  assert.equal(parsed.json, "out.json");
  assert.equal(parsed.headed, true);
  assert.equal(parsed.line, undefined);
  assert.throws(() => parseMeasureArgs(["--fixture", "--project", "rb", "--line", "1", "--word", "x"]), /exclusive/);
  assert.throws(() => parseMeasureArgs([]), /--project .* or --fixture/);
});

await check("a flag with a missing, empty or flag-shaped value is refused, not skipped", () => {
  assert.throws(() => parseMeasureArgs(["--project"]), /--project needs a value/);
  assert.throws(() => parseMeasureArgs(["--project", "", "--line", "1", "--word", "x"]), /--project needs a value/);
  assert.throws(() => parseMeasureArgs(["--project", "--fixture"]), /--project needs a value/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--samples", "0"]), /--samples must be an integer of at least 1/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--line", "2.5"]), /--line must be an integer/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--sample", "3"]), /unknown measure argument --sample/);
});

const TARGET = { uri: "file:///main.sd", line: 3514 };
const preview = (events) => attributePreviewSample(events, TARGET);
const key = (t, k = "ArrowDown") => ({ t, kind: "key", key: k });
const request = (t, n, edit = "raffles_shy") => ({ t, kind: "request", request: n, state: "focus", edit });
const state = (t, n, status, extra = {}) => ({ t, kind: "state", completion: n == null ? null : { request: n, status }, position: { uri: "file:///main.sd", line: 3514 }, programVersion: 7, ...extra });
const beat = (n, received, fired, painted, line = 3515) => [
  { t: received, kind: "received", beat: `main.sd:${line} #${n}` },
  ...(fired == null ? [] : [{ t: fired, kind: "fired", beat: `main.sd:${line} #${n}` }]),
  ...(painted == null ? [] : [{ t: painted, kind: "painted", beat: `main.sd:${line} #${n}`, portraits: [] }]),
];
const measure = (start, dur, name) => ({ t: start + dur, kind: "measure", name, start, dur });

await check("the result is the beat of the state whose completion.request is the key's own request", () => {
  const sample = preview([
    key(100),
    request(104, 42),
    state(110, 42, "preparing"),
    ...beat(1, 620, 640, 650),
    state(700, 42, "showing"),
    measure(120, 300, "player workspace previewCompile file:///local/main.sd"),
    measure(430, 50, "game/updateProgram"),
    measure(800, 90, "game/updateProgram"),
    { t: 500, kind: "longtask", start: 500, dur: 180.4 },
  ]);
  assert.equal(sample.failure, undefined);
  assert.equal(sample.request, 42);
  assert.equal(sample.status, "showing");
  assert.equal(sample.ms, 550);
  assert.equal(sample.showing, 600);
  assert.equal(sample.keyToRequest, 4);
  assert.equal(sample.edit, "raffles_shy");
  assert.deepEqual(sample.phases, { "player workspace previewCompile": 300, "game/updateProgram": 50 });
  assert.deepEqual(sample.longtasks, [180]);
});

await check("a late answer to an earlier request is never counted for this key", () => {
  const sample = preview([state(90, 41, "showing"), key(100), request(104, 42), ...beat(1, 140, 160, 170), state(150, 41, "showing"), ...beat(2, 890, 905, 910), state(900, 42, "showing")]);
  assert.equal(sample.request, 42);
  assert.equal(sample.showing, 800);
  assert.equal(sample.ms, 810, "the earlier request's beat, painted after the key, is not this key's");
  const unanswered = preview([key(100), request(104, 42), state(150, 41, "showing")]);
  assert.match(unanswered.failure, /no preview\/didChangeGameState answered request 42/);
  assert.equal(unanswered.ms, undefined);
});

await check("the page watcher reads the player's batch received and fired marks, and no other entry (I-3638)", () => {
  const read = (name) => measureModule.BATCH_MARK.exec(name)?.slice(1) ?? null;
  assert.deepEqual(read("batch received main.sd:14 #3"), ["received", "main.sd:14 #3"]);
  assert.deepEqual(read("batch fired main.sd:14 #3"), ["fired", "main.sd:14 #3"]);
  assert.equal(read("batch ready main.sd:14 #3"), null);
  assert.equal(read("batch wait main.sd:14 #3"), null);
  assert.equal(read("beat fired main.sd:14 #3"), null);
});

await check("a suggestion ends at the first frame that shows its beat, after the showing state or before it (I-3488)", () => {
  const wait = measure(690, 58, "batch wait main.sd:3515 #1");
  const after = preview([key(100), request(104, 42), ...beat(1, 690, 748, 755), wait, state(700, 42, "showing")]);
  assert.deepEqual([after.failure, after.ms, after.fired, after.showing, after.beatLine], [undefined, 655, 648, 600, 3515]);
  assert.deepEqual(after.phases, { "batch wait": 58 });
  const before = preview([key(100), request(104, 42), ...beat(1, 620, 640, 655), state(700, 42, "showing")]);
  assert.deepEqual([before.ms, before.fired, before.showing], [555, 540, 600]);
  const late = preview([key(100), request(104, 42), state(700, 42, "showing"), ...beat(1, 715, 740, 755)]);
  assert.deepEqual([late.failure, late.ms, late.fired, late.showing], [undefined, 655, 640, 600], "a full display's beat reaches the page after the state");
  const summary = summarize([after, before]);
  assert.deepEqual([summary.ms.max, summary.fired.max, summary.showing.max], [655, 648, 600]);
});

await check("a suggestion whose beat never came, never fired or was never painted is a failure with that cause (I-3488)", () => {
  const answered = [key(100), request(104, 42), state(700, 42, "showing")];
  const none = preview([...answered, ...beat(1, 50, 60, 70)]);
  assert.match(none.failure, /request 42 brought no beat, so the key painted nothing/);
  assert.deepEqual([none.ms, none.showing], [undefined, 600]);
  assert.match(preview([...answered, ...beat(1, 650)]).failure, /beat of line 3515 was received, and it never fired/);
  assert.match(preview([...answered, ...beat(1, 650, 710)]).failure, /no frame finished after the beat of line 3515 fired/);
});

await check("a sample without a request, or answered unavailable, is a failure with its reason", () => {
  assert.match(preview([key(100)]).failure, /produced no textDocument\/previewCompletion/);
  assert.match(preview([request(90, 3)]).failure, /no ArrowDown keydown/);
  assert.match(preview([key(100), { t: 101, kind: "request", request: 5, state: "close" }]).failure, /produced no textDocument/);
  const unavailable = preview([key(100), request(101, 5), state(300, 5, "unavailable")]);
  assert.equal(unavailable.status, "unavailable");
  assert.match(unavailable.failure, /reported request 5 unavailable/);
});

await check("an accepted edit is timed from its compile's start to the first newer program painted", () => {
  const sample = attributeEditSample(
    [
      key(100, "Enter"),
      state(150, null, null, { programVersion: 7 }),
      measure(320, 400, "player workspace compile file:///local/main.sd"),
      state(900, null, null, { programVersion: 8, position: null }),
      state(1000, null, null, { programVersion: 8 }),
    ],
    7,
    TARGET,
  );
  assert.equal(sample.failure, undefined);
  assert.equal(sample.programVersion, 8);
  assert.equal(sample.ms, 680);
  assert.equal(sample.msFromKey, 900);
  assert.equal(sample.debounce, 220);
  assert.equal(sample.msFromKey - sample.debounce, sample.ms);
  assert.deepEqual(sample.phases, { "player workspace compile": 400 });
  assert.match(attributeEditSample([key(100, "Enter"), state(1000, null, null, { programVersion: 8 })], 7, TARGET).failure, /no workspace compile/);
  assert.match(attributeEditSample([key(100, "Enter"), measure(320, 400, "player workspace compile x"), state(1000, null, null, { programVersion: 7 })], 7, TARGET).failure, /newer than version 7/);
});

await check("each sample says how its display went, and the summary counts the paths (#657)", () => {
  const beatOnly = preview([key(100), request(104, 42), measure(300, 0, "player displayPreview path beat"), ...beat(1, 650, 660, 670), state(700, 42, "showing")]);
  assert.deepEqual(beatOnly.paths, ["beat"]);
  assert.deepEqual(beatOnly.phases, {});
  const full = preview([key(100), request(104, 43), measure(300, 0, "player displayPreview path full swap"), ...beat(1, 650, 660, 670), state(700, 43, "showing")]);
  assert.deepEqual(full.paths, ["full swap"]);
  const edit = attributeEditSample(
    [key(100, "Enter"), measure(320, 40, "player workspace compile x"), measure(500, 0, "player displayPreview path full checkpoint"), state(900, null, null, { programVersion: 8 })],
    7,
    TARGET,
  );
  assert.deepEqual(edit.paths, ["full checkpoint"]);
  assert.deepEqual(summarize([beatOnly, beatOnly, full, { ms: 5 }, { failure: "x", paths: ["beat"] }]).paths, { beat: 2, "full swap": 1, unrecorded: 1 });
});

await check("the summary counts failures and takes min, median and max over the rest", () => {
  const summary = summarize([{ ms: 300, phases: { a: 10 } }, { ms: 100, phases: { a: 30 } }, { failure: "x" }, { ms: 200, phases: {} }]);
  assert.equal(summary.samples, 4);
  assert.equal(summary.failures, 1);
  assert.deepEqual(summary.ms, { min: 100, median: 200, max: 300 });
  assert.deepEqual(summary.phases.a, { min: 0, median: 10, max: 30 });
  assert.equal(summarize([{ failure: "x" }]).ms, null);
});

await check("a mixed run summarizes each clock over the passing samples that carry it", () => {
  const edit = (at) =>
    attributeEditSample([key(100, "Enter"), measure(100 + at, 30, "player workspace compile x"), state(100 + at + 60, null, null, { programVersion: 8 })], 7, TARGET);
  const summary = summarize([edit(200), edit(250), edit(220), { failure: "x", ms: 1, msFromKey: 1, debounce: 1 }, { ms: 90, keyToRequest: 4 }]);
  assert.equal(summary.failures, 1);
  assert.deepEqual(summary.ms, { min: 60, median: 60, max: 90 });
  assert.deepEqual(summary.msFromKey, { min: 260, median: 280, max: 310 });
  assert.deepEqual(summary.debounce, { min: 200, median: 220, max: 250 });
  assert.deepEqual(summary.keyToRequest, { min: 4, median: 4, max: 4 });
  assert.equal("debounce" in summarize([{ ms: 90, keyToRequest: 4 }]), false);
});

await check("measure names lose their document URI, and a replaced word is found between its neighbours", () => {
  assert.equal(phaseName("player workspace previewCompile file:///local/main.sd"), "player workspace previewCompile");
  assert.equal(phaseName("game/preview"), "game/preview");
  const line = "      [[raffles_concerned:gloves]]";
  assert.deepEqual(replacedSpan(line, "concerned", "      [[raffles_shy:gloves]]"), { start: 16, text: "shy" });
  assert.deepEqual(replacedSpan(line, "concerned", "      [[raffles_:gloves]]"), { start: 16, text: "" });
  assert.equal(replacedSpan(line, "concerned", "      [[bunny_shy]]"), null);
});

await check("an answer or an edit painted on another line is a failure naming both lines", () => {
  const moved = preview([key(100), request(104, 42), state(700, 42, "showing", { position: { uri: "file:///main.sd", line: 0 } })]);
  assert.equal(moved.ms, undefined);
  assert.match(moved.failure, /request 42 was painted at file:\/\/\/main\.sd line 1, not file:\/\/\/main\.sd line 3515/);
  const otherFile = preview([key(100), request(104, 42), state(700, 42, "showing", { position: { uri: "file:///other.sd", line: 3514 } })]);
  assert.match(otherFile.failure, /painted at file:\/\/\/other\.sd line 3515/);
  const edit = attributeEditSample([key(100, "Enter"), measure(320, 400, "player workspace compile x"), state(1000, null, null, { programVersion: 8, position: { uri: "file:///main.sd", line: 12 } })], 7, TARGET);
  assert.equal(edit.ms, undefined);
  assert.match(edit.failure, /program 8 was painted at file:\/\/\/main\.sd line 13, not file:\/\/\/main\.sd line 3515/);
  assert.equal(summarize([moved, edit]).failures, 2);
});

const measureDirs = () => [worktreeTempDir(), systemTemp()].flatMap((dir) => fs.readdirSync(dir)).filter((d) => /^impower-(measure|profile)-/.test(d));
function withPlayer(page, { controlled = [true, true], files = [] } = {}) {
  const readings = [...controlled];
  const inFrame = (fn) => {
    const value = readings.length > 1 ? readings.shift() : readings[0];
    const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { controller: value ? {} : null } } });
    try {
      return fn();
    } finally {
      if (had) Object.defineProperty(globalThis, "navigator", had);
      else delete globalThis.navigator;
    }
  };
  const waits = [];
  const frame = {
    evaluate: async (fn) => inFrame(fn),
    waitForFunction: async (fn, arg, { timeout }) => {
      waits.push(timeout);
      if (!inFrame(fn)) throw new Error("timed out");
    },
  };
  return Object.assign(page, {
    waits,
    $: async () => ({ contentFrame: async () => frame }),
    on: (event, listener) => {
      if (event !== "response") return;
      for (const [url, fromServiceWorker] of files) listener({ url: () => url, fromServiceWorker: () => fromServiceWorker });
    },
  });
}

const machineAt = (...loads) => {
  const readings = [...loads];
  return { acquire: async () => ({ release: () => {} }), startLoad: () => () => (readings.length > 1 ? readings.shift() : readings[0]), pause: async () => {} };
};

async function runMeasure(args, overrides, player) {
  const logged = [];
  const launches = [];
  const deps = {
    withEditor: async (fn, options) => {
      launches.push(options);
      return fn({ page: {}, url: "http://localhost:1", consoleLines: ["[error] the player threw", "[log] fine"] });
    },
    openEditorPage: async () => {},
    reloadEditorPage: async () => {},
    waitForApp: async () => {},
    seedProject: async () => ({ files: 3 }),
    switchScreen: async () => {},
    scriptEditorPresent: async () => ({ present: true }),
    settleEditor: async () => {},
    waitForGame: async () => ({ mounted: true }),
    waitForProgram: async () => ({ loaded: true }),
    machine: machineAt(5),
    log: (text) => logged.push(text),
    die: (text) => {
      throw new Error(`die: ${text}`);
    },
    ...overrides,
  };
  const open = deps.withEditor;
  deps.withEditor = (fn, options) => open((session) => fn({ ...session, page: withPlayer(session.page, player) }), options);
  const before = measureDirs();
  const exitCode = process.exitCode;
  try {
    const report = await measureCommand(args, deps);
    return { report, exitCode: process.exitCode, logged, launches, leftover: measureDirs().filter((d) => !before.includes(d)) };
  } finally {
    process.exitCode = exitCode;
  }
}

await check("a seed that fails stops the run nonzero, with the page's console errors and nothing left behind", async () => {
  const json = path.join(os.tmpdir(), `measure-test-${process.pid}.json`);
  try {
    const run = await runMeasure(["--project", "rb", "--line", "3515", "--word", "concerned", "--json", json], { seedProject: async () => ({ reason: "main.sd is missing" }) });
    assert.equal(run.report.error, "seed failed: main.sd is missing");
    assert.deepEqual(run.report.consoleErrors, ["[error] the player threw"]);
    assert.equal(run.exitCode, 1);
    assert.deepEqual(run.leftover, []);
    assert.equal(typeof run.launches[0].launch, "function");
    assert.equal(JSON.parse(fs.readFileSync(json, "utf8")).error, "seed failed: main.sd is missing");
    assert.equal(JSON.parse(run.logged[0]).summary.samples, 0);
  } finally {
    fs.rmSync(json, { force: true });
  }
});

await check("a game that never mounts, or a program that never loads, stops the run with that cause", async () => {
  const unmounted = await runMeasure(["--fixture"], { waitForGame: async () => ({ mounted: false, error: "the editor was on another screen" }) });
  assert.match(unmounted.report.error, /the game never mounted.*on the reload retry: the editor was on another screen/);
  assert.equal(unmounted.report.gameMounted, false);
  assert.equal(unmounted.exitCode, 1);
  assert.deepEqual(unmounted.leftover, [], "the generated fixture is removed too");
  const unloaded = await runMeasure(["--fixture"], { waitForProgram: async () => ({ loaded: false, errors: 2 }) });
  assert.match(unloaded.report.error, /loaded no program within 180 s; the open document has 2 error\(s\)/);
  assert.equal(unloaded.exitCode, 1);
});

await check("any failed sample fails the run, a warm-up one included, as do an error and an unrestored line", () => {
  const ok = { samples: [{ warmup: true, ms: 1 }, { ms: 2 }], restoredMatches: true };
  assert.equal(runFailed(ok), false);
  assert.equal(runFailed({ ...ok, samples: [{ warmup: true, failure: "painted elsewhere" }, { ms: 2 }] }), true);
  assert.equal(runFailed({ ...ok, samples: [{ warmup: true, ms: 1 }, { failure: "x" }] }), true);
  assert.equal(runFailed({ ...ok, error: "seed failed" }), true);
  assert.equal(runFailed({ ...ok, restoredMatches: false }), true);
});

function scriptedPage(lineText, paints, { beatsLast = false, lateRefusal = false } = {}) {
  const uri = "file://local/main.sd";
  const text = [...Array(3514).fill(""), lineText].join("\n");
  let clock = 0;
  let pending = [];
  const held = [];
  let pressed = 0;
  const page = {
    evaluate: async (fn, arg) => {
      const source = String(fn);
      if (arg?.method === "editor/read") return { textDocument: { uri, text } };
      if (arg?.method) return undefined;
      if (source.includes("PerformanceObserver")) return 1;
      if (source.includes("performance.mark")) return undefined;
      if (source.includes("splice")) return pending.splice(0);
      if (source.includes("__measureState")) return 7;
      throw new Error(`unexpected evaluate: ${source.slice(0, 80)}`);
    },
    waitForTimeout: async () => {},
    waitForFunction: async (predicate, arg) => {
      globalThis.window = { __measureLog: pending };
      try {
        if (predicate(arg)) return;
        pending.push(...held.splice(0));
        if (!predicate(arg)) throw new Error("timed out");
      } finally {
        delete globalThis.window;
      }
    },
    keyboard: {
      type: async () => {},
      press: async (key) => {
        clock += 1000;
        if (key !== "ArrowDown") return;
        const request = ++pressed;
        const line = paints.shift() ?? 3514;
        (beatsLast ? held : pending).push(...beat(request, clock + 380, clock + 420, clock + 430));
        if (lateRefusal) pending.push({ t: clock + 50, kind: "state", completion: { request: request - 1, status: "unavailable" } });
        pending.push({ t: clock, kind: "key", key }, { t: clock + 5, kind: "request", request, state: "focus" }, { t: clock + 400, kind: "state", completion: { request, status: "showing" }, position: { uri, line }, programVersion: 7 });
      },
    },
  };
  return page;
}

await check("the command fails a run whose warm-up sample was painted elsewhere, though the measured one passed", async () => {
  const line = "      [[raffles_concerned:gloves]]";
  const surface = { popupPresent: true, selected: "raffles_shy", options: ["raffles_shy"] };
  const page = scriptedPage(line, [0, 3514]);
  const run = await runMeasure(["--project", "rb", "--line", "3515", "--word", "concerned", "--warmup", "1", "--samples", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page, url: "http://localhost:1", consoleLines: [] }),
    waitLanguageSurface: async () => surface,
    readLanguageSurface: async () => surface,
  });
  assert.equal(run.report.error, undefined, run.report.error);
  assert.equal(run.report.restoredMatches, true);
  assert.equal(run.report.samples.length, 2);
  assert.match(run.report.samples[0].failure, /painted at file:\/\/local\/main\.sd line 1/);
  assert.equal(run.report.samples[1].ms, 430);
  assert.equal(run.report.samples[1].showing, 400);
  assert.equal(run.report.summary.failures, 0);
  assert.equal(run.report.summary.warmupFailures, 1);
  assert.equal(run.exitCode, 1);
  const clean = await runMeasure(["--project", "rb", "--line", "3515", "--word", "concerned", "--warmup", "1", "--samples", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: scriptedPage(line, [3514, 3514]), url: "http://localhost:1", consoleLines: [] }),
    waitLanguageSurface: async () => surface,
    readLanguageSurface: async () => surface,
  });
  assert.equal(clean.report.summary.warmupFailures, 0);
  assert.notEqual(clean.exitCode, 1);
});

const suggestionRun = (player, extra = [], overrides = {}, scripted = {}) => {
  const surface = { popupPresent: true, selected: "raffles_shy", options: ["raffles_shy"] };
  const page = scriptedPage("      [[raffles_concerned:gloves]]", [], scripted);
  return runMeasure(["--project", "rb", "--line", "3515", "--word", "concerned", "--warmup", "0", "--samples", "1", "--settle", "0", ...extra], {
    withEditor: async (fn) => fn({ page, url: "http://localhost:1", consoleLines: [] }),
    waitLanguageSurface: async () => surface,
    readLanguageSurface: async () => surface,
    ...overrides,
  }, player).then((run) => ({ ...run, page }));
};
const FILE = "http://localhost:1/file:/local/hero.svg?v=1";

await check("a suggestion run waits for its beat when the showing state comes first (I-3488)", async () => {
  const { report } = await suggestionRun({}, [], {}, { beatsLast: true });
  assert.deepEqual(report.samples.map((s) => [s.failure, s.ms, s.showing]), [[undefined, 430, 400]]);
  const refused = await suggestionRun({}, [], {}, { beatsLast: true, lateRefusal: true });
  assert.deepEqual(refused.report.samples.map((s) => [s.failure, s.ms, s.showing]), [[undefined, 430, 400]], "an earlier request's late refusal does not end the wait");
});

await check("a run whose service worker answers every file request carries no warning (I-3536)", async () => {
  const { report, page, exitCode } = await suggestionRun({ files: [[FILE, true], ["http://localhost:1/src/main.ts?from=/file:/", false], ["data:image/png;base64,AA", false], ["blob:http://localhost:1/file:/x", false]] });
  assert.equal(report.error, undefined, report.error);
  assert.deepEqual(report.serviceWorker, { controlledBefore: true, controlledAfter: true, devServerFiles: 0 });
  assert.equal("warning" in report, false);
  assert.equal("warning" in report.summary, false);
  assert.deepEqual(page.waits, [measureModule.PLAYER_WORKER_LIMIT_MS]);
  assert.notEqual(exitCode, 1);
});

await check("a run in which the dev server answered file requests itself warns with their number (I-3536)", async () => {
  const { report, logged } = await suggestionRun({ files: [[FILE, false], [FILE, true], [FILE, false]] });
  assert.equal(report.samples.length, 1);
  assert.equal(report.warning, "the dev server answered 2 file requests itself: the numbers are not a measurement of the editor, so do not use them");
  const printed = JSON.parse(logged.at(-1));
  assert.equal(printed.warning, report.warning);
  assert.equal(printed.summary.warning, report.warning);
  assert.match((await suggestionRun({ files: [[FILE, false]] })).report.warning, /answered 1 file request itself/);
});

await check("a run that lost its controller by the last sample warns (I-3536)", async () => {
  const { report } = await suggestionRun({ controlled: [true, false] });
  assert.equal(report.samples.length, 1);
  assert.match(report.warning, /^the player page had no service worker controller after the last sample: the numbers are not a measurement of the editor/);
});

await check("a run whose player never gets a controller takes no sample, and ends with the reason and the warning (I-3536)", async () => {
  const { report, exitCode } = await suggestionRun({ controlled: [false], files: [[FILE, false]] });
  assert.equal(report.error, "no service worker controlled the player page within 60 s, so the dev server answers its file requests; no sample was taken");
  assert.deepEqual(report.samples, []);
  assert.match(report.warning, /^the player page had no service worker controller before the first sample, and the dev server answered 1 file request itself: the numbers are not/);
  assert.equal(exitCode, 1);
});

await check("every report carries the CPU load before and during its run, and one over the limit is marked loaded, its budget inconclusive (I-3488)", async () => {
  const quiet = await suggestionRun({}, ["--budget", "500"]);
  assert.deepEqual(quiet.report.load, { before: 5, during: 5, threshold: LOADED_PERCENT, loaded: false });
  assert.equal(quiet.report.overBudget, false);
  assert.equal("warning" in quiet.report, false);
  assert.notEqual(quiet.exitCode, 2);
  assert.equal((await suggestionRun({}, ["--budget", "1"])).exitCode, 1);
  for (const loads of [[90, 5], [5, 90]]) {
    for (const budget of ["500", "1"]) {
      const { report, logged, exitCode } = await suggestionRun({}, ["--budget", budget], { machine: machineAt(...loads) });
      assert.deepEqual(report.load, { before: loads[0], during: loads[1], threshold: LOADED_PERCENT, loaded: true });
      assert.equal(report.overBudget, "inconclusive");
      assert.equal(exitCode, 2, "a loaded run neither passes nor fails its budget");
      assert.match(JSON.parse(logged.at(-1)).summary.warning, /the timings are inconclusive/);
    }
  }
  const stopped = await runMeasure(["--fixture"], { waitForGame: async () => ({ mounted: false }), machine: machineAt(90) });
  assert.deepEqual([stopped.report.load, stopped.exitCode], [{ before: 90, during: null, threshold: LOADED_PERCENT, loaded: true }, 1]);
});

await check("the load is the busy share of the processors' time between two readings (I-3488)", () => {
  const readings = [{ busy: 100, all: 1000 }, { busy: 350, all: 2000 }];
  assert.equal(startLoad(() => readings.shift())(), 25);
  assert.equal(startLoad(() => ({ busy: 1, all: 1 }))(), null);
});

await check("a measurement waits for the run that holds the machine, or stops with its name, and then holds the machine alone (I-3488)", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "measure-reservation-"));
  const store = { root, census: () => [], memory: () => 8192 };
  const machine = { ...machineAt(5), acquire: (run, options) => acquireWaiting(run, { ...options, ...store, pollMs: 10 }) };
  try {
    const holder = acquire("the holding suite", store);
    await assert.rejects(suggestionRun({}, ["--wait", "0"], { machine }), /die: no measurement was taken: .*the holding suite \(writer, slot 1, reserved\).*take the measurement once they finish/);
    let beside;
    const waited = await suggestionRun({}, ["--wait", "60"], {
      machine: {
        ...machine,
        acquire: (run, options) =>
          machine.acquire(run, {
            ...options,
            onWait: (row) => {
              for (const waiting of [row, { waiting: "guard", detail: "guard 1 held" }, row, { waiting: "guard", detail: "guard 2 held" }, { waiting: "memory", detail: "Free memory 900 MB", holders: [] }, { waiting: "memory", detail: "Free memory 901 MB", holders: [] }]) options.onWait(waiting);
              if (fs.existsSync(holder.file)) holder.release();
            },
          }),
        pause: async () => {
          try {
            acquire("a suite started beside it", store).release();
          } catch (error) {
            beside = error;
          }
        },
      },
    });
    assert.match(waited.logged[0], /^waiting up to 60 s for the machine: A measurement runs alone/);
    assert.equal(waited.logged.filter((line) => line.startsWith("waiting")).length, 3, "each state it waits in is said once");
    assert.equal(waited.report.samples[0].ms, 430);
    assert.equal(beside.waitable, "reservation");
    assert.match(beside.message, /A measurement holds the machine alone: driver\.mjs measure, process \d+/);
    assert.equal(fs.existsSync(slotFile(root, 1)), false, "the measurement gives the machine back");
    await assert.rejects(suggestionRun({}, [], { machine, log: () => { throw new Error("stdout closed"); } }), /stdout closed/);
    assert.equal(fs.existsSync(slotFile(root, 1)), false, "a measurement that throws gives the machine back too");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

await check("a burst needs a line but no word, and excludes --edit", () => {
  const parsed = parseMeasureArgs(["--project", "rb", "--line", "3516", "--burst", "--text", " ab"]);
  assert.equal(parsed.burst, true);
  assert.equal(parsed.text, " ab");
  assert.equal(parsed.word, undefined);
  assert.equal(parseMeasureArgs(["--fixture", "--burst"]).burst, true);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--burst"]), /--burst needs --line/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--burst", "--edit"]), /exclusive/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--text", "x"]), /--text needs --burst/);
});

await check("a structural run needs a line but no word, takes one line of text, and excludes --edit and --burst (#1672)", () => {
  const parsed = parseMeasureArgs(["--project", "rb", "--line", "3514", "--structural"]);
  assert.equal(parsed.structural, true);
  assert.equal(parsed.word, undefined);
  assert.equal(parsed.text, undefined, "the default text is applied by the run");
  assert.equal(STRUCTURAL_TEXT, "Just one more thing.");
  assert.equal(parseMeasureArgs(["--fixture", "--structural", "--text", "Wait."]).text, "Wait.");
  assert.equal(parseMeasureArgs(["--fixture", "--structural", "--screenshots", "shots"]).screenshots, "shots");
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--structural"]), /--project --structural needs --line/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--text"]), /--text needs a value/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--text", "  "]), /--text is one line of text/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--text", "a\nb"]), /--text is one line of text/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--edit"]), /exclusive/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--burst"]), /exclusive/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--screenshots", "shots"]), /--screenshots needs --structural/);
  assert.equal(parseMeasureArgs(["--fixture", "--structural", "--indent", "4"]).indent, 4);
  assert.throws(() => parseMeasureArgs(["--fixture", "--structural", "--indent", "-2"]), /--indent must be an integer of at least 0/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--indent", "4"]), /--indent needs --structural/);
});

await check("a structural sample is timed from its compile to the first newer program painted at the caret's line", () => {
  const insert = attributeStructuralSample(
    [
      { t: 100, ts: 100, kind: "key", key: "insertText" },
      measure(200, 40, "player workspace compile x"),
      measure(260, 0, "player displayPreview path full scenes"),
      state(300, null, null, { programVersion: 8, position: { uri: "file:///main.sd", line: 3515 } }),
    ],
    7,
    { uri: "file:///main.sd", line: 3515 },
    "insert",
  );
  assert.equal(insert.failure, undefined);
  assert.equal(insert.direction, "insert");
  assert.equal(insert.ms, 100);
  assert.equal(insert.msFromKey, 200);
  assert.equal(insert.debounce, 100);
  assert.deepEqual(insert.paths, ["full scenes"]);
  const remove = attributeStructuralSample([key(100, "Backspace"), measure(200, 40, "player workspace compile x"), state(300, null, null, { programVersion: 9 })], 8, TARGET, "remove");
  assert.equal(remove.direction, "remove");
  assert.equal(remove.ms, 100);
  const stale = attributeStructuralSample([key(100, "Backspace"), measure(200, 40, "player workspace compile x"), state(300, null, null, { programVersion: 9, position: { uri: "file:///main.sd", line: 3515 } })], 8, TARGET, "remove");
  assert.match(stale.failure, /painted at file:\/\/\/main\.sd line 3516, not file:\/\/\/main\.sd line 3515/);
  assert.match(attributeStructuralSample([key(100, "Enter")], 7, TARGET, "insert").failure, /no insertText keydown/);
  assert.match(attributeStructuralSample([], 7, TARGET, "sideways").failure, /unknown structural direction sideways/);
  assert.deepEqual(STRUCTURAL_KEYS, { insert: "insertText", remove: "Backspace" });
});

await check("the restoring edit replaces whole lines, with a line break no input handler rewrites, as a protocol range", () => {
  assert.equal(restoreSpan("a\nb\n", "a\nb\n"), null);
  assert.deepEqual(restoreSpan("a\n  b\n  x\n  c\n", "a\n  b\n  c\n"), { range: { start: { line: 2, character: 0 }, end: { line: 3, character: 0 } }, text: "" });
  assert.deepEqual(restoreSpan("a\nc\n", "a\nb\nc\n"), { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: "b\n" });
  assert.deepEqual(restoreSpan("x\n  [hero]]\n  y", "x\n  [[hero]]\n  y"), { range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, text: "  [[hero]]\n" });
  assert.deepEqual(restoreSpan("x\nsay hello", "x\nsay hi"), { range: { start: { line: 0, character: 1 }, end: { line: 1, character: 9 } }, text: "\nsay hi" });
  assert.deepEqual(restoreSpan("say hello there", "say hi there"), { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 15 } }, text: "say hi there" });
  const apply = (text, { range, text: put }) => {
    const lines = text.split("\n");
    const offset = (p) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
    return text.slice(0, offset(range.start)) + put + text.slice(offset(range.end));
  };
  for (const [current, original] of [["", "x"], ["x", ""], ["aaa", "aa"], ["ab\nab", "ab"], ["l1\nl2\nNEW\nl3", "l1\nl2\nl3"], ["l1\nl2", "l1\nl2\nl3\n"], ["l1\nl2\nl3\n", "l1\nl2"], ["a\n[b]]\nc\n", "a\n[[b]]\nc\n"], ["\n\n", "\n"]]) {
    const span = restoreSpan(current, original);
    assert.equal(apply(current, span), original, JSON.stringify([current, original]));
    assert.ok(span.text === "" || span.text.includes("\n") || span.text === original, JSON.stringify(span));
  }
});

function structuralPage(lineText, { paintAt = {}, garble = {}, suggestion = "", above = "x", uncompiled = [], undisplayed = [], unanswered = false } = {}) {
  const uri = "file://local/main.sd";
  let doc = [...Array(3512).fill("x"), above, lineText, "      (searching his face)", "end"].join("\n");
  const original = doc;
  let selection = { anchor: 0, head: 0 };
  let clock = 0;
  let version = 7;
  let edits = 0;
  let pending = [];
  const offset = (p) => doc.split("\n").slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  const lineOf = (at) => doc.slice(0, at).split("\n").length - 1;
  const edit = (text) => {
    edits++;
    const from = Math.min(selection.anchor, selection.head);
    const to = Math.max(selection.anchor, selection.head);
    const closing = { "[": "]", "(": ")", "{": "}", "[[": "]]" };
    const typed = text in closing ? text + closing[text] : text;
    const extra = typeof garble[edits] === "string" ? garble[edits] : "";
    const put = typed + extra;
    doc = doc.slice(0, from) + put + doc.slice(to);
    selection = { anchor: from + text.length + extra.length, head: from + text.length + extra.length };
    if (typeof garble[edits] === "function") doc = garble[edits](doc);
    version++;
    clock += 1000;
    if (uncompiled.includes(edits)) return;
    pending.push(
      { t: clock + 50, kind: "measure", name: "player workspace send request compiler/updateDocument", start: clock + 50, dur: 0 },
      { t: clock + 140, kind: "measure", name: "player workspace compile file://local/main.sd", start: clock + 100, dur: 40 },
      { t: clock + 100, kind: "measure", name: "player workspace send request compiler/compile", start: clock + 100, dur: 0 },
      { t: clock + 240, kind: "measure", name: "compiler/didCompile", start: clock + 140, dur: 100 },
    );
    if (undisplayed.includes(edits)) return;
    pending.push(
      { t: clock + 145, kind: "measure", name: "player workspace send request player/displayPreview", start: clock + 145, dur: 0 },
      { t: clock + 150, kind: "measure", name: "player displayPreview path beat", start: clock + 150, dur: 0 },
      { t: clock + 200, kind: "state", completion: null, position: { uri, line: paintAt[edits] ?? lineOf(selection.head) }, programVersion: version },
    );
  };
  const page = {
    evaluate: async (fn, arg) => {
      const source = String(fn);
      if (arg?.method === "editor/read") return { textDocument: { uri, text: doc } };
      if (arg?.method === "editor/select") {
        selection = { anchor: offset(arg.params.range.start), head: offset(arg.params.range.end) };
        return undefined;
      }
      if (arg?.method) return undefined;
      if (source.includes("PerformanceObserver")) return 1;
      if (source.includes("splice")) return pending.splice(0);
      if (source.includes("__measureState")) return version;
      if (source.includes("push")) {
        pending.push({ t: clock + 1, ts: clock + 1, kind: "key", key: arg });
        return undefined;
      }
      throw new Error(`unexpected evaluate: ${source.slice(0, 80)}`);
    },
    waitForTimeout: async () => {},
    waitForFunction: async (predicate, arg) => {
      globalThis.window = { __measureLog: pending };
      try {
        if (!(typeof predicate === "string" ? (0, eval)(predicate) : predicate(arg))) throw new Error("timed out");
      } finally {
        delete globalThis.window;
      }
    },
    screenshot: async () => {},
    keyboard: {
      type: async (k) => {
        pending.push({ t: clock + 1, ts: clock, kind: "key", key: k });
        edit(k);
        if (!suggestion) return;
        pending.push({ t: clock + 210, kind: "request", request: edits, state: "focus" });
        pending.push({ t: clock + 220, kind: "state", completion: { request: edits, status: unanswered ? "preparing" : "showing" }, position: null });
      },
      insertText: async (text) => edit(text),
      press: async (k) => {
        if (k === "Enter" && suggestion) {
          pending.push({ t: clock + 1, ts: clock, kind: "key", key: k });
          edit(suggestion);
        }
        if (k !== "Backspace") return;
        pending.push({ t: clock + 1, ts: clock + 1, kind: "key", key: k });
        if (selection.anchor === selection.head) selection.anchor -= 1;
        edit("");
      },
    },
  };
  return { page, original: () => original, text: () => doc };
}

await check("a structural run alternates an insert and its removal, and leaves the document as it found it", async () => {
  const line = "      [[raffles_inquisitive:gloves]]";
  const editor = structuralPage(line);
  const run = await runMeasure(["--project", "rb", "--line", "3514", "--structural", "--warmup", "1", "--samples", "2", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.equal(run.report.error, undefined, run.report.error);
  assert.equal(run.report.mode, "structural");
  assert.equal(run.report.inserted, `      ${STRUCTURAL_TEXT}`);
  assert.deepEqual(run.report.samples.map((s) => [s.direction, s.lines, s.failure]), [["insert", 3517, undefined], ["remove", 3516, undefined], ["insert", 3517, undefined]]);
  assert.equal(run.report.samples[1].restoredMatches, true);
  assert.deepEqual(run.report.samples.map((s) => s.ms), [100, 100, 100]);
  assert.deepEqual(run.report.samples.map((s) => s.paths), [["beat"], ["beat"], ["beat"]]);
  assert.equal(editor.text(), editor.original());
  assert.equal(run.report.restoredMatches, true);
  assert.equal(run.report.linesAfter, run.report.linesBefore);
  assert.equal(run.report.summary.byDirection.insert.samples, 1);
  assert.equal(run.report.summary.byDirection.remove.samples, 1);
  assert.notEqual(run.exitCode, 1);
  const indented = structuralPage(line);
  const choice = await runMeasure(["--project", "rb", "--line", "3514", "--structural", "--indent", "4", "--text", "+ [Ask]", "--warmup", "0", "--samples", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: indented.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.equal(choice.report.inserted, "    + [Ask]");
  assert.equal(choice.report.samples[0].failure, undefined);
  assert.equal(indented.text(), indented.original());
});

await check("a structural sample that fails still leaves the document as it found it, and fails the run", async () => {
  const line = "      [[raffles_inquisitive:gloves]]";
  const misplaced = structuralPage(line, { paintAt: { 3: 3513 } });
  const painted = await runMeasure(["--project", "rb", "--line", "3514", "--structural", "--warmup", "0", "--samples", "4", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: misplaced.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.match(painted.report.samples[2].failure, /painted at file:\/\/local\/main\.sd line 3514, not file:\/\/local\/main\.sd line 3515/);
  assert.equal(misplaced.text(), misplaced.original());
  assert.equal(painted.report.restoredMatches, true);
  assert.equal(painted.exitCode, 1);
  const garbled = structuralPage(line, { garble: { 1: "  " } });
  const stopped = await runMeasure(["--project", "rb", "--line", "3514", "--structural", "--warmup", "0", "--samples", "4", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: garbled.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.equal(stopped.report.samples.length, 1);
  assert.match(stopped.report.samples[0].failure, /not the measured one with the line added/);
  assert.equal(garbled.text(), garbled.original());
  assert.equal(stopped.report.restoredMatches, true);
  assert.equal(stopped.exitCode, 1);
  const bracket = structuralPage(line, { garble: { 2: (doc) => doc.replace("[[raffles", "[raffles") } });
  const lost = await runMeasure(["--project", "rb", "--line", "3514", "--structural", "--warmup", "0", "--samples", "4", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: bracket.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.ok(lost.report.samples[1].failure, "the removal that lost the bracket fails its sample");
  assert.equal(bracket.text(), bracket.original());
  assert.equal(lost.report.restoredMatches, true);
  assert.equal(lost.report.restored, line);
  assert.equal(lost.exitCode, 1);
});

const SPOKEN = "      Don't come looking for me.";
const dialogueArgs = (...extra) => ["--project", "rb", "--line", "3514", "--dialogue", "--word", "looking", "--settle", "0", ...extra];
const inSpeech = (editor, popup = { popupPresent: false }) => ({
  withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }),
  waitLanguageSurface: async () => {},
  readLanguageSurface: async () => popup,
});
const speechPage = (options) => structuralPage(SPOKEN, { above: "    RAFFLES:", ...options });

await check("a run side by side carries each run's warning in its summary (I-3536)", async () => {
  const editor = speechPage();
  const { report } = await runMeasure(dialogueArgs("--beside", "3514:looking", "--warmup", "0", "--samples", "1"), inSpeech(editor), { files: [[FILE, false]] });
  assert.deepEqual(Object.values(report.summary).map((s) => /answered 1 file request itself/.test(s.warning)), [true, true, true]);
});

await check("a dialogue run needs a line and a word, and its own flags need it (I-3492)", () => {
  assert.equal(parseMeasureArgs(dialogueArgs()).dialogue, true);
  assert.equal(parseMeasureArgs(["--fixture", "--dialogue"]).dialogue, true);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--line", "3514", "--dialogue"]), /--line and --word/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--dialogue", "--edit"]), /--dialogue, --click and --walk are exclusive/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--accept", "{tr"]), /--accept needs --dialogue/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--beside", "3:a"]), /--beside needs --dialogue/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--dialogue", "--beside", "a:3"]), /--beside is <line>:<word>/);
  assert.throws(() => parseMeasureArgs(dialogueArgs("--beside", "portrait")), /--beside portrait needs --fixture/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--dialogue", "--accept", "{tr", "--text", "word"]), /--accept measures the accepted form/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--dialogue", "--text", " "]), /--text is one line of text/);
  const { files, target } = buildPreviewFixture();
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--dialogue"]), target), target.dialogue);
  assert.equal(files.get("main.sd").split("\n")[target.dialogue.line - 1], "      _Do you understand_?");
});

await check("--beside runs the dialogue forms and then the portrait swap, accepted and highlighted, at its own line", () => {
  const runs = measureModule.besideRuns(parseMeasureArgs(dialogueArgs("--accept", "{tr", "--text", "waiting", "--beside", "3511:frustrated", "--screenshots", "shots", "--json", "out.json")));
  assert.deepEqual(Object.keys(runs), ["dialogueTyped", "dialogueAccepted", "portraitSwapAccepted", "portraitSuggestionHighlighted"]);
  assert.deepEqual(Object.values(runs).map((r) => [r.line, r.word, Boolean(r.dialogue), r.edit, r.accept, r.text]), [
    [3514, "looking", true, false, undefined, "waiting"],
    [3514, "looking", true, false, "{tr", undefined],
    [3511, "frustrated", false, true, undefined, undefined],
    [3511, "frustrated", false, false, undefined, undefined],
  ]);
  for (const run of Object.values(runs)) assert.equal(run.json, undefined);
});

const typedKeys = [key(100, "a"), key(200, "b"), key(300, "c")];
const aborted = (start, dur, sentAt = start) => [measure(sentAt, 0, "player workspace send request compiler/compile"), measure(start, dur, "player workspace compile file:///main.sd")];
const workspaceCompile = (start, dur, sentAt) => [...aborted(start, dur, sentAt), measure(start + dur - 0.2, 100, "compiler/didCompile")];
const update = (start) => measure(start, 0, "player workspace send request compiler/updateDocument");
const display = (start) => measure(start, 0, "player workspace send request player/displayPreview");
const completed = (start, name = "beat") => measure(start, 0, `player displayPreview path ${name}`);
const positioned = (t, programVersion, line = 3514) => state(t, null, null, { programVersion, position: { uri: "file:///main.sd", line } });
const typedPaint = (t, programVersion, line) => [completed(t - 5), positioned(t, programVersion, line)];
const typed = [...typedKeys, update(110), update(210), update(310)];
const typedSample = (events, count = 3) => measureModule.attributeTypedSample(events.flat(), TARGET, count);

await check("a typed word is timed from its last key and the compile that key caused, to the paint of that compile's program", () => {
  const sample = typedSample([...typed, workspaceCompile(150, 100), typedPaint(310, 8), workspaceCompile(360, 60), typedPaint(380, 8), display(425), typedPaint(500, 9), typedPaint(520, 9)]);
  assert.equal(sample.failure, undefined, sample.failure);
  assert.deepEqual([sample.ms, sample.msFromKey, sample.debounce, sample.programVersion, sample.keys], [140, 200, 60, 9, 3]);
});

await check("an earlier key's program, painted after the last key, is never counted as the last key's", () => {
  const unshown = /no display followed the program that holds the last key/;
  assert.match(typedSample([...typed, workspaceCompile(250, 100), workspaceCompile(360, 60), display(355), typedPaint(400, 8)]).failure, unshown);
  const queued = [...typed.slice(0, 5), workspaceCompile(302, 58), update(330), workspaceCompile(360, 60), display(361), typedPaint(400, 8)];
  assert.match(typedSample(queued).failure, unshown);
  const own = typedSample([...queued, display(425), typedPaint(500, 9)]);
  assert.deepEqual([own.ms, own.debounce], [140, 60]);
  assert.match(typedSample([...typed.slice(0, 5), workspaceCompile(302, 40), display(343), typedPaint(350, 8)]).failure, /2 of 3 edits reached the compiler/);
  assert.match(typedSample([...typed, workspaceCompile(250, 100), display(351), typedPaint(400, 8)]).failure, /the last key started no workspace compile/);
  assert.match(typedSample([...typed, workspaceCompile(360, 60), display(425), typedPaint(500, 8)], 4).failure, /3 of 4 keydowns/);
  assert.match(typedSample([...typed, workspaceCompile(360, 60), display(425), typedPaint(500, 8, 12)]).failure, /painted at file:\/\/\/main\.sd line 13/);
});

await check("a state that still stands where an earlier key's display put it is no paint of the last key's, whichever program it carries", () => {
  for (const stamped of [8, 9]) {
    const stale = [...typed, workspaceCompile(250, 100), display(355), workspaceCompile(360, 60), typedPaint(380, 8), display(425), positioned(430, stamped)];
    assert.match(typedSample(stale).failure, /the display of the last key's program did not complete/);
    assert.deepEqual([typedSample([...stale, typedPaint(500, 9)])].map((s) => [s.ms, s.programVersion]), [[140, 9]]);
  }
});

await check("compiles that touch end to start, and clocks that round, leave the last key's program where it was", () => {
  const touching = typedSample([...typed, workspaceCompile(150, 100.00000001), workspaceCompile(250, 110.00000001), workspaceCompile(360, 60.00000001), display(420), completed(500.1), positioned(500, 10)]);
  assert.equal(touching.failure, undefined, touching.failure);
  assert.deepEqual([touching.ms, touching.programVersion], [140, 10]);
});

await check("a compile that opens just before the last key's update is sent, and asks the compiler just after it, is the last key's", () => {
  const unheld = [...typedKeys, update(110), update(210), workspaceCompile(250, 40), update(310.2), workspaceCompile(309.9, 50, 310.3), display(361), typedPaint(380, 9)];
  const sample = typedSample(unheld);
  assert.deepEqual([sample.failure, sample.debounce, sample.msFromKey, sample.programVersion], [undefined, 9.9, 80, 9]);
  const sameInstant = typedSample([...typedKeys, update(110), update(210), update(310), workspaceCompile(310, 50), display(361), typedPaint(380, 9)]);
  assert.deepEqual([sameInstant.failure, sameInstant.debounce], [undefined, 10]);
});

await check("a compile that asked the compiler before the last key's update was sent is not the last key's, however close", () => {
  const early = [...typedKeys, update(110), update(210), workspaceCompile(309.6, 50, 309.8), update(310), display(360), typedPaint(380, 8)];
  assert.match(typedSample(early).failure, /the last key started no workspace compile/);
  const own = typedSample([...early, workspaceCompile(359.7, 40), display(400), typedPaint(420, 9)]);
  assert.deepEqual([own.failure, own.programVersion, own.msFromKey], [undefined, 9, 120]);
});

await check("the last key's compile is not found until it has returned", () => {
  const running = [...typedKeys, update(110), update(210), workspaceCompile(250, 60), update(310), measure(310.1, 0, "player workspace send request compiler/compile")];
  assert.match(measureModule.programOfLastKey(running.flat(), 3).failure, /the last key started no workspace compile/);
});

await check("a compile the worker's restart aborted publishes no program, so the last key's paint is the next compile's", () => {
  const early = typedSample([...typed, workspaceCompile(150, 100), aborted(250, 100), workspaceCompile(360, 60), display(425), typedPaint(500, 8)]);
  assert.deepEqual([early.ms, early.programVersion, early.failure], [140, 8, undefined]);
  const restarted = [...typed, aborted(360, 60), display(440), typedPaint(450, 7)];
  assert.match(typedSample(restarted).failure, /the compile that holds the last key published no program/);
  assert.equal(typedSample([...restarted, workspaceCompile(470, 100), display(575), typedPaint(600, 8)]).ms, 240);
});

await check("a display sent while the compile that published its program is still returning belongs to that program", () => {
  const compile = [...aborted(360, 60), measure(410, 100, "compiler/didCompile")];
  const sample = typedSample([...typed, workspaceCompile(250, 109), display(361), typedPaint(380, 8), compile, display(412), typedPaint(500, 9)]);
  assert.deepEqual([sample.failure, sample.ms, sample.programVersion], [undefined, 140, 9]);
});

await check("a typed sample's phases and paths start with the last key's compile, without the earlier keys' work", () => {
  const longtask = (start, dur) => ({ t: start, kind: "longtask", start, dur });
  const sample = typedSample([...typed, workspaceCompile(305, 50), completed(355, "full fresh"), workspaceCompile(360, 60), display(425), typedPaint(500, 9), longtask(305, 60), longtask(400, 70)]);
  assert.deepEqual(sample.phases["player workspace compile"], 60);
  assert.deepEqual(sample.paths, ["beat"]);
  assert.deepEqual(sample.longtasks, [70]);
});

await check("a dialogue run types each word over the last one and gives the document back byte for byte", async () => {
  const editor = speechPage();
  const run = await runMeasure(dialogueArgs("--warmup", "1", "--samples", "2"), inSpeech(editor));
  assert.equal(run.report.error, undefined, run.report.error);
  assert.deepEqual([run.report.mode, run.report.form, run.report.wordCompletions], ["dialogue", "typed", 0]);
  assert.deepEqual(run.report.samples.map((s) => [s.line, s.keys, s.ms, s.msFromKey, s.failure]), [
    ["      Don't come imagine for me.", 7, 100, 1199, undefined],
    ["      Don't come believe for me.", 7, 100, 1199, undefined],
    ["      Don't come suppose for me.", 7, 100, 1199, undefined],
  ]);
  assert.equal(editor.text(), editor.original());
  assert.equal(run.report.restoredMatches, true);
  assert.notEqual(run.exitCode, 1);
});

await check("a dialogue edit that is painted elsewhere or changes anything but its line's text fails the run, and the document still goes back", async () => {
  const failed = async (options, expected) => {
    const editor = speechPage(options);
    const run = await runMeasure(dialogueArgs("--warmup", "0", "--samples", "1"), inSpeech(editor));
    assert.match(run.report.samples[0].failure, expected);
    assert.equal(run.exitCode, 1);
    assert.equal(editor.text(), editor.original());
    assert.equal(run.report.restoredMatches, true);
  };
  await failed({ paintAt: { 7: 3511 } }, /painted at file:\/\/local\/main\.sd line 3512/);
  await failed({ garble: { 7: (doc) => doc.replace("(searching", "(search") } }, /changed line 3515, not only line 3514/);
  await failed({ garble: { 7: (doc) => doc.replace("for me.", "for you.") } }, /line 3514 reads .*for you/);
  await failed({ garble: { 7: (doc) => doc.replace(SPOKEN.slice(0, 11), `${SPOKEN.slice(0, 11)}\n`) } }, /the edit left 3517 lines, not 3516/);
});

await check("the accepted form types its opening and takes the highlighted suggestion, and says when the editor offers none", async () => {
  const editor = speechPage({ suggestion: "ust" });
  const run = await runMeasure(dialogueArgs("--accept", "{tr", "--warmup", "0", "--samples", "2"), inSpeech(editor, { popupPresent: true, options: ["trust"], selected: "trust" }));
  assert.equal(run.report.error, undefined, run.report.error);
  assert.equal(run.report.form, "accepted");
  assert.deepEqual(run.report.samples.map((s) => [s.line, s.offered, s.ms, s.failure]), Array(2).fill(["      Don't come {trust} for me.", { options: 1, selected: "trust" }, 100, undefined]));
  assert.equal(editor.text(), editor.original());
  const refused = async (options, expected) => {
    const behind = speechPage({ suggestion: "ust", ...options });
    const pressed = await runMeasure(dialogueArgs("--accept", "{tr", "--warmup", "0", "--samples", "1"), inSpeech(behind, { popupPresent: true, options: ["trust"], selected: "trust" }));
    assert.match(pressed.report.samples[0].failure, expected);
    assert.equal(pressed.exitCode, 1);
    assert.equal(behind.text(), behind.original());
  };
  await refused({ uncompiled: [4] }, /the opening was still compiling when Enter was pressed/);
  await refused({ unanswered: true }, /the highlighted suggestion's preview was not answered before Enter/);
  const held = speechPage({ suggestion: "ust", undisplayed: [1, 2, 3, 4] });
  const heldBack = await runMeasure(dialogueArgs("--accept", "{tr", "--warmup", "0", "--samples", "1"), inSpeech(held, { popupPresent: true, options: ["trust"], selected: "trust" }));
  assert.deepEqual(heldBack.report.samples.map((s) => [s.ms, s.failure]), [[100, undefined]], "the suggestion's preview holds the screen, so the opening's program is never displayed");
  const late = speechPage({ suggestion: "ust" });
  let openings = 0;
  const reopened = await runMeasure(dialogueArgs("--accept", "{tr", "--warmup", "0", "--samples", "1"), {
    ...inSpeech(late),
    waitLanguageSurface: async () => void openings++,
    readLanguageSurface: async () => (openings < 2 ? { popupPresent: false } : { popupPresent: true, options: ["trust"], selected: "trust" }),
  });
  assert.equal(reopened.report.error, undefined, reopened.report.error);
  assert.equal(openings, 2);
  assert.equal(reopened.report.samples[0].ms, 100);
  const plain = speechPage();
  const none = await runMeasure(dialogueArgs("--accept", "loo", "--warmup", "0", "--samples", "1"), inSpeech(plain));
  assert.match(none.report.error, /the editor offers no completion after "loo" on line 3514/);
  assert.equal(none.exitCode, 1);
  assert.equal(plain.text(), plain.original());
});

const burstKeys = [0, 100, 200, 300, 400, 500].map((ts) => ({ t: ts + (ts === 500 ? 60 : 10), ts, kind: "key", key: "a" }));
const compileAt = (start, dur) => ({ t: start + dur, kind: "measure", name: "player workspace compile file:///main.sd", start, dur });

await check("a burst counts its compiles, the stale ones, the overlap and the worker's busy share", () => {
  const events = [
    ...burstKeys,
    compileAt(-300, 250),
    compileAt(150, 100),
    compileAt(220, 40),
    compileAt(450, 30),
    compileAt(560, 40),
    { t: 330, kind: "measure", name: "player workspace previewCompile file:///main.sd", start: 300, dur: 30 },
    { t: -100, kind: "longtask", start: -100, dur: 80 },
    { t: 210, kind: "longtask", start: 210, dur: 70 },
    { t: 505, kind: "longtask", start: 505, dur: 55 },
  ];
  const sample = analyzeBurst(events);
  assert.equal(sample.failure, undefined);
  assert.equal(sample.keys, 6);
  assert.equal(sample.burstMs, 500);
  assert.deepEqual(sample.keyGap, { median: 100, max: 100 });
  assert.deepEqual(sample.inputDelay, { median: 10, max: 60 });
  assert.equal(sample.longtaskMs, 125);
  assert.equal(sample.compiles, 4);
  assert.equal(sample.compilesDuringBurst, 3);
  assert.equal(sample.staleOnArrival, 1);
  assert.equal(sample.maxConcurrent, 2);
  assert.equal(sample.busyShare, 0.28);
  assert.equal(sample.longestWithoutCompile, 230);
  assert.equal(sample.lastKeyToCompiled, 100);
  const summary = summarizeBurst([sample, { failure: "x" }]);
  assert.equal(summary.samples, 2);
  assert.equal(summary.failures, 1);
  assert.deepEqual(summary.staleOnArrival, { min: 1, median: 1, max: 1 });
  assert.deepEqual(summary.inputDelayMax, { min: 60, median: 60, max: 60 });
});

await check("a burst no compile followed is a failure", () => {
  const sample = analyzeBurst([...burstKeys, compileAt(150, 100)]);
  assert.match(sample.failure, /no workspace compile started after the last key/);
  assert.equal(sample.lastKeyToCompiled, null);
  assert.match(analyzeBurst([burstKeys[0]]).failure, /1 keydown/);
});

await check("a click run needs a line and the line it leaves, takes no word, and excludes the other modes", () => {
  const parsed = parseMeasureArgs(["--project", "rb", "--line", "3535", "--click", "--from", "3524", "--budget", "100"]);
  assert.equal(parsed.click, true);
  assert.equal(parsed.from, 3524);
  assert.equal(parsed.line, 3535);
  assert.equal(parsed.budget, 100);
  assert.equal(parsed.word, undefined);
  assert.equal(parseMeasureArgs(["--fixture", "--click", "--from", "2"]).click, true);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--click", "--from", "3"]), /--click needs --line/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--click"]), /--click and --from go together/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--from", "3"]), /--click and --from go together/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--click", "--from", "3", "--edit"]), /exclusive/);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--line", "3", "--click", "--from", "3"]), /differs from --line/);
  assert.throws(() => parseMeasureArgs(["--project", "rb", "--line", "3", "--word", "x", "--click", "--from", "2"]), /takes no --word/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--budget", "0"]), /--budget must be an integer of at least 1/);
  assert.throws(() => parseMeasureArgs(["--fixture", "--burst", "--budget", "100"]), /a burst does not report/);
  assert.equal(parseMeasureArgs(["--fixture", "--edit", "--budget", "250"]).budget, 250);
});

const MAIN = "file:///main.sd";
const pressed = (ts) => ({ t: ts + 2, ts, kind: "click" });
const caretOn = (t, line) => ({ t, kind: "caret", line: line - 1 });
const reachedAt = (t, line) => ({ t, kind: "state", completion: null, position: { uri: MAIN, line: line - 1 }, programVersion: 1 });
const beatAt = (line, n, { received, fired, painted, portraits = [] }) => {
  const beat = `main.sd:${line} #${n}`;
  return [
    ...(received != null ? [{ t: received, kind: "received", beat }] : []),
    ...(fired != null ? [{ t: fired, kind: "fired", beat }, { ...measure(received, fired - received, `batch wait ${beat}`), t: fired }] : []),
    ...(painted != null ? [{ t: painted, kind: "painted", beat, portraits }] : []),
  ];
};

await check("a click ends at the first finished frame after its beat fires, whether the beat fires after its line is reached or before (I-3552)", () => {
  const target = { uri: MAIN, line: 3534 };
  const clickOf = (reached, beat) => attributeClickSample([pressed(100), measure(103, 40, "player workspace request compiler/select file:///main.sd"), reachedAt(110, 3524), reachedAt(reached, 3535), ...beatAt(3533, 4, beat), { t: 150, kind: "longtask", start: 150, dur: 55.2 }], target);
  const after = clickOf(160, { received: 130, fired: 200, painted: 212 });
  assert.deepEqual([after.failure, after.reached, after.fired, after.ms, after.beatLine, after.clickToEvent], [undefined, 60, 100, 112, 3533, 2]);
  const before = clickOf(205, { received: 130, fired: 180, painted: 190 });
  assert.deepEqual([before.failure, before.reached, before.fired, before.ms], [undefined, 105, 80, 90]);
  assert.deepEqual(after.phases, { "player workspace request compiler/select": 40, "batch wait": 70 });
  assert.deepEqual(after.longtasks, [55]);
  assert.match(clickOf(160, { received: 130, fired: 200 }).failure, /no frame finished after the beat of line 3535 fired/);
  assert.match(clickOf(160, { received: 130 }).failure, /no frame finished after the beat of line 3535 was received, and it never fired/);
  assert.match(clickOf(160, {}).failure, /line 3535 shows the beat that was on screen already/);
  assert.match(attributeClickSample([{ t: 1, kind: "painted" }], target).failure, /no pointerdown/);
  assert.match(attributeClickSample([pressed(100), reachedAt(150, 3524)], target).failure, /never reached file:\/\/\/main\.sd line 3535; it last stood at file:\/\/\/main\.sd line 3524/);
});

const walked = (events, ...lines) => measureModule.attributeWalk(events.flat(), lines.map((line) => (Array.isArray(line) ? { line: line[0], last: line[1] } : { line, last: line })), MAIN);

await check("clicks that overlap are each matched to their own line's paint, and an overtaken one is counted, not timed (I-3552)", () => {
  const samples = walked(
    [
      beatAt(8, 1, { received: 10, fired: 20, painted: 30, portraits: ["hero_calm"] }),
      [pressed(1000), caretOn(1003, 10), reachedAt(1080, 10)],
      beatAt(10, 2, { received: 1050, fired: 1100, painted: 1110, portraits: ["hero_calm"] }),
      [pressed(1300), caretOn(1303, 12), reachedAt(1390, 12)],
      beatAt(12, 3, { received: 1380, fired: 1650, painted: 1660, portraits: ["hero_shy"] }),
      [pressed(1600), caretOn(1603, 14), reachedAt(1720, 14)],
      beatAt(15, 4, { received: 1690, fired: 1700, painted: 1705, portraits: ["hero_sad", "hero_shy"] }),
      [pressed(1900), caretOn(1903, 20), reachedAt(1960, 20)],
      beatAt(21, 5, { received: 1940, fired: 1950, painted: 1955, portraits: ["hero_shy"] }),
    ],
    10,
    12,
    [14, 17],
    [20, 22],
  );
  assert.deepEqual(
    samples.map((s) => [s.line, s.ms, Boolean(s.overtaken), s.firstPortrait, s.failure]),
    [
      [10, 110, false, false, undefined],
      [12, undefined, true, undefined, undefined],
      [14, 105, false, true, undefined],
      [20, 55, false, false, undefined],
    ],
  );
  assert.deepEqual([samples[2].beatLine, samples[2].fired], [15, 100]);
  const summary = measureModule.summarizeWalk(samples);
  assert.deepEqual([summary.clicks, summary.samples, summary.overtaken, summary.failures], [4, 3, 1, 0]);
  assert.deepEqual(summary.ms, { min: 55, median: 105, max: 110, p90: 110 });
  assert.deepEqual([summary.firstPortrait.ms.median, summary.otherLines.ms.median, summary.otherLines.samples], [105, 110, 2]);
});

await check("a click the page handles, or whose beat arrives, only after the next press is overtaken (I-3552)", () => {
  const handledLate = walked([[{ t: 1350, ts: 1000, kind: "click" }, caretOn(1352, 10)], [{ t: 1353, ts: 1300, kind: "click" }, caretOn(1355, 12), reachedAt(1400, 12)], beatAt(12, 2, { received: 1390, fired: 1395, painted: 1410 })], 10, 12);
  assert.deepEqual(handledLate.map((s) => [s.overtaken, s.ms, s.failure]), [[true, undefined, undefined], [undefined, 110, undefined]]);
  assert.deepEqual(handledLate.map((s) => s.events.filter((e) => e.kind === "click").map((e) => e.ts)), [[1000], [1300]]);
  const receivedLate = walked([[pressed(1300), caretOn(1303, 12), measure(1590, 1, "player displayPreview path full checkpoint"), reachedAt(1595, 12)], beatAt(12, 3, { received: 1605 }), [pressed(1600), caretOn(1603, 14), reachedAt(1700, 14)], beatAt(14, 4, { received: 1690, fired: 1695, painted: 1710 })], 12, 14);
  assert.deepEqual(receivedLate.map((s) => [s.overtaken, s.noBeat, s.ms]), [[true, undefined, undefined], [undefined, undefined, 110]]);
});

await check("a click keeps its own beat when a later click shows the same line again (I-3552)", () => {
  const loop = [[pressed(1300), caretOn(1303, 12), reachedAt(1380, 12)], beatAt(10, 3, { received: 1350, fired: 1390, painted: 1400 })];
  const painted = walked([[pressed(1000), caretOn(1003, 10), reachedAt(1080, 10)], beatAt(10, 2, { received: 1050, fired: 1090, painted: 1100 }), ...loop], 10, 12);
  assert.deepEqual(painted.map((s) => [s.ms, s.overtaken, s.noBeat]), [[100, undefined, undefined], [undefined, undefined, "shows no beat of its own"]]);
  const repeated = walked([[pressed(1000), caretOn(1003, 10), measure(1060, 1, "player displayPreview path repeat"), reachedAt(1080, 10)], ...loop], 10, 12);
  assert.deepEqual([repeated[0].overtaken, repeated[0].noBeat], [undefined, "shows no beat of its own"]);
});

await check("a walked line that shows another line's beat, or the one on screen, is set apart, and a click that goes wrong fails (I-3552)", () => {
  const noBeats = walked([[pressed(100), caretOn(102, 10), reachedAt(150, 10)], beatAt(13, 2, { received: 130, fired: 140, painted: 150 }), [pressed(400), caretOn(402, 13), reachedAt(420, 13)]], 10, 13);
  assert.deepEqual(noBeats.map((s) => s.noBeat), ["shows the beat of line 13", "shows no beat of its own"]);
  assert.equal(measureModule.summarizeWalk(noBeats).samples, 0);
  const elsewhere = walked([[pressed(100), caretOn(102, 10), reachedAt(150, 10)], beatAt(10, 2, { received: 130, fired: 140, painted: 150 }).map((e) => ({ ...e, beat: "scripts.sd:10 #2" }))], 10);
  assert.equal(elsewhere[0].noBeat, "shows no beat of its own", "the beat is line 10 of another script");
  const failed = walked([[pressed(100), caretOn(102, 11)], [pressed(200)], [pressed(300), caretOn(302, 14)]], 10, 12, 14);
  assert.deepEqual(failed.map((s) => s.failure), ["the click put the caret on line 11, not line 10", "the click on line 12 did not move the caret", "the last click, on line 14, never reached its line"]);
  const unpainted = walked([[pressed(100), caretOn(102, 10), reachedAt(150, 10)], beatAt(10, 2, { received: 130 })], 10);
  assert.match(unpainted[0].failure, /no frame finished after the beat of line 10 was received, and it never fired/);
  const unfinished = walked([[pressed(100), caretOn(102, 10), reachedAt(150, 10)], beatAt(10, 2, { received: 130, fired: 140 })], 10);
  assert.match(unfinished[0].failure, /no frame finished after the beat of line 10 fired/);
  assert.throws(() => walked([[pressed(100)]], 10, 12), /1 of 2 clicks were recorded/);
});

await check("the 90th percentile is the nearest rank over the timed clicks (I-3552)", () => {
  const timed = Array.from({ length: 20 }, (_, i) => ({ ms: (i + 1) * 10, phases: {} }));
  assert.deepEqual(measureModule.summarizeWalk(timed).ms, { min: 10, median: 110, max: 200, p90: 180 });
});

await check("a walk takes a range and a pace, and nothing that names one line or edits (I-3552)", () => {
  const parsed = parseMeasureArgs(["--project", "rb", "--walk", "3511-3571", "--pace", "300"]);
  assert.deepEqual([parsed.walk, parsed.pace, parsed.line], [{ first: 3511, last: 3571 }, 300, 3511]);
  assert.equal(parseMeasureArgs(["--fixture", "--walk", "2-60"]).pace, 1000);
  const refused = (expected, ...args) => assert.throws(() => parseMeasureArgs(["--fixture", ...args]), expected);
  refused(/--walk is <first>-<last>, two lines of main\.sd, not "12"/, "--walk", "12");
  refused(/last line comes after its first/, "--walk", "12-12");
  refused(/at least 1/, "--walk", "0-12");
  refused(/--pace must be an integer of at least 1/, "--walk", "2-12", "--pace", "0");
  refused(/--pace needs --walk/, "--pace", "300");
  refused(/exclusive/, "--walk", "2-12", "--click", "--from", "3");
  refused(/no --line and no --word/, "--walk", "2-12", "--line", "3");
  refused(/no --line and no --word/, "--walk", "2-12", "--word", "x");
  refused(/--click and --from go together/, "--walk", "2-12", "--from", "3");
  refused(/takes no --samples/, "--walk", "2-12", "--samples", "10");
  refused(/--text needs/, "--walk", "2-12", "--text", "x");
  refused(/--screenshots needs/, "--walk", "2-12", "--screenshots", "x");
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--walk", "5-60"]), { line: 2417, word: "concerned" }), { line: 5, word: undefined });
});

await check("a walk clicks the first line of each beat the script shows, and lists the rest with the reason (I-3552)", () => {
  const script = ["scene MAIN", "  It rains.", "", "  HERO:", "    [[hero_shy]]", "    (quietly)", "    Hello. >", "    [[hero_sad]]", "    Goodbye.", "  Thunder.", "  [[animate screen with shake]] ((sfx_thunder))", "  A [[show backdrop hall]] flash.", "  // a note", "  ## Later", "  RIVAL: Boo.", "end", "scene NEXT", "  Later."].join("\n");
  const { clicked, skipped } = measureModule.walkPlan(script, { first: 2, last: 15 });
  assert.deepEqual(clicked.map((c) => [c.line, c.last]), [[2, 2], [4, 7], [8, 9], [10, 10], [12, 12], [15, 15]]);
  assert.deepEqual(skipped.map((s) => [s.line, s.reason]), [[3, "blank"], [5, "in the beat of the line above"], [6, "in the beat of the line above"], [7, "in the beat of the line above"], [9, "in the beat of the line above"], [11, "only directives"], [13, "comment or heading"], [14, "comment or heading"]]);
  const heading = measureModule.walkPlan(script, { first: 1, last: 7 });
  assert.deepEqual([heading.clicked[0].line, heading.skipped[0]], [2, { line: 1, text: "scene MAIN", reason: "scene heading" }]);
  assert.throws(() => measureModule.walkPlan(script, { first: 2, last: 18 }), /a scene starts at line 17/);
  assert.throws(() => measureModule.walkPlan(script, { first: 2, last: 19 }), /main\.sd has 18 lines/);
  assert.throws(() => measureModule.walkPlan(script, { first: 4, last: 7 }), /hold 1 line\(s\) to click/);
});

await check("a walk clicks the blocks under a choice, and a comment between two beats of a block takes neither (I-3552)", () => {
  const planOf = (...lines) => measureModule.walkPlan(["scene MAIN", ...lines].join("\n"), { first: 2, last: lines.length + 1 });
  const choice = planOf("  + Ask about the letters:", "    HERO:", "      Which letters?", "    RIVAL: // aside", "      None.");
  assert.deepEqual(choice.clicked.map((c) => [c.line, c.last]), [[2, 2], [3, 4], [5, 6]]);
  const comment = planOf("  HERO:", "    Hello. > // waits", "    // pause for effect", "    Goodbye.", "  Thunder.");
  assert.deepEqual(comment.clicked.map((c) => [c.line, c.last]), [[2, 3], [5, 5], [6, 6]]);
  assert.deepEqual(comment.skipped.map((s) => [s.line, s.reason]), [[3, "in the beat of the line above"], [4, "comment or heading"]]);
});

await check("a run whose median is over its budget fails, and one without a budget never does", () => {
  const summary = summarize([{ ms: 80 }, { ms: 120 }, { ms: 130 }]);
  assert.equal(overBudget(summary, 100), true);
  assert.equal(overBudget(summary, 120), false);
  assert.equal(overBudget(summary, undefined), false);
  assert.equal(overBudget(summarize([{ failure: "x" }]), 100), false);
  const ok = { samples: [{ ms: 1 }], restoredMatches: true };
  assert.equal(runFailed({ ...ok, overBudget: true }), true);
  assert.equal(runFailed({ ...ok, overBudget: false }), false);
});

await check("a fixture click takes no word, and one that would leave the line it clicks is refused", () => {
  const fixture = { line: 2417, word: "concerned" };
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--click", "--from", "2"]), fixture), { line: 2417, word: undefined });
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--click", "--from", "2417", "--line", "9"]), fixture), { line: 9, word: undefined });
  assert.throws(() => measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--click", "--from", "2417"]), fixture), /differs from the fixture's target line 2417/);
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture"]), fixture), fixture);
  assert.deepEqual(measureModule.fixtureTarget(parseMeasureArgs(["--fixture", "--structural"]), fixture), { line: 2417, word: undefined });
});

function clickPage(text, { slip = 0, step = 1000, paintAfter = () => 80, beatsLast = false } = {}) {
  const uri = "file://local/main.sd";
  const lines = text.split("\n");
  const ROW = 20;
  const TOP = 100;
  const HALF = 20;
  const RENDERED = 70;
  let center = 0;
  let caret = { line: 0, character: 0 };
  let clock = 0;
  let shown = null;
  let beats = 0;
  const window = { __measureLog: [], __measureState: null };
  const log = window.__measureLog;
  const held = [];
  const clicks = [];
  const lineAtY = (y) => {
    const row = Math.floor((y - TOP) / ROW);
    return row < 0 || row > 2 * HALF ? null : center - HALF + row;
  };
  const route = (line, at) => {
    const position = { uri, line };
    window.__measureState = { position };
    log.push({ t: at + 3, kind: "caret", line });
    const starts = lines[line].endsWith(":") ? line + 1 : line;
    log.push(measure(at + 20, 1, `player displayPreview path ${starts === shown ? "repeat" : "full checkpoint"}`));
    if (starts !== shown) {
      shown = starts;
      const beat = `main.sd:${starts + 1} #${++beats}`;
      const painted = at + paintAfter(line + 1);
      (beatsLast ? held : log).push({ t: at + 30, kind: "received", beat }, { t: painted - 10, kind: "fired", beat }, { t: painted, kind: "painted", beat, portraits: /\[\[(.+)\]\]/.exec(lines[starts])?.slice(1) ?? [] });
    }
    log.push({ t: at + 50, kind: "state", completion: null, position, programVersion: 1 });
  };
  const page = {
    evaluate: async (fn, arg) => {
      const source = String(fn);
      if (arg?.method === "editor/read") {
        const at = arg.params.position;
        const offset = at ? at.line - center : 0;
        const coordinates = at && Math.abs(offset) <= RENDERED ? { left: 50, right: 60, top: TOP + (offset + HALF) * ROW, bottom: TOP + (offset + HALF + 1) * ROW } : null;
        return { textDocument: { uri, text }, caret, coordinates };
      }
      if (arg?.method === "editor/select") {
        const { range, scrollIntoView, userEvent } = arg.params;
        caret = range.end;
        if (scrollIntoView) center = range.start.line;
        if (userEvent) route(caret.line, (clock += 1000));
        return undefined;
      }
      if (arg?.method) return undefined;
      if (source.includes("PerformanceObserver")) return 1;
      if (source.includes("performance.mark")) return undefined;
      if (source.includes("splice")) return log.splice(0);
      if (source.includes("elementFromPoint")) return lineAtY(arg.y) != null;
      throw new Error(`unexpected evaluate: ${source.slice(0, 80)}`);
    },
    waitForTimeout: async () => {},
    waitForFunction: async (predicate, arg) => {
      globalThis.window = window;
      try {
        if (!predicate(arg)) {
          log.push(...held.splice(0));
          if (!predicate(arg)) throw new Error("timed out");
        }
      } finally {
        delete globalThis.window;
      }
    },
    mouse: {
      move: async () => {},
      wheel: async (x, y) => void (center += Math.round(y / ROW)),
      click: async (x, y) => {
        const at = (clock += step);
        log.push({ t: at + 2, ts: at, kind: "click" });
        const line = lineAtY(y + slip * ROW);
        clicks.push(line);
        if (line == null || line === caret.line) return;
        caret = { line, character: 0 };
        route(line, at);
      },
    },
  };
  return { page, clicks };
}

await check("a walk down the fixture matches each click to its own line's paint and counts the overtaken one (I-3552)", async () => {
  const text = buildPreviewFixture().files.get("main.sd");
  const plan = measureModule.walkPlan(text, { first: 2, last: 120 });
  const lines = plan.clicked.slice(1).map((c) => c.line);
  const slow = lines[6];
  const editor = clickPage(text, { step: 300, paintAfter: (line) => (line === slow ? 340 : 60 + (line % 7)) });
  const run = await runMeasure(["--fixture", "--walk", "2-120", "--pace", "1", "--warmup", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }),
  });
  const { report } = run;
  assert.equal(report.error, undefined, report.error);
  assert.ok(lines.length >= 20, `${lines.length} lines`);
  assert.ok(lines.at(-1) > 60, "the walk goes past the first screen of the editor");
  assert.deepEqual([report.mode, report.walk], ["walk", { first: 2, last: 120, pace: 1, from: 2, gap: { min: 300, median: 300, max: 300 } }]);
  assert.deepEqual(editor.clicks, lines.map((line) => line - 1));
  assert.deepEqual(report.samples.map((s) => [s.line, s.ms, s.overtaken]), lines.map((line) => (line === slow ? [line, undefined, true] : [line, 60 + (line % 7), undefined])));
  assert.deepEqual([report.summary.clicks, report.summary.samples, report.summary.overtaken, report.summary.failures], [lines.length - 1, lines.length - 2, 1, 0]);
  const spoken = report.samples.filter((s) => s.text.endsWith(":"));
  assert.ok(spoken.length > 5 && spoken.every((s) => s.overtaken || s.beatLine === s.line + 1), "a character's block is clicked on its first line and paints the beat of its portrait");
  assert.equal(report.summary.firstPortrait.samples + report.summary.otherLines.samples, report.summary.samples);
  assert.ok(report.summary.firstPortrait.samples > 0);
  assert.deepEqual(report.skipped, plan.skipped);
  assert.notEqual(run.exitCode, 1);
});

await check("a click and a walk's last click wait for their own beat when the line is reached first (I-3552)", async () => {
  const text = buildPreviewFixture().files.get("main.sd");
  for (const args of [["--click", "--from", "2", "--line", "4", "--samples", "1"], ["--walk", "2-8", "--pace", "1"]]) {
    const editor = clickPage(text, { beatsLast: true });
    const { report } = await runMeasure(["--fixture", ...args, "--warmup", "0", "--settle", "0"], { withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }) });
    assert.equal(report.error, undefined, report.error);
    assert.deepEqual([report.samples.at(-1).failure, report.samples.at(-1).ms], [undefined, 80], args[0]);
  }
});

await check("a click run clicks the line it measures, whether or not that line was on screen with the parked one, and times each click", async () => {
  const text = Array.from({ length: 3600 }, (_, i) => `line ${i + 1}`).join("\n");
  for (const line of ["3535", "3570"]) {
    const editor = clickPage(text);
    const run = await runMeasure(["--project", "rb", "--line", line, "--click", "--from", "3524", "--warmup", "1", "--samples", "2", "--settle", "0"], {
      withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }),
    });
    assert.equal(run.report.error, undefined, run.report.error);
    assert.deepEqual(run.report.samples.map((s) => [s.failure, s.reached, s.ms]), [[undefined, 50, 80], [undefined, 50, 80], [undefined, 50, 80]], `line ${line}`);
    assert.equal(editor.clicks.at(-1), Number(line) - 1);
    assert.notEqual(run.exitCode, 1);
  }
});

await check("a fixture click from the top of the script reaches the fixture's target, far below the parked line", async () => {
  const fixture = clickPage(buildPreviewFixture().files.get("main.sd"));
  const fromTop = await runMeasure(["--fixture", "--click", "--from", "2", "--warmup", "0", "--samples", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: fixture.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.equal(fromTop.report.error, undefined, fromTop.report.error);
  assert.equal(fromTop.report.word, undefined);
  assert.equal(fromTop.report.line, buildPreviewFixture().target.line);
  assert.deepEqual(fromTop.report.samples.map((s) => s.failure), [undefined]);
});

await check("a click that lands on another line fails its sample with the line it put the caret on", async () => {
  const editor = clickPage(Array.from({ length: 3600 }, (_, i) => `line ${i + 1}`).join("\n"), { slip: 2 });
  const run = await runMeasure(["--project", "rb", "--line", "3535", "--click", "--from", "3524", "--warmup", "0", "--samples", "1", "--settle", "0"], {
    withEditor: async (fn) => fn({ page: editor.page, url: "http://localhost:1", consoleLines: [] }),
  });
  assert.match(run.report.samples[0].failure, /the click put the caret on line 3537, not line 3535/);
  assert.equal(run.exitCode, 1);
});

await check("bad arguments print the usage through die and launch nothing", async () => {
  await assert.rejects(runMeasure(["--line", "3"], {}), /die: measure needs --project <dir-or-zip> or --fixture\n\nmeasure options:/);
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all measure checks passed");
