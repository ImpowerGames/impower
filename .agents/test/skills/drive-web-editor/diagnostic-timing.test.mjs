#!/usr/bin/env node

import assert from "node:assert/strict";
import vm from "node:vm";
import * as timing from "../../../skills/drive-web-editor/diagnostic-timing.mjs";

const { attributeDiagnosticsSample, clockCheck, installServerHook, parseDiagnosticsArgs, projectCompiledInServer, projectFile, replacementCycle, runDiagnosticSamples, sameFile, summarizeDiagnostics, tokenAt, verdict } = timing;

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
const compile = (t, version, uri = URI) => ({ t, method: "compiler/didCompile", scripts: { "file://local/main.sd": 1, [uri]: version } });
const publish = (t, version, uri = URI, count = 2) => ({ t, method: "textDocument/publishDiagnostics", uri, version, count });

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
  assert.throws(() => parseDiagnosticsArgs(["--project", "a", "--fixture"], "web"), /exclusive/);
  assert.throws(() => parseDiagnosticsArgs(["--fixture", "--samples", "0"], "web"), /--samples must be an integer of at least 1/);
  for (const bad of ["../main.sd", "/main.sd", "C:/x/main.sd", "Scripts//ui.sd", "Scripts/./ui.sd"]) assert.throws(() => projectFile(bad), /a path inside the project/, bad);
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
  const sample = attributeDiagnosticsSample({ keys: [key(990), key(1000)], server: [change(995, 4), change(1010, 5), compile(1300, 5), publish(1300.5, 5)], file: "Scripts/ui.sd" });
  assert.deepEqual(sample, { uri: URI, version: 5, keys: 2, changes: 2, deliveryMs: 10, earlierCompiles: 0, firstMs: 300.5, projectMs: 300.5, beforeProject: false, projectSent: true, diagnostics: 2 });
  const summary = summarizeDiagnostics([sample, { ...sample, firstMs: 280, projectMs: 280 }, { failure: "x" }]);
  assert.deepEqual(summary.firstMs, { min: 280, median: 300.5, max: 300.5 });
  assert.equal(summary.failures, 1);
  assert.equal(verdict(summary), "no diagnostics arrived before the project compile's in any sample");
});

await check("a publish before any compile is the fast tier, timed apart from the project compile's", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), publish(1060, 5, URI, 1), compile(1300, 5), publish(1300, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.firstMs, 60);
  assert.equal(sample.projectMs, 300);
  assert.equal(sample.beforeProject, true);
  assert.equal(verdict(summarizeDiagnostics([sample])), "diagnostics arrived before the project compile's in 1 of 1 samples");
});

await check("a compile of an older version, which the server publishes under the newest version, is neither tier", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(990), key(1000)], server: [change(992, 4), change(1010, 5), compile(1100, 4), publish(1100, 5), compile(1400, 5), publish(1400, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.firstMs, 400);
  assert.equal(sample.projectMs, 400);
  assert.equal(sample.beforeProject, false);
  assert.equal(sample.earlierCompiles, 1);
});

await check("a project compile whose diagnostics the server does not resend is timed at its compile notification", () => {
  const sample = attributeDiagnosticsSample({ keys: [key(1000)], server: [change(1010, 5), compile(1100, 4), publish(1100, 5), compile(1400, 5)], file: "Scripts/ui.sd" });
  assert.equal(sample.projectMs, 400);
  assert.equal(sample.firstMs, 400);
  assert.equal(sample.projectSent, false);
  assert.equal(sample.diagnostics, null);
  assert.equal(summarizeDiagnostics([sample]).projectNotResent, 1);
});

await check("a sample fails without keys, without an edit, on the wrong file, or without the project compile", () => {
  assert.match(attributeDiagnosticsSample({ keys: [], server: [], file: "main.sd" }).failure, /no keydown/);
  assert.match(attributeDiagnosticsSample({ keys: [key(1)], server: [], file: "main.sd" }).failure, /no textDocument\/didChange/);
  assert.match(attributeDiagnosticsSample({ keys: [key(1)], server: [change(2, 3, "file://local/main.sd")], file: "Scripts/ui.sd" }).failure, /reached file:\/\/local\/main.sd, not Scripts\/ui.sd/);
  const noCompile = attributeDiagnosticsSample({ keys: [key(1)], server: [change(2, 3), publish(30, 3)], file: "Scripts/ui.sd" });
  assert.match(noCompile.failure, /no project compile of file:\/\/local\/Scripts\/ui.sd version 3/);
  assert.equal(noCompile.firstMs, 29);
});

await check("the clock check reports the coarsest step and how far the server's clock falls outside the page's bracket", () => {
  assert.deepEqual(clockCheck({ now: 100, step: 0.1 }, { now: 105, step: 0.005 }, { now: 110, step: 0.1 }), { resolutionMs: 0.1, roundTripMs: 10, skewMs: 0 });
  assert.equal(clockCheck({ now: 100, step: 0.1 }, { now: 113, step: 0.1 }, { now: 110, step: 0.1 }).skewMs, 3);
  assert.equal(clockCheck({ now: 100, step: 0.1 }, { now: 96, step: 0.1 }, { now: 110, step: 0.1 }).skewMs, 4);
});

await check("the server hook records what the language server sends and receives, stamped on its own clock, and installs once", () => {
  const posted = [];
  const listeners = [];
  let now = 5;
  const context = vm.createContext({
    performance: { timeOrigin: 1000, now: () => now },
    postMessage: (m) => posted.push(m),
    addEventListener: (type, fn) => listeners.push([type, fn]),
  });
  vm.runInContext(`(${installServerHook})()`, context);
  assert.equal(vm.runInContext(`(${installServerHook})().installed`, context), false);
  listeners.find(([type]) => type === "message")[1]({ data: { jsonrpc: "2.0", method: "textDocument/didChange", params: { textDocument: { uri: URI, version: 7 } } } });
  now = 40;
  vm.runInContext(`postMessage({ jsonrpc: "2.0", method: "compiler/didCompile", params: { program: { scripts: { "${URI}": 7 } } } })`, context);
  vm.runInContext(`postMessage({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: "${URI}", version: 7, diagnostics: [{}, {}] } })`, context);
  vm.runInContext(`postMessage(new ArrayBuffer(4))`, context);
  assert.equal(posted.length, 3);
  const log = vm.runInContext("__diagnosticTiming", context);
  assert.deepEqual(JSON.parse(JSON.stringify(log)), [
    { t: 1005, method: "textDocument/didChange", uri: URI, version: 7 },
    { t: 1040, method: "compiler/didCompile", scripts: { [URI]: 7 } },
    { t: 1040, method: "textDocument/publishDiagnostics", uri: URI, version: 7, count: 2 },
  ]);
  assert.equal(vm.runInContext(`(${projectCompiledInServer})()`, context), true);
});

await check("the sample loop types each option over the word, restores it, and stops at a line that no longer has the measured shape", async () => {
  const line = "  height = 100%";
  let text = line;
  let selection = null;
  let version = 1;
  let server = [];
  let keys = [];
  let clock = 0;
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
      server.push(change(clock + 5, version), compile(clock + 200, version), publish(clock + 200, version));
    },
    evaluatePage: async (fn) => (fn === timing.takePageKeys ? keys.splice(0) : null),
    evaluateServer: async (fn) => {
      if (fn === timing.takeServerEvents) return server.splice(0);
      if (fn === timing.serverQuietFor) return { quietMs: null };
      if (fn === projectCompiledInServer) return server.some((e) => e.method === "compiler/didCompile");
      throw new Error("unexpected server call");
    },
  };
  const report = { samples: [] };
  await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 303, word: "100%", options: ["90%", "80%"], warmup: 1, samples: 2, settle: 0, timeout: 1000 }, adapter, report);
  assert.deepEqual(report.samples.map((s) => [s.option, s.projectMs, s.failure]), [["90%", 200, undefined], ["80%", 200, undefined], ["90%", 200, undefined]]);
  assert.equal(report.restoredMatches, true);
  assert.equal(text, line);

  text = line;
  const drifting = { ...adapter, type: async (typed) => { await adapter.type(typed); text += " "; } };
  const broken = { samples: [] };
  await runDiagnosticSamples({ file: "Scripts/ui.sd", line: 303, word: "100%", options: ["90%"], warmup: 0, samples: 3, settle: 0, timeout: 1000 }, drifting, broken);
  assert.equal(broken.samples.length, 1);
  assert.match(broken.samples[0].failure, /line 303 reads "  height = 90% " after typing "90%"/);
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all diagnostic timing checks passed");
