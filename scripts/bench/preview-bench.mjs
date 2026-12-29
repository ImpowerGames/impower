#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleBench, count, optionOffers, value } from "./benchLauncher.mjs";
import { DIALOGUE_WORDS, FIXTURE_PORTRAIT, besideTarget, dialogueSpot, resolveBeside } from "./dialogue-edit.mjs";
import { STRUCTURAL_TEXT, buildLoopFixture, writePreviewFixture } from "./preview-fixture.mjs";
import { WAIT_SECONDS, describeLoad, loadBefore, loadReport, loadedWarning, machine as thisMachine, reserveMachine } from "./quiet-machine.mjs";

const IMAGE_RE = /\.(png|apng|jpeg|jpg|gif|bmp|svg|webp)$/i;
export { STRUCTURAL_TEXT };

export function parseBenchArgs(args) {
  const out = { mode: "both", samples: 12, warmup: 4 };
  const given = new Set();
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    given.add(name);
    switch (name) {
      case "--project":
        out.project = value(args, i++, name);
        break;
      case "--fixture":
        out.fixture = true;
        break;
      case "--loop":
        out.loop = count(value(args, i++, name), name, 1);
        break;
      case "--line":
        out.line = count(value(args, i++, name), name, 1);
        break;
      case "--word":
        out.word = value(args, i++, name);
        break;
      case "--options":
        out.options = value(args, i++, name).split(",").filter(Boolean);
        break;
      case "--mode": {
        const mode = value(args, i++, name);
        if (!["preview", "edit", "both", "coverage", "cold", "packed", "select"].includes(mode)) throw new Error("--mode is preview, edit, both, coverage, cold, packed or select");
        out.mode = mode;
        break;
      }
      case "--pins":
        out.pins = optionOffers(value(args, i++, name), name);
        break;
      case "--played":
        out.played = optionOffers(value(args, i++, name), name);
        break;
      case "--from":
        out.from = count(value(args, i++, name), name, 1);
        break;
      case "--structural":
        out.structural = true;
        break;
      case "--dialogue":
        out.dialogue = true;
        break;
      case "--accept":
        out.accept = value(args, i++, name);
        break;
      case "--beside":
        out.beside = besideTarget(value(args, i++, name));
        break;
      case "--text":
        out.text = value(args, i++, name);
        if (!out.text.trim() || /[\r\n]/.test(out.text)) throw new Error("--text is one line of text");
        break;
      case "--indent":
        out.indent = count(value(args, i++, name), name, 0);
        break;
      case "--no-flow-reuse":
        out.noFlowReuse = true;
        break;
      case "--heap-probe":
        out.heapProbe = value(args, i++, name);
        break;
      case "--samples":
        out.samples = count(value(args, i++, name), name, 1);
        break;
      case "--warmup":
        out.warmup = count(value(args, i++, name), name, 0);
        break;
      case "--wait":
        out.wait = count(value(args, i++, name), name, 0);
        break;
      case "--json":
        out.json = value(args, i++, name);
        break;
      case "--starting-values":
        out.startingValues = JSON.parse(value(args, i++, name));
        break;
      case "--cpu-prof":
        out.cpuProf = value(args, i++, name);
        break;
      case "--high-priority":
        out.highPriority = true;
        break;
      default:
        throw new Error(`unknown argument ${name}`);
    }
  }
  if (out.project && out.fixture) throw new Error("--project and --fixture are exclusive");
  if (out.loop != null && !out.fixture) throw new Error("--loop needs --fixture");
  if (out.heapProbe && out.cpuProf) throw new Error("--heap-probe and --cpu-prof are exclusive");
  if (!out.project && !out.fixture) throw new Error("pass --project <dir> or --fixture");
  if (["coverage", "cold", "packed"].includes(out.mode)) {
    const unrouted = ["--pins", "--played"].filter((flag) => given.has(flag));
    if (unrouted.length) throw new Error(`${unrouted.join(", ")} does not apply to --mode ${out.mode}, which searches no route`);
  }
  if (out.mode === "packed") {
    const unread = ["--no-flow-reuse", "--heap-probe", "--starting-values", "--cpu-prof", "--high-priority"].filter((flag) => given.has(flag));
    if (unread.length) throw new Error(`${unread.join(", ")} does not apply to --mode packed`);
  }
  if (out.mode === "coverage") {
    const timing = ["--high-priority", "--wait"].filter((flag) => given.has(flag));
    if (timing.length) throw new Error(`${timing.join(", ")} does not apply to --mode coverage, which times nothing`);
  }
  if ((out.mode === "select") !== (out.from != null)) throw new Error("--mode select and --from go together");
  if (out.mode === "select") {
    if (out.structural || out.word != null || out.options) throw new Error("--mode select takes --line and --from, and edits nothing");
    if (out.project && out.line == null) throw new Error("--project --mode select needs --line");
    if (out.from === out.line) throw new Error("--from names the line the caret leaves, so it differs from --line");
  }
  if (out.text != null && !out.structural && !out.dialogue) throw new Error("--text needs --structural or --dialogue");
  if (out.accept != null && !out.dialogue) throw new Error("--accept needs --dialogue");
  if (out.beside && !out.dialogue) throw new Error("--beside needs --dialogue");
  if (out.beside === FIXTURE_PORTRAIT && !out.fixture) throw new Error("--beside portrait needs --fixture");
  if (out.dialogue) {
    if (out.structural) throw new Error("--dialogue and --structural are exclusive");
    if (out.mode !== "both" && out.mode !== "edit") throw new Error("--dialogue measures the edit mode alone");
    if ((out.accept != null) !== (out.options != null)) throw new Error("--accept <opening> and --options <accepted text>,... go together: the benchmark has no completion list to read");
    if (out.accept != null && out.text != null && !out.beside) throw new Error("--text is what the typed form types, and --accept measures the accepted form");
    if (out.options?.some((option) => option === out.accept)) throw new Error("--options names what accepting a suggestion leaves, so it differs from --accept");
    out.mode = "edit";
  }
  if (out.indent != null && !out.structural) throw new Error("--indent needs --structural");
  if (out.structural) {
    if (out.mode !== "both" && out.mode !== "edit") throw new Error("--structural measures the edit mode alone");
    out.mode = "edit";
    if (out.project && out.line == null) throw new Error("--project --structural needs --line");
  } else if (out.project && !["coverage", "cold", "select"].includes(out.mode) && (out.line == null || out.word == null)) throw new Error("--project needs --line and --word");
  return out;
}

export function benchTarget(options, target) {
  if (options.dialogue) return { line: options.line ?? target.dialogue.line, word: options.word ?? target.dialogue.word };
  const line = options.line ?? target.line;
  if (options.mode === "select" && options.from === line) throw new Error(`--from names the line the caret leaves, so it differs from the fixture's target line ${line}; pass another --line`);
  return { line, word: options.mode === "select" ? options.word : (options.word ?? target.word) };
}

export function structuralEdits(documentText, line, text, indent) {
  const lines = documentText.split(/\r?\n/);
  if (line < 1 || line > lines.length) throw new Error(`there is no line ${line}`);
  const lineText = lines[line - 1];
  const eol = documentText.includes("\r\n") ? "\r\n" : "\n";
  const inserted = (indent != null ? " ".repeat(indent) : (/^\s*/.exec(lineText)?.[0] ?? "")) + text;
  const end = { line: line - 1, character: lineText.length };
  return {
    lineText,
    inserted,
    insert: { range: { start: end, end }, text: eol + inserted },
    remove: { range: { start: end, end: { line, character: inserted.length } }, text: "" },
  };
}

const typedWords = (word, text) => (text != null ? [text, word] : DIALOGUE_WORDS.filter((w) => w !== word));

export function benchRuns(options, { line, word, source, fileNames }) {
  const portrait = (at, modes) => {
    const lineText = source.split(/\r?\n/)[at.line - 1] ?? "";
    const around = tokenAround(lineText, at.word);
    if (!around) throw new Error(`"${at.word}" is not on line ${at.line}: ${JSON.stringify(lineText)}`);
    const replacements = (!options.dialogue && options.options) || imageOptions(fileNames, around.prefix, around.token);
    if (!replacements.length) throw new Error(`no image file starts with ${around.prefix}: pass --options`);
    return modes.map((mode) => ({ name: mode, config: { ...at, mode, options: replacements } }));
  };
  if (options.structural) return [{ name: "edit", config: { line, word, mode: "edit", options: [], structural: structuralEdits(source, line, options.text ?? STRUCTURAL_TEXT, options.indent) } }];
  if (options.mode === "select") return [{ name: "select", config: { line, word, mode: "select", options: [] } }];
  if (!options.dialogue) return portrait({ line, word }, options.mode === "both" ? ["preview", "edit"] : [options.mode]);
  const spot = dialogueSpot(source, line, word);
  const runs = [];
  if (options.accept == null || options.beside) runs.push({ name: "dialogue", label: "dialogue typed", config: { line, word, mode: "edit", options: [], dialogue: { spot, words: typedWords(word, options.text) } } });
  if (options.accept != null) runs.push({ name: "dialogue-accepted", label: "dialogue suggestion accepted", config: { line, word, mode: "edit", options: [], dialogue: { spot, words: options.options, opening: options.accept } } });
  if (options.beside) {
    const labels = { edit: "portrait swap accepted", preview: "portrait suggestion highlighted" };
    runs.push(...portrait(options.beside, ["edit", "preview"]).map((run) => ({ ...run, label: labels[run.name] })));
  }
  return runs;
}

const BESIDE_ROWS = [
  ["compile, game and route", (r) => r.wall["worker compile, game and route"]],
  ["  compile", (r) => r.wall["(of which compile)"]],
  ...["incrementalParse", "ink/parse", "populateMorphChannel"].map((name) => [`    ${name}`, (r) => r.phases[name] ?? { median: 0 }]),
  ["  updateProgram", (r) => r.wall["(of which worker game.updateProgram)"]],
  ["  route", (r) => r.wall["(of which route)"]],
  ["load", (r) => r.wall["worker game.load"]],
  ["message clone", (r) => r.wall["(of which message clone)"]],
  ["total without the DOM", (r) => r.wall["total without the DOM"]],
  ["connect, with its clone", (r) => r.wall["worker connect"]],
  ["display, with its clone", (r) => r.wall["worker preview"]],
];

export function besideTable(reports) {
  const width = Math.max(...reports.map((r) => r.label.length)) + 2;
  const row = (name, cells) => `  ${name.padEnd(26)}${cells.map((cell) => cell.padStart(width)).join("")}`;
  return [
    "worker time side by side (medians, ms)",
    row("", reports.map((r) => r.label)),
    ...BESIDE_ROWS.map(([name, read]) => row(name, reports.map((r) => read(r.report).median.toFixed(1)))),
    row("display path", reports.map((r) => Object.keys(r.report.paths).join(", "))),
  ].join("\n");
}

export function tokenAround(lineText, word) {
  const at = lineText.indexOf(word);
  if (at < 0) return null;
  let start = at;
  let end = at + word.length;
  while (start > 0 && /\w/.test(lineText[start - 1])) start--;
  while (end < lineText.length && /\w/.test(lineText[end])) end++;
  return { token: lineText.slice(start, end), prefix: lineText.slice(start, at) };
}

export function imageOptions(fileNames, prefix, token) {
  const stems = fileNames.filter((f) => IMAGE_RE.test(f)).map((f) => path.basename(f).replace(/\.[^.]+$/, ""));
  return [...new Set(stems)].filter((s) => s.startsWith(prefix) && s !== token).sort();
}

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else out.push(full);
  }
  return out;
}

const measureInProcess = (script, profile, config) => spawnSync(process.execPath, ["--max-old-space-size=4096", "--expose-gc", ...profile, script, JSON.stringify(config)], { stdio: "inherit", windowsHide: true }).status === 0;

export async function runLoaded(machine, json, run) {
  const before = await loadBefore(machine);
  const stop = machine.startLoad();
  const passed = run();
  const load = loadReport(before, stop());
  console.log(loadedWarning(load) ?? describeLoad(load));
  if (passed && json) fs.writeFileSync(json, JSON.stringify({ ...JSON.parse(fs.readFileSync(json, "utf8")), load }, null, 2));
  return passed;
}

export async function main(args, machine = thisMachine) {
  const options = parseBenchArgs(args);
  if (options.mode === "coverage") return bench(options, machine);
  const reservation = await reserveMachine(machine, "preview-bench.mjs", { waitSeconds: options.wait ?? WAIT_SECONDS, log: console.log });
  try {
    await bench(options, machine);
  } finally {
    reservation.release();
  }
}

async function bench(options, machine) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-bench-"));
  try {
    let { project, line, word } = options;
    if (options.fixture) {
      project = path.join(scratch, "fixture");
      const target = writePreviewFixture(project, options.loop != null ? buildLoopFixture({ passes: options.loop }) : undefined);
      ({ line, word } = benchTarget(options, target));
      options.beside = resolveBeside(options.beside, target);
      console.log(`fixture: ${project}`);
    }
    project = path.resolve(project);
    if (options.mode === "coverage") {
      const script = await bundleBench("programCoverage.ts", scratch, null);
      const json = options.json && path.resolve(`${options.json}.coverage.json`);
      const run = spawnSync(process.execPath, ["--max-old-space-size=4096", script, JSON.stringify({ project, json })], { stdio: "inherit", windowsHide: true });
      process.exitCode = run.status === 0 ? 0 : 1;
      return;
    }
    const cpuProfDir = options.cpuProf && path.resolve(options.cpuProf);
    const heapProbe = options.heapProbe && path.resolve(options.heapProbe);
    if (options.mode === "cold") {
      const script = await bundleBench("previewBench.ts", scratch, cpuProfDir);
      const json = options.json ? path.resolve(`${options.json}.cold.json`) : undefined;
      const config = { project, line, word, options: [], mode: "cold", samples: options.samples, warmup: options.warmup, highPriority: options.highPriority, json, heapProbe: heapProbe && `${heapProbe}.cold`, windows: cpuProfDir && path.join(cpuProfDir, "cold.windows.json") };
      const profile = cpuProfDir ? ["--cpu-prof", "--cpu-prof-dir", cpuProfDir, "--cpu-prof-name", "cold.cpuprofile"] : [];
      const passed = await runLoaded(machine, json, () => measureInProcess(script, profile, config));
      process.exitCode = passed ? 0 : 1;
      return;
    }
    const cpuProf = options.cpuProf && path.resolve(options.cpuProf);
    const source = fs.readFileSync(path.join(project, "main.sd"), "utf8");
    const runs = benchRuns(options, { line, word, source, fileNames: listFiles(project) });
    const script = await bundleBench(options.mode === "packed" ? "packedProgramBench.ts" : "previewBench.ts", scratch, cpuProf);
    const reports = [];
    let failed = false;
    for (const { name, label, config: edit } of runs) {
      const json = options.json ? path.resolve(`${options.json}.${name}.json`) : path.join(scratch, `${name}.json`);
      const gaps = cpuProf ? path.join(cpuProf, `${name}.gaps.json`) : undefined;
      const config = { ...edit, project, from: options.from, samples: options.samples, warmup: options.warmup, highPriority: options.highPriority, json, gaps, noFlowReuse: options.noFlowReuse, heapProbe: heapProbe && `${heapProbe}.${name}`, windows: cpuProf && path.join(cpuProf, `${name}.windows.json`), startingValues: options.startingValues, pins: options.pins, played: options.played };
      const profile = cpuProf ? ["--cpu-prof", "--cpu-prof-dir", cpuProf, "--cpu-prof-name", `${name}.cpuprofile`] : [];
      if (!(await runLoaded(machine, json, () => measureInProcess(script, profile, config)))) failed = true;
      else if (options.beside) reports.push({ label, report: JSON.parse(fs.readFileSync(json, "utf8")) });
      console.log("");
    }
    if (reports.length) console.log(besideTable(reports));
    process.exitCode = failed ? 1 : 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
