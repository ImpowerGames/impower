import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const canonical = file => fs.realpathSync.native(file);
const readJson = file => {
  if (!fs.lstatSync(file).isFile() || canonical(file) !== file) throw new Error("Result is outside its owned file path");
  return JSON.parse(fs.readFileSync(file, "utf8"));
};

export function suiteInvocation(command, root) {
  const words = command.match(/"[^"]*"|'[^']*'|[^\s'"]+/g) ?? [];
  const tokens = words.map(token => token.replace(/^(['"])(.*)\1$/, "$2"));
  const [node, runner, operation, target, ...args] = tokens;
  const script = path.join(root, "scripts", "test-suite.mjs");
  if (!node || !/^(?:.*[\\/])?node(?:\.exe)?$/i.test(node) || !runner || path.resolve(root, runner) !== script || operation !== "run") return null;
  const literal = /^(?:"[^"]*"|'[^']*'|[^\s'"]+)(?:[ \t]+(?:"[^"]*"|'[^']*'|[^\s'"]+))*$/;
  if (!target || !literal.test(command.trim()) || /[;&|<>$%\x60\r\n]/.test(command)) throw new Error("Expected one literal suite invocation");
  const files = [];
  let waitMs = 0, fileTimeoutMs = 1800000;
  const options = new Set();
  for (let i = 0; i < args.length; i++) {
    const value = args[i];
    if (!value.startsWith("-")) files.push(value);
    else {
      const seconds = Number(args[++i]);
      if (options.has(value) || !Number.isFinite(seconds) || seconds < 0) throw new Error("Invalid suite invocation option");
      options.add(value);
      if (value === "--wait") waitMs = seconds * 1000;
      else if (value === "--file-timeout" && Number.isInteger(seconds)) fileTimeoutMs = seconds * 1000;
      else throw new Error("Unsupported suite invocation option");
    }
  }
  if (!files.length) throw new Error("Suite invocation must name its test files");
  return { node, script, packageRoot: path.resolve(root, target), target, args, files, waitMs, fileTimeoutMs };
}

export function authorSuiteReceipt(suite, root, head, directory, half) {
  const { createReceiptDescriptor } = require("../../../scripts/test-suite-receipt.mjs");
  return createReceiptDescriptor({
    directory: fs.mkdtempSync(path.join(canonical(directory), half + "-suite-")),
    operation: "redgreen-" + half, head, runnerRoot: root, packageRoot: suite.packageRoot,
    files: suite.files, waitMs: suite.waitMs, fileTimeoutMs: suite.fileTimeoutMs, outerTimeoutMs: Number.MAX_SAFE_INTEGER,
  });
}

const failureKind = message => {
  const heading = message.replace(/\x1b\[[0-9;]*m/g, "").trimStart().split(/\r?\n/, 1)[0];
  if (/^AssertionError(?:[: \[]|$)/.test(heading)) return "assertion";
  if (/^(?:Error(?: \[[A-Z_]+\])?: )?(?:Cannot find (?:module|package)|Failed to (?:load url|resolve import))\b/.test(heading)) return "import";
  if (/^(?:SyntaxError:|(?:Error: )?Transform failed\b)/.test(heading)) return "syntax";
  return "unknown";
};

export function classifySuiteReports(reports, exit) {
  const reasons = new Set();
  let count = 0;
  for (const { report, expected } of reports) {
    if (!expected || typeof report.success !== "boolean"
      || !Array.isArray(report.testResults) || report.testResults.length !== expected) return "unknown";
    const counts = { passed: 0, failed: 0, pending: 0, skipped: 0, todo: 0 };
    for (const file of report.testResults) {
      if (!Array.isArray(file.assertionResults) || typeof file.message !== "string") return "unknown";
      if (file.message) {
        const kind = failureKind(file.message);
        reasons.add(kind === "assertion" ? "unknown" : kind);
      }
      for (const test of file.assertionResults) {
        if (!Object.hasOwn(counts, test.status) || !Array.isArray(test.failureMessages)
          || test.failureMessages.some(message => typeof message !== "string")) return "unknown";
        counts[test.status]++;
        if (test.status === "failed") {
          if (!test.failureMessages.length) return "unknown";
          test.failureMessages.forEach(message => reasons.add(failureKind(message)));
        }
      }
      if (!file.message && !file.assertionResults.some(test => test.status === "failed" || test.status === "passed")) return "unknown";
    }
    if (report.numFailedTests !== counts.failed || report.numPassedTests !== counts.passed
      || report.numTotalTests !== Object.values(counts).reduce((sum, n) => sum + n, 0)) return "unknown";
    count += counts.passed + counts.failed;
    if (exit === 0 && report.success !== true) return "unknown";
  }
  if (reasons.has("import")) return "import";
  if (reasons.has("syntax")) return "syntax";
  if (reasons.has("unknown")) return "unknown";
  if (exit === 0 && count && !reasons.size) return "passed";
  return exit === 1 && reasons.has("assertion") ? "assertion" : "unknown";
}

export function readSuiteEvidence(authored, child) {
  const receiptPath = authored.descriptor.receiptFile;
  try {
    const raw = readJson(receiptPath);
    if (!child.pid || raw.coordinator?.pid !== child.pid || child.signal || child.error) throw new Error("Suite child identity or exit is unconfirmed");
    const { readReceiptDisposition } = require("../../../scripts/test-suite-receipt.mjs");
    const disposition = readReceiptDisposition(authored, { coordinator: raw.coordinator });
    if (!disposition.confirmed) throw new Error(disposition.error);
    const { record } = disposition;
    if (child.status === 75 && (record.outcome?.exit === 75
      || (!record.attempts.length && ["waiting", "preparation-refused"].includes(record.phase)))) {
      return { receiptPath, reason: "notrun" };
    }
    if (record.phase !== "complete" || !record.outcome?.complete || record.outcome.exit !== child.status) {
      throw new Error("Suite receipt has no complete result for this exit");
    }
    const select = record.attempts.find(attempt => attempt.mode === "select");
    const merge = record.attempts.find(attempt => attempt.mode === "merge");
    const attempts = record.attempts.filter(attempt => attempt.mode === "run-direct");
    if (!select?.terminal || !merge?.terminal || attempts.length !== authored.descriptor.files.length) {
      throw new Error("Suite receipt does not cover the requested files");
    }
    const selected = readJson(path.join(select.directory, "vitest.json"));
    if (selected.version !== 1 || !Array.isArray(selected.specifications)) throw new Error("Missing selected specifications");
    const merged = readJson(path.join(merge.directory, "vitest.json"));
    const blobs = attempts.map(attempt => attempt.id + ".json").sort();
    if (merged.version !== 1 || merged.status !== record.outcome.status || !Array.isArray(merged.blobs)
      || JSON.stringify([...merged.blobs].sort()) !== JSON.stringify(blobs)) {
      throw new Error("Suite aggregate does not match the owned test attempts");
    }
    const reports = authored.descriptor.files.map(file => {
      const matches = attempts.filter(attempt => attempt.file === file && attempt.terminal);
      if (matches.length !== 1) throw new Error("Missing unique completed test attempt");
      const report = readJson(path.join(matches[0].directory, "vitest.json"));
      if (!Array.isArray(report.testResults) || report.testResults.some(result => canonical(result.name) !== file)) {
        throw new Error("Vitest result names the wrong file");
      }
      return { report, expected: selected.specifications.filter(spec => spec.file === file).length };
    });
    return { receiptPath, reason: classifySuiteReports(reports, child.status) };
  } catch (error) {
    return { receiptPath, reason: "unknown", error: error.message };
  }
}
