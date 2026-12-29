#!/usr/bin/env node

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as timing from "../../../skills/drive-web-editor/diagnostic-timing.mjs";

const { attributeDiagnosticsSample, clockCheck, diagnosticsOnLine, finishReport, installServerHook, parseDiagnosticsArgs, projectFile, replacementCycle, runDiagnosticSamples, sameFile, splitAutoPairSegments, summarizeDiagnostics, summarizeLineDiagnostics, tokenAt, typeOption, typesCheckedInServer, verdict } = timing;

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

const URI = "file://local/Scripts/ui.sd";
const key = (t) => ({ t, key: "x" });
const change = (t, version, uri = URI) => ({ t, method: "textDocument/didChange", uri, version });
const MAIN = "file://local/main.sd";
const compile = (t, version, uri = URI, typeCheck = version) => ({ t, method: "compiler/didCompile", program: MAIN, typeCheck, scripts: { [MAIN]: 1, [uri]: version } });
const checkedTypes = (t, typeCheck, more = {}) => ({ t, method: "compiler/didCheckTypes", program: MAIN, typeCheck, status: "checked", warnings: { [URI]: 1 }, ...more });
const publish = (t, version, uri = URI, count = 2, answered = null) => ({ t, method: "textDocument/publishDiagnostics", uri, version, count, ...(answered === null ? {} : { answer: { program: MAIN, typeCheck: answered } }) });

await check("arguments: a project run needs a line and a word, the file is a project path, and --fixture belongs to the web editor", () => {
  assert.deepEqual(parseDiagnosticsArgs(["--project", "rb", "--file", "Scripts\\ui.sd", "--line", "303", "--word", "100%", "--options", "90%,80%"], "web"), {
    file: "Scripts/ui.sd",
    samples: 10,
    warmup: 2,
    timeout: 60000,
    settle: 1500,
    headed: false,
    project: "rb",
    line: 303,
    word: "100%",
    options: ["90%", "80%"],
  });
  assert.equal(parseDiagnosticsArgs(["--fixture"], "web").fixture, true);
  assert.throws(() => parseDiagnosticsArgs(["--fixture", "--file", "scripts/portraits.sd"], "web"), /--line <N> and --word <text>/);
  assert.throws(() => parseDiagnosticsArgs(["--project", "rb", "--line", "3"], "web"), /--line <N> and --word <text>/);
  assert.throws(() => parseDiagnosticsArgs(["--line", "3", "--word", "x"], "web"), /--project <dir-or-zip> or --fixture/);
  assert.throws(() => parseDiagnosticsArgs(["--fixture"], "vscode"), /--fixture belongs to the web editor/);
  assert.equal(parseDiagnosticsArgs(["--line", "3", "--word", "x"], "vscode").file, "main.sd");
  assert.equal(parseDiagnosticsArgs(["--line", "3", "--word", "x", "--shot", "out.png"], "vscode").shot, "out.png");
  assert.throws(() => parseDiagnosticsArgs(["--fixture", "--shot"], "web"), /--shot needs a value/);
  assert.throws(() => parseDiagnosticsArgs(["--project", "a", "--fixture"], "web"), /exclusive/);
  assert.throws(() => parseDiagnosticsArgs(["--fixture", "--samples", "0"], "web"), /--samples must be an integer of at least 1/);
  for (const bad of ["../main.sd", "/main.sd", "C:/x/main.sd", "Scripts//ui.sd", "Scripts/./ui.sd", "."]) assert.throws(() => projectFile(bad), /a path inside the project/, bad);
  assert.equal(projectFile("./Scripts/ui.sd"), "Scripts/ui.sd");
});

await check("the replacement cycle drops the word itself and alternates a single option with it", () => {
  assert.deepEqual(replacementCycle("100%", ["90%", "80%", "100%"]), ["90%", "80%"]);
  assert.deepEqual(replacementCycle("important", ["urgent"]), ["urgent", "important"]);
  assert.throws(() => replacementCycle("x", ["x"]), /no replacement for x/);
  assert.deepEqual(tokenAt("  height = 100%", "100%"), { start: 11, token: "100%" });
  assert.deepEqual(tokenAt("      [[hero_concerned:gloves]]", "concerned"), { start: 8, token: "hero_concerned" });
  assert.equal(tokenAt("abc", "z"), null);
});

await check("a file matches its URI in either editor, encoded or not, and never by a shorter name", () => {
  assert.ok(sameFile("file://local/Scripts/ui.sd", "Scripts/ui.sd"));
  assert.ok(sameFile("vscode-test-web://mount/Scripts/ui.sd", "Scripts/ui.sd"));
  assert.ok(sameFile("file:///c%3A/Projects/Game/Scripts/ui.sd", "Scripts/ui.sd"));
  assert.ok(!sameFile("file://local/Scripts/mui.sd", "ui.sd"));
  assert.ok(!sameFile(undefined, "main.sd"));
});

await check("with one tier, the first diagnostics are the project compile's and the verdict says none came before", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(990), key(1000)], server: [change(995, 4), change(1010, 5), compile(1300, 5), publish(1300.5, 5), checkedTypes(1310, 5), publish(1310.5, 5, URI, 2, 5)], file: "Scripts/ui.sd" });
  assert.deepEqual(sample, { uri: URI, version: 5, keys: 2, changes: 2, deliveryMs: 10, earlierCompiles: 0, firstMs: 300.5, projectMs: 300.5, typesMs: 310.5, typesSent: true, typeWarnings: 1, beforeProject: false, projectSent: true, diagnostics: 2 });
  const summary = summarizeDiagnostics([sample, { ...sample, firstMs: 280, projectMs: 280 }, { failure: "x" }]);
  assert.deepEqual(summary.firstMs, { min: 280, median: 300.5, max: 300.5 });
  assert.equal(summary.failures, 1);
  assert.equal(verdict(summary), "no diagnostics arrived before the project compile's in any sample");
});

await check("a publish before any compile is the fast tier, timed apart from the project compile's", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), publish(1060, 5, URI, 1), compile(1300, 5), publish(1300, 5), checkedTypes(1320, 5), publish(1320, 5, URI, 2, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.firstMs, 60);
  assert.equal(sample.projectMs, 300);
  assert.equal(sample.beforeProject, true);
  assert.equal(verdict(summarizeDiagnostics([sample])), "diagnostics arrived before the project compile's in 1 of 1 samples");
});

await check("a compile of an older version, which the server publishes under the newest version, is neither tier", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(990), key(1000)], server: [change(992, 4), change(1010, 5), compile(1100, 4), publish(1100, 5), compile(1400, 5), publish(1400, 5), checkedTypes(1420, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.firstMs, 400);
  assert.equal(sample.projectMs, 400);
  assert.equal(sample.beforeProject, false);
  assert.equal(sample.earlierCompiles, 1);
});

await check("a project compile whose diagnostics the server does not resend is timed at its compile notification", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), compile(1100, 4), publish(1100, 5), compile(1400, 5), checkedTypes(1420, 5), publish(1421, 5, URI, 2, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.projectMs, 400);
  assert.equal(sample.firstMs, 400);
  assert.equal(sample.projectSent, false);
  assert.equal(sample.typesMs, 421, "the types' publish is not the compile's");
  assert.equal(sample.diagnostics, null);
  assert.equal(summarizeDiagnostics([sample]).projectNotResent, 1);
});

await check("the type warnings are timed at the publish that follows their answer, or at the answer when nothing is resent", () => {
  const sampleOf = (...server) => attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), ...server], file: "Scripts/ui.sd" });
  const unchanged = sampleOf(compile(1300, 5), publish(1301, 5), checkedTypes(1340, 5));
  assert.deepEqual([unchanged.projectMs, unchanged.typesMs, unchanged.typesSent], [301, 340, false]);
  const stale = sampleOf(compile(1100, 4), checkedTypes(1200, 4), publish(1201, 5, URI, 2, 4), compile(1300, 5), publish(1301, 5), checkedTypes(1340, 5), publish(1341, 5, URI, 2, 5));
  assert.deepEqual([stale.firstMs, stale.projectMs, stale.typesMs, stale.typesSent], [301, 301, 341, true], "an answer to an older compile is no tier of this edit");
  const replaced = sampleOf(compile(1300, 5, URI, 8), publish(1301, 5), compile(1400, 5, URI, 9), checkedTypes(1440, 9), publish(1441, 5, URI, 2, 9));
  assert.deepEqual([replaced.projectMs, replaced.typesMs], [301, 441], "a newer compile of the same text takes the check over");
  const early = sampleOf(checkedTypes(1290, 5), compile(1300, 5), publish(1301, 5));
  assert.deepEqual([early.projectMs, early.typesMs, early.typesSent], [301, 301, true], "an answer read before the compile is sent goes out with it");
  const summary = summarizeDiagnostics([unchanged, stale, replaced]);
  assert.deepEqual(summary.typesMs, { min: 340, median: 341, max: 441 });
  assert.equal(summary.typesNotResent, 1);
});

await check("a sample whose type warnings never arrive fails with that reason and keeps its other times", () => {
  const sampleOf = (...server) => attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), ...server], file: "Scripts/ui.sd" });
  const silent = sampleOf(compile(1300, 5), publish(1301, 5));
  assert.match(silent.failure, /the type warnings never arrived: no compiler.didCheckTypes answered a compile of file:..local.Scripts.ui.sd version 5/);
  assert.deepEqual([silent.firstMs, silent.projectMs, silent.typesMs], [301, 301, undefined]);
  assert.match(sampleOf(compile(1300, 5), checkedTypes(1340, 5, { program: "file://local/other.sd" })).failure, /never arrived/, "another program's answer");
  assert.match(sampleOf(compile(1300, 5), checkedTypes(1340, 5, { status: "unavailable", reason: "it took too long" }), publish(1341, 5, URI, 2, 5)).failure, /never arrived: the type check answered unavailable, it took too long/);
  assert.match(sampleOf(compile(1300, 5, URI, null), publish(1301, 5)).failure, /asked for no type check/);
  const summary = summarizeDiagnostics([silent]);
  assert.deepEqual([summary.failures, summary.typesMs], [1, null]);
});

await check("a sample fails without keys, without an edit, on the wrong file, or without the project compile", () => {
  assert.match(attributeDiagnosticsSample({ keys: [], server: [], file: "main.sd" }).failure, /no keydown/);
  assert.match(attributeDiagnosticsSample({ keys: [key(1)], server: [], file: "main.sd" }).failure, /no textDocument\/didChange/);
  assert.match(attributeDiagnosticsSample({ keys: [key(1)], server: [change(2, 3, "file://local/main.sd")], file: "Scripts/ui.sd" }).failure, /reached file:\/\/local\/main.sd, not Scripts\/ui.sd/);
  const early = attributeDiagnosticsSample({ keys: [key(900), key(1000)], server: [change(905, 2), compile(940, 2), publish(940, 2)], file: "Scripts/ui.sd" });
  assert.match(early.failure, /came 95 ms before the last key, so the last key's change never reached it/);
  assert.equal(early.firstMs, undefined);
  const noCompile = attributeDiagnosticsSample({ keys: [key(1)], server: [change(2, 3), publish(30, 3)], file: "Scripts/ui.sd" });
  assert.match(noCompile.failure, /no project compile of file:\/\/local\/Scripts\/ui.sd version 3/);
  assert.equal(noCompile.firstMs, 29);
});

await check("the clock check reports the coarsest step and how far the server's clock falls outside the page's bracket", () => {
  assert.deepEqual(clockCheck({ now: 100, step: 0.1 }, { now: 105, step: 0.005 }, { now: 110, step: 0.1 }), { resolutionMs: 0.1, roundTripMs: 10, skewMs: 0 });
  assert.equal(clockCheck({ now: 100, step: 0.1 }, { now: 113, step: 0.1 }, { now: 110, step: 0.1 }).skewMs, 3);
  assert.equal(clockCheck({ now: 100, step: 0.1 }, { now: 96, step: 0.1 }, { now: 110, step: 0.1 }).skewMs, 4);
});

await check("an older compile's answer takes only the publishes sent while the server handled it, never the edit's own first one", () => {
  const sampleOf = (...server) => attributeDiagnosticsSample({ keys: [key(1000)], server: [...server, compile(1300, 5), publish(1301, 5), checkedTypes(1340, 5), publish(1341, 5, URI, 2, 5)], file: "Scripts/ui.sd" });
  const figures = ({ firstMs, projectMs, typesMs, beforeProject }) => [firstMs, projectMs, typesMs, beforeProject];
  const cases = {
    "the answer to a compile from before the sample publishes": [[change(1010, 5), checkedTypes(1050, 4), publish(1051, 5, URI, 1, 4)], [301, 301, 341, false]],
    "the answer to an older compile publishes nothing before the quick publish": [[change(980, 4), compile(1005, 4), change(1010, 5), checkedTypes(1012, 4), publish(1020, 5)], [20, 301, 341, true]],
    "the answer to a compile from before the sample publishes nothing before the quick publish": [[change(1010, 5), checkedTypes(1012, 4), publish(1020, 5)], [20, 301, 341, true]],
    "the answer to an older compile publishes and the quick publish follows": [[change(980, 4), compile(1005, 4), change(1010, 5), checkedTypes(1012, 4), publish(1013, 5, URI, 1, 4), publish(1020, 5)], [20, 301, 341, true]],
    "the quick publish comes before the answer to an older compile": [[change(980, 4), compile(1005, 4), change(1010, 5), publish(1020, 5), checkedTypes(1030, 4), publish(1031, 5, URI, 1, 4)], [20, 301, 341, true]],
  };
  const taken = Object.fromEntries(Object.entries(cases).map(([name, [server]]) => [name, figures(sampleOf(...server))]));
  assert.deepEqual(taken, Object.fromEntries(Object.entries(cases).map(([name, [, expected]]) => [name, expected])));
});

await check("the server hook marks the publishes sent while the server handles a type check's answer, and none sent after", async () => {
  class MessageEvent {
    #data;
    constructor(data) {
      this.#data = data;
    }
    get data() {
      return this.#data;
    }
  }
  const context = vm.createContext({ MessageEvent, performance: { timeOrigin: 1000, now: () => 5 }, postMessage: () => {}, addEventListener: () => {} });
  vm.runInContext(`(${installServerHook})()`, context);
  const send = (version) => context.postMessage({ method: "textDocument/publishDiagnostics", params: { uri: URI, version, diagnostics: [] } });
  const answer = (typeCheck) => new MessageEvent({ method: "compiler/didCheckTypes", params: { program: MAIN, typeCheck, status: "checked", diagnostics: {} } });
  const event = answer(3);
  send(1);
  event.data;
  await null;
  event.data;
  send(2);
  send(3);
  await null;
  send(4);
  answer(4).data;
  await null;
  send(5);
  const log = JSON.parse(JSON.stringify(vm.runInContext("__diagnosticTiming", context)));
  const three = { program: MAIN, typeCheck: 3 };
  assert.deepEqual(log.filter((e) => e.method === "textDocument/publishDiagnostics").map((e) => [e.version, e.answer ?? null]), [[1, null], [2, three], [3, three], [4, null], [5, null]]);
  assert.equal(log.filter((e) => e.method === "compiler/didCheckTypes").length, 2, "an answer read twice is recorded once");
});

await check("the server hook records what the language server sends and receives on its own clock, a received message at its event's creation rather than after earlier listeners ran, and installs once", () => {
  const posted = [];
  const listeners = [];
  let now = 5;
  class MessageEvent {
    #data;
    constructor(data) {
      this.#data = data;
    }
    get data() {
      return this.#data;
    }
  }
  const context = vm.createContext({
    MessageEvent,
    performance: { timeOrigin: 1000, now: () => now },
    postMessage: (m) => posted.push(m),
    addEventListener: (type, fn) => listeners.push([type, fn]),
  });
  vm.runInContext(`(${installServerHook})()`, context);
  assert.equal(vm.runInContext(`(${installServerHook})().installed`, context), false);
  now = 31;
  listeners.find(([type]) => type === "message")[1]({ timeStamp: 5, data: { jsonrpc: "2.0", method: "textDocument/didChange", params: { textDocument: { uri: URI, version: 7 } } } });
  now = 40;
  vm.runInContext(`postMessage({ jsonrpc: "2.0", method: "compiler/didCompile", params: { typeCheck: 3, program: { uri: "${MAIN}", scripts: { "${URI}": 7 } } } })`, context);
  vm.runInContext(
    `postMessage({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: "${URI}", version: 7, diagnostics: [{ severity: 2, range: { start: { line: 325, character: 27 }, end: { line: 325, character: 41 } }, code: "missing-image", message: "Cannot find image named \`ui_dialogue_bx\`" }, { severity: 1, range: { start: { line: 10, character: 0 }, end: { line: 10, character: 2 } }, code: "validation", message: { kind: "markdown", value: "Unclosed bracket" } }] } })`,
    context,
  );
  vm.runInContext(`postMessage(new ArrayBuffer(4))`, context);
  assert.equal(posted.length, 3);
  const log = vm.runInContext("__diagnosticTiming", context);
  assert.deepEqual(JSON.parse(JSON.stringify(log)), [
    { t: 1005, method: "textDocument/didChange", uri: URI, version: 7 },
    { t: 1040, method: "compiler/didCompile", program: MAIN, typeCheck: 3, scripts: { [URI]: 7 } },
    {
      t: 1040,
      method: "textDocument/publishDiagnostics",
      uri: URI,
      version: 7,
      count: 2,
      diagnostics: [
        { severity: 2, range: { start: { line: 325, character: 27 }, end: { line: 325, character: 41 } }, code: "missing-image", message: "Cannot find image named `ui_dialogue_bx`" },
        { severity: 1, range: { start: { line: 10, character: 0 }, end: { line: 10, character: 2 } }, code: "validation", message: "Unclosed bracket" },
      ],
    },
  ]);
  assert.equal(vm.runInContext("__diagnosticTimingLast", context), 1040);
  assert.equal(vm.runInContext(`(${typesCheckedInServer})()`, context), false, "the compile finished and its types are still out");
  now = 60;
  const older = new MessageEvent({ method: "compiler/didCheckTypes", params: { program: MAIN, typeCheck: 2, status: "checked", diagnostics: {} } });
  assert.equal(older.data.params.typeCheck, 2);
  assert.equal(vm.runInContext(`(${typesCheckedInServer})()`, context), false, "an older compile's answer does not end the sample");
  now = 70;
  const answer = new MessageEvent({ method: "compiler/didCheckTypes", params: { program: MAIN, typeCheck: 3, status: "checked", diagnostics: { [URI]: [{}, {}] } } });
  assert.equal(answer.data.params.typeCheck, 3);
  now = 80;
  assert.equal(answer.data, answer.data);
  assert.equal(vm.runInContext(`(${typesCheckedInServer})()`, context), true);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("__diagnosticTiming", context))).slice(3), [
    { t: 1060, method: "compiler/didCheckTypes", program: MAIN, typeCheck: 2, status: "checked", warnings: {} },
    { t: 1070, method: "compiler/didCheckTypes", program: MAIN, typeCheck: 3, status: "checked", warnings: { [URI]: 2 } },
  ]);
  assert.equal(vm.runInContext("__diagnosticTimingLast", context), 1070);
  listeners.find(([type]) => type === "message")[1]({ timeStamp: 20, data: { jsonrpc: "2.0", method: "textDocument/hover" } });
  assert.equal(vm.runInContext("__diagnosticTimingLast", context), 1070, "a message received before the last one sent does not move the last activity back");
});

await check("the sample loop types each option over the word, restores it, and stops at a line that no longer has the measured shape", async () => {
  const line = "  height = 100%";
  let text = line;
  let selection = null;
  let version = 1;
  let clock = 0;
  const server = [];
  const keys = [];
  globalThis.__diagnosticTiming = server;
  globalThis.window = { __diagnosticKeys: keys };
  const adapter = {
    readLine: async () => text,
    selectToken: async (start, length) => {
      selection = { start, length };
    },
    dismiss: async () => {},
    type: async (typed) => {
      text = text.slice(0, selection.start) + typed + text.slice(selection.start + selection.length);
      clock += 1000;
      keys.push(key(clock));
      version++;
      server.push(change(clock + 5, version), compile(clock + 200, version), publish(clock + 200, version), checkedTypes(clock + 230, version));
    },
    evaluatePage: async (fn) => fn(),
    evaluateServer: async (fn) => fn(),
  };
  const report = { samples: [] };
  await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 303, word: "100%", options: ["90%", "80%"], warmup: 1, samples: 2, settle: 0, timeout: 1000 }, adapter, report);
  assert.deepEqual(report.samples.map((s) => [s.option, s.projectMs, s.typesMs, s.failure]), [["90%", 200, 230, undefined], ["80%", 200, 230, undefined], ["90%", 200, 230, undefined]]);
  assert.equal(report.restoredMatches, true);
  assert.equal(text, line);

  text = line;
  const drifting = { ...adapter, type: async (typed) => { await adapter.type(typed); text += " "; } };
  const broken = { samples: [] };
  await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 303, word: "100%", options: ["90%"], warmup: 0, samples: 3, settle: 0, timeout: 1000 }, drifting, broken);
  assert.equal(broken.samples.length, 1);
  assert.match(broken.samples[0].failure, /line 303 reads "  height = 90% " after typing "90%"/);
  delete globalThis.__diagnosticTiming;
  delete globalThis.window;
});

await check("a sample waits for the last key's change even when an earlier key's compile has already finished", async () => {
  const line = "  height = 100%";
  let text = line;
  let selection = null;
  const server = [];
  const keys = [];
  globalThis.__diagnosticTiming = server;
  globalThis.window = { __diagnosticKeys: keys };
  const timers = [];
  const adapter = {
    readLine: async () => text,
    selectToken: async (start, length) => {
      selection = { start, length };
    },
    dismiss: async () => {},
    type: async (typed) => {
      text = text.slice(0, selection.start) + typed + text.slice(selection.start + selection.length);
      if (typed !== "90%") return;
      keys.push(key(1000), key(1010));
      server.push(change(1005, 2), compile(1006, 2), publish(1006, 2), checkedTypes(1007, 2));
      timers.push(setTimeout(() => server.push(change(1060, 3)), 100));
      timers.push(setTimeout(() => server.push(compile(1400, 3), publish(1400, 3)), 400));
      timers.push(setTimeout(() => server.push(checkedTypes(1460, 3)), 800));
    },
    evaluatePage: async (fn) => fn(),
    evaluateServer: async (fn) => fn(),
  };
  const report = { samples: [] };
  try {
    await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 303, word: "100%", options: ["90%"], warmup: 0, samples: 1, settle: 0, timeout: 5000 }, adapter, report);
  } finally {
    timers.forEach(clearTimeout);
    delete globalThis.__diagnosticTiming;
    delete globalThis.window;
  }
  const [sample] = report.samples;
  assert.equal(sample.failure, undefined, sample.failure);
  assert.equal(sample.version, 3);
  assert.equal(sample.deliveryMs, 50);
  assert.equal(sample.projectMs, 390);
  assert.equal(sample.typesMs, 450);
  assert.equal(sample.earlierCompiles, 1);
});

await check("a line the editor does not have stops the run with the file and line, not a TypeError", async () => {
  const adapter = { readLine: async () => null, evaluatePage: async () => null, evaluateServer: async () => null };
  await assert.rejects(runDiagnosticSamples({ file: "main.sd", line: 9999, word: "x", options: ["y"], warmup: 0, samples: 1, settle: 0, timeout: 10 }, adapter, { samples: [] }), /main\.sd has no line 9999 in the editor/);
  assert.equal(tokenAt(null, "x"), null);
});

await check("typeOption deletes auto-closed brackets and avoids auto-surround while preserving real keystrokes", async () => {
  assert.deepEqual(splitAutoPairSegments("[[bunny"), ["[", "[", "bunny"]);
  assert.deepEqual(splitAutoPairSegments("{1 + }"), ["{", "1 + }"]);
  assert.deepEqual(splitAutoPairSegments("urgent"), ["urgent"]);

  const line = "      _Do you understand_?";
  let text = line;
  let caret = 0;
  let selEnd = 0;
  const pressed = [];
  const typed = [];
  const adapter = {
    peekLine: async () => text,
    press: async (k) => {
      pressed.push(k);
      if (k === "Backspace") {
        if (selEnd > caret) {
          text = text.slice(0, caret) + text.slice(selEnd);
          selEnd = caret;
        }
      } else if (k === "Delete") {
        text = text.slice(0, caret) + text.slice(caret + 1);
        selEnd = caret;
      }
    },
    type: async (s) => {
      typed.push(s);
      if (selEnd > caret) {
        if (s === "[" || s === "{") {
          const close = s === "[" ? "]" : "}";
          text = text.slice(0, caret) + s + text.slice(caret, selEnd) + close + text.slice(selEnd);
          caret += 1;
          selEnd = caret;
          return;
        }
        text = text.slice(0, caret) + text.slice(selEnd);
        selEnd = caret;
      }
      if (s === "[") {
        const close = text.slice(caret - 1, caret) === "[" ? "]]" : "]";
        text = text.slice(0, caret) + "[" + close + text.slice(caret);
        caret += 1;
      } else if (s === "{") {
        text = text.slice(0, caret) + "{}" + text.slice(caret);
        caret += 1;
      } else {
        text = text.slice(0, caret) + s + text.slice(caret);
        caret += s.length;
      }
      selEnd = caret;
    },
  };

  caret = 10;
  selEnd = 13;
  await typeOption(adapter, "[[bunny", { prefix: "      _Do ", suffix: " understand_?", hasSelection: true });
  assert.equal(text, "      _Do [[bunny understand_?");
  assert.deepEqual(typed, ["[", "[", "bunny"]);
  assert.deepEqual(pressed, ["Backspace", "Delete", "Delete", "Delete"]);

  text = line;
  caret = 10;
  selEnd = 13;
  pressed.length = 0;
  typed.length = 0;
  await typeOption(adapter, "{1 + }", { prefix: "      _Do ", suffix: " understand_?", hasSelection: true });
  assert.equal(text, "      _Do {1 + } understand_?");
  assert.deepEqual(typed, ["{", "1 + }"]);
  assert.deepEqual(pressed, ["Backspace", "Delete"]);
});

await check("published diagnostics and --shot are recorded in samples and summarized by option for the edited line", async () => {
  const missingImage = {
    severity: 2,
    range: { start: { line: 325, character: 27 }, end: { line: 325, character: 41 } },
    code: null,
    message: "Cannot find image named `ui_dialogue_bx`",
  };
  const otherLine = {
    severity: 2,
    range: { start: { line: 10, character: 0 }, end: { line: 10, character: 5 } },
    code: null,
    message: "Unrelated warning",
  };
  assert.deepEqual(diagnosticsOnLine([missingImage, otherLine], 326), [missingImage]);

  const line = "  background_image = image.ui_dialogue_box";
  let text = line;
  let selection = null;
  let version = 1;
  let clock = 0;
  const server = [];
  const keys = [];
  const shots = [];
  globalThis.__diagnosticTiming = server;
  globalThis.window = { __diagnosticKeys: keys };
  const adapter = {
    readLine: async () => text,
    peekLine: async () => text,
    selectToken: async (start, length) => {
      selection = { start, length };
    },
    dismiss: async () => {},
    press: async () => {},
    type: async (s) => {
      text = text.slice(0, selection.start) + s + text.slice(selection.start + selection.length);
      clock += 1000;
      keys.push(key(clock));
      version++;
      const diags = s === "ui_dialogue_bx" ? [missingImage, otherLine] : [otherLine];
      server.push(change(clock + 5, version), { t: clock + 20, method: "textDocument/publishDiagnostics", uri: URI, version, count: 1, diagnostics: [otherLine] }, compile(clock + 180, version), { t: clock + 181, method: "textDocument/publishDiagnostics", uri: URI, version, count: diags.length, diagnostics: diags }, checkedTypes(clock + 190, version));
    },
    screenshot: async (outPath) => {
      shots.push({ outPath, text });
    },
    evaluatePage: async (fn) => fn(),
    evaluateServer: async (fn) => fn(),
  };
  const report = { file: "Scripts/ui.sd", line: 326, samples: [] };
  try {
    await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 326, word: "ui_dialogue_box", options: ["ui_dialogue_bx"], warmup: 1, samples: 2, settle: 0, timeout: 1000, shot: "squiggle.png" }, adapter, report);
  } finally {
    delete globalThis.__diagnosticTiming;
    delete globalThis.window;
  }
  const printed = finishReport(report);
  assert.equal(shots.length, 1);
  assert.equal(shots[0].text, "  background_image = image.ui_dialogue_bx");
  assert.equal(report.screenshotSample, 3);
  assert.equal(report.screenshotOption, "ui_dialogue_bx");
  assert.deepEqual(printed.summary.lineDiagnostics, {
    ui_dialogue_box: { first: [], project: [] },
    ui_dialogue_bx: { first: [], project: [missingImage] },
  });
  assert.equal(report.samples[2].projectDiagnostics.length, 2, "full report keeps all file diagnostics for --json");
  assert.deepEqual(printed.samples[2].projectDiagnostics, [missingImage], "printed stdout filters diagnostics to the edited line");
  assert.deepEqual(summarizeLineDiagnostics(report.samples, 326), printed.summary.lineDiagnostics);
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all diagnostic timing checks passed");
