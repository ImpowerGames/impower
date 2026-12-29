#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { workspaceAliases } from "../../../scripts/bench/benchLauncher.mjs";
import { parseArgs as parseCompilerProfileArgs } from "../../../scripts/bench/compiler-profile.mjs";
import { totalLength, uncovered, within } from "../../../scripts/bench/phaseGaps.mjs";
import { dialogueEditProblem, dialoguePaintProblem, dialogueSpot } from "../../../scripts/bench/dialogue-edit.mjs";
import * as languageServerBench from "../../../scripts/bench/language-server-bench.mjs";
import * as bench from "../../../scripts/bench/preview-bench.mjs";
import { buildLoopFixture, buildPreviewFixture, writePreviewFixture } from "../../../scripts/bench/preview-fixture.mjs";
import { BYPASS, GAPS } from "../../../scripts/bench/profile-groups.mjs";
import { parseShareArgs, profileShares, repositoryPath } from "../../../scripts/bench/profile-shares.mjs";
import { LOADED_PERCENT } from "../../../scripts/bench/quiet-machine.mjs";
import { acquire, acquireWaiting, slotFile } from "../../../scripts/test-suite-process.mjs";

const { imageOptions, parseBenchArgs, tokenAround } = bench;

const HERE = fileURLToPath(new URL("../../../scripts/bench", import.meta.url));
const UNRESERVED_BENCH = `
  import { main } from ${JSON.stringify(pathToFileURL(path.join(HERE, "preview-bench.mjs")).href)};
  import { machine } from ${JSON.stringify(pathToFileURL(path.join(HERE, "quiet-machine.mjs")).href)};
  await main(process.argv.slice(2), { ...machine, acquire: async () => ({ release() {} }) });
`;
const runBench = (...args) => spawnSync(process.execPath, ["--input-type=module", "-e", UNRESERVED_BENCH, "--", HERE, ...args], { encoding: "utf8", timeout: 1_200_000, windowsHide: true });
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

await check("the benchmark waits for the run that holds the machine, or stops with its name (I-3488)", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bench-reservation-"));
  const store = { root, census: () => [], memory: () => 8192 };
  const args = ["--project", path.join(root, "no-project"), "--line", "1", "--word", "x"];
  const lines = [];
  const { log } = console;
  console.log = (line) => lines.push(line);
  try {
    const holder = acquire("the holding suite", store);
    const machine = (onWait) => ({ acquire: (run, options) => acquireWaiting(run, { ...options, ...store, pollMs: 10, onWait: (row) => (options.onWait(row), onWait?.()) }) });
    await assert.rejects(bench.main([...args, "--wait", "0"], machine()), /no measurement was taken: .*the holding suite \(writer, slot 1, reserved\)/);
    await assert.rejects(bench.main([...args, "--wait", "60"], machine(() => fs.existsSync(holder.file) && holder.release())), /ENOENT.*no-project/, "the run goes ahead once the machine is free");
    assert.match(lines[0], /^waiting up to 60 s for the machine: A measurement runs alone/);
    assert.equal(fs.existsSync(slotFile(root, 1)), false);
  } finally {
    console.log = log;
    fs.rmSync(root, { recursive: true, force: true });
  }
  assert.equal(parseBenchArgs(["--fixture", "--wait", "5"]).wait, 5);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "coverage", "--wait", "5"]), /--wait does not apply to --mode coverage/);
});

await check("the benchmark's report carries the CPU load before and during its run, and a loaded one is marked (I-3488)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bench-load-"));
  const json = path.join(dir, "report.json");
  const lines = [];
  const { log } = console;
  console.log = (line) => lines.push(line);
  try {
    for (const [loads, loaded] of [[[5, 12], false], [[5, 90], true]]) {
      const readings = [...loads];
      const machine = { startLoad: () => () => readings.shift(), pause: async () => {} };
      assert.equal(await bench.runLoaded(machine, json, () => (fs.writeFileSync(json, JSON.stringify({ mode: "edit" })), true)), true);
      assert.deepEqual(JSON.parse(fs.readFileSync(json, "utf8")), { mode: "edit", load: { before: loads[0], during: loads[1], threshold: LOADED_PERCENT, loaded } });
    }
  } finally {
    console.log = log;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(lines[0], "machine CPU load: 5% before the run, 12% during it");
  assert.match(lines[1], /90% during it, over the 30% limit: the timings are inconclusive/);
});

const { files, target } = buildPreviewFixture();
const lines = files.get("main.sd").split("\n");

await check("one flat scene of at least 2,000 lines, whose then clause holds the last 1,000+", () => {
  const scenes = lines.filter((l) => /^scene /.test(l));
  assert.deepEqual(scenes, ["scene MAIN"]);
  const sceneAt = lines.indexOf("scene MAIN");
  const sceneEnd = lines.lastIndexOf("end");
  assert.ok(sceneEnd - sceneAt >= 2000, `scene has ${sceneEnd - sceneAt} lines`);
  assert.equal(lines.filter((l) => l.trim() === "choose").length, 1);
  const thenAt = lines.indexOf("  then");
  const thenEnd = lines.lastIndexOf("  end");
  assert.ok(thenAt > 0 && thenEnd - thenAt >= 1000, `then clause has ${thenEnd - thenAt} lines`);
  assert.equal(lines.filter((l) => /^\S/.test(l) && !/^(scene|end)\b/.test(l)).length, 0, "nothing outside the scene");
});

await check("the target is the last portrait directive inside the then clause, with an attribute", () => {
  assert.equal(target.lineText, lines[target.line - 1]);
  assert.equal(target.lineText, "      [[hero_concerned:gloves]]");
  assert.equal(target.word, "concerned");
  assert.ok(target.line - 1 > lines.indexOf("  then") && target.line - 1 < lines.lastIndexOf("  end"));
  const later = lines.slice(target.line).filter((l) => l.includes("[["));
  assert.deepEqual(later, []);
});

await check("directives use attributes over SVG portraits with a layer condition vocabulary", () => {
  const directives = lines.filter((l) => /\[\[\w+:[\w.:]+\]\]/.test(l));
  assert.ok(directives.length >= 100, `${directives.length} attribute directives`);
  const svgs = [...files.keys()].filter((f) => f.endsWith(".svg"));
  assert.ok(svgs.length >= 12, `${svgs.length} portraits`);
  const svg = files.get("assets/hero_concerned.svg");
  for (const name of ["hair-top hat.off", "torso clothes.jacket default", "hand-left-inner cushion.off gloves.on", "face.concerned default", "pupils eyes.open look.camera default"]) {
    assert.ok(svg.includes(`data-name="${name}"`), `missing layer ${name}`);
  }
  for (const [, name] of files.get("main.sd").matchAll(/\[\[(\w+)/g)) assert.ok(files.has(`assets/${name}.svg`), `no assets/${name}.svg`);
});

await check("the fixture is deterministic and refuses a non-empty directory", () => {
  assert.deepEqual(buildPreviewFixture().files, files);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-fixture-test-"));
  try {
    const written = writePreviewFixture(path.join(dir, "project"));
    assert.deepEqual(written, target);
    assert.equal(fs.readFileSync(path.join(dir, "project", "main.sd"), "utf8"), files.get("main.sd"));
    assert.throws(() => writePreviewFixture(path.join(dir, "project")), /non-empty/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("the loop fixture runs its loop before a skipped branch that holds the fixture's target", () => {
  const loop = buildLoopFixture({ passes: 1234 });
  const loopLines = loop.files.get("main.sd").split("\n");
  const sceneAt = loopLines.indexOf("scene MAIN");
  assert.deepEqual(loopLines.slice(sceneAt + 1, sceneAt + 6), ["  for i = 1, 1234 do", "    if i % 3 == 0 then", "      tally += 1", "    end", "  end"]);
  assert.ok(loopLines.slice(0, sceneAt).includes("store flag = false"));
  assert.equal(loop.target.lineText.trim(), target.lineText.trim());
  assert.equal(loop.target.word, target.word);
  const branchAt = loopLines.lastIndexOf("    if flag then");
  assert.ok(branchAt > 0 && branchAt < loop.target.line - 1, "the target sits after the branch's test");
  assert.equal(loopLines.length - lines.length, 6 + 3 + 2);
  assert.equal(loop.target.passes, 1234);
});

await check("a fixture selection that would leave the line it selects is refused, and takes no word", () => {
  const select = (args) => bench.benchTarget(parseBenchArgs(["--fixture", "--mode", "select", ...args]), target);
  assert.deepEqual(select(["--from", "2"]), { line: target.line, word: undefined });
  assert.deepEqual(select(["--from", String(target.line), "--line", "5"]), { line: 5, word: undefined });
  assert.throws(() => select(["--from", String(target.line)]), new RegExp(`differs from the fixture's target line ${target.line}`));
  assert.deepEqual(bench.benchTarget(parseBenchArgs(["--fixture"]), target), { line: target.line, word: target.word });
});

await check("the benchmark's arguments and default replacements", () => {
  assert.deepEqual(parseBenchArgs(["--fixture"]), { mode: "both", samples: 12, warmup: 4, fixture: true });
  assert.deepEqual(parseBenchArgs(["--project", "p", "--line", "3515", "--word", "concerned", "--mode", "edit", "--options", "a,b"]), {
    mode: "edit",
    samples: 12,
    warmup: 4,
    project: "p",
    line: 3515,
    word: "concerned",
    options: ["a", "b"],
  });
  assert.throws(() => parseBenchArgs(["--project", "p"]), /--line and --word/);
  assert.throws(() => parseBenchArgs(["--project", "--fixture"]), /--project needs a value/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "fast"]), /preview, edit, both, coverage, cold, packed or select/);
  assert.deepEqual(parseBenchArgs(["--project", "p", "--line", "3535", "--mode", "select", "--from", "3524"]), { mode: "select", samples: 12, warmup: 4, project: "p", line: 3535, from: 3524 });
  assert.deepEqual(parseBenchArgs(["--fixture", "--mode", "select", "--from", "2"]), { mode: "select", samples: 12, warmup: 4, fixture: true, from: 2 });
  assert.throws(() => parseBenchArgs(["--project", "p", "--mode", "select", "--from", "3"]), /--project --mode select needs --line/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "select"]), /--mode select and --from go together/);
  assert.throws(() => parseBenchArgs(["--fixture", "--from", "3"]), /--mode select and --from go together/);
  assert.throws(() => parseBenchArgs(["--project", "p", "--line", "3", "--mode", "select", "--from", "3"]), /differs from --line/);
  assert.throws(() => parseBenchArgs(["--project", "p", "--line", "3", "--word", "w", "--mode", "select", "--from", "2"]), /edits nothing/);
  assert.deepEqual(parseBenchArgs(["--project", "p", "--line", "3515", "--word", "concerned", "--mode", "packed"]), { mode: "packed", samples: 12, warmup: 4, project: "p", line: 3515, word: "concerned" });
  assert.throws(() => parseBenchArgs(["--project", "p", "--mode", "packed"]), /--line and --word/);
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--mode", "packed"]), /--structural measures the edit mode alone/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--heap-probe", "h"]), /--heap-probe does not apply to --mode packed/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--no-flow-reuse", "--starting-values", "{}"]), /--no-flow-reuse, --starting-values does not apply to --mode packed/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--cpu-prof", "p"]), /--cpu-prof does not apply to --mode packed/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--starting-values", "null"]), /--starting-values does not apply to --mode packed/);
  assert.deepEqual(parseBenchArgs(["--fixture", "--mode", "packed", "--options", "a", "--samples", "3", "--warmup", "1", "--json", "j"]), { mode: "packed", samples: 3, warmup: 1, fixture: true, options: ["a"], json: "j" });
  assert.deepEqual(parseBenchArgs(["--project", "p", "--mode", "coverage"]), { mode: "coverage", samples: 12, warmup: 4, project: "p" });
  assert.deepEqual(parseBenchArgs(["--project", "p", "--mode", "cold", "--heap-probe", "h"]), { mode: "cold", samples: 12, warmup: 4, project: "p", heapProbe: "h" });
  assert.deepEqual(parseBenchArgs(["--fixture", "--mode", "edit", "--no-flow-reuse"]), { mode: "edit", samples: 12, warmup: 4, fixture: true, noFlowReuse: true });
  assert.deepEqual(parseBenchArgs(["--fixture", "--loop", "20000"]), { mode: "both", samples: 12, warmup: 4, fixture: true, loop: 20000 });
  assert.throws(() => parseBenchArgs(["--project", "p", "--line", "3", "--word", "w", "--loop", "5"]), /--loop needs --fixture/);
  assert.throws(() => parseBenchArgs(["--fixture", "--heap-probe"]), /--heap-probe needs a value/);
  assert.throws(() => parseBenchArgs(["--fixture", "--heap-probe", "h", "--cpu-prof", "p"]), /--heap-probe and --cpu-prof are exclusive/);
  assert.throws(() => parseBenchArgs(["--fixture", "--chunks"]), /unknown argument --chunks/);
  assert.deepEqual(parseBenchArgs(["--fixture", "--dialogue", "--pins", "1305", "--played", "1308,1305:2"]), { mode: "edit", samples: 12, warmup: 4, fixture: true, dialogue: true, pins: [{ line: 1305, offer: 1 }], played: [{ line: 1308, offer: 1 }, { line: 1305, offer: 2 }] });
  assert.throws(() => parseBenchArgs(["--fixture", "--played", "Fail"]), /--played is <line>/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--pins", "1305", "--played", "1308"]), /--pins, --played does not apply to --mode packed, which searches no route/);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "cold", "--played", "1308"]), /--played does not apply to --mode cold/);
  assert.deepEqual(parseBenchArgs(["--fixture", "--mode", "edit", "--high-priority"]), { mode: "edit", samples: 12, warmup: 4, fixture: true, highPriority: true });
  assert.equal(parseBenchArgs(["--project", "p", "--mode", "cold", "--high-priority"]).highPriority, true);
  assert.throws(() => parseBenchArgs(["--fixture", "--mode", "packed", "--high-priority"]), /--high-priority does not apply to --mode packed/);
  assert.throws(() => parseBenchArgs(["--project", "p", "--mode", "coverage", "--high-priority"]), /--high-priority does not apply to --mode coverage/);
  assert.deepEqual(tokenAround("      [[raffles_concerned:gloves]]", "concerned"), { token: "raffles_concerned", prefix: "raffles_" });
  assert.equal(tokenAround("[[bunny]]", "concerned"), null);
  assert.deepEqual(imageOptions(["a/raffles_shy.svg", "b/raffles_concerned.svg", "raffles_unsure.png", "raffles_notes.txt", "bunny_shy.svg"], "raffles_", "raffles_concerned"), ["raffles_shy", "raffles_unsure"]);
});

const applyChange = (text, { range, text: inserted }) => {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") offsets.push(i + 1);
  const at = (p) => offsets[p.line] + p.character;
  return text.slice(0, at(range.start)) + inserted + text.slice(at(range.end));
};

await check("the fixture holds a dialogue line beside its portrait, and only a spoken word of one can be edited (I-3492)", () => {
  const text = files.get("main.sd");
  assert.equal(lines[target.dialogue.line - 1], "      _Do you understand_?");
  const spot = dialogueSpot(text, target.dialogue.line, target.dialogue.word);
  assert.equal(spot.lineText.slice(spot.start, spot.start + spot.word.length), "you");
  assert.equal(dialogueSpot(text.replaceAll("\n", "\r\n"), target.dialogue.line, "you").start, spot.start);
  const loop = buildLoopFixture({ passes: 2 });
  assert.equal(dialogueSpot(loop.files.get("main.sd"), loop.target.dialogue.line, loop.target.dialogue.word).lineText.trim(), "_Do you understand_?");
  assert.throws(() => dialogueSpot(text, target.line, target.word), /"concerned" is not a spoken word/);
  assert.throws(() => dialogueSpot(text, target.dialogue.line, "under"), /"under" is not a spoken word/);
  assert.throws(() => dialogueSpot(text, target.dialogue.line - 1, "face"), /is not a line of dialogue/);
  assert.throws(() => dialogueSpot(text, target.line - 3, "turns"), /is not a line of dialogue/);
  assert.throws(() => dialogueSpot(text, target.line - 1, "HERO"), /is not a line of dialogue/);
  const changed = (doc, typed = "believe") => dialogueEditProblem(text, doc, spot, typed);
  const edited = text.replace("_Do you understand_?", "_Do believe understand_?");
  assert.equal(changed(edited), null);
  assert.equal(changed(text, "you"), null);
  assert.match(changed(text), new RegExp(`line ${spot.line} reads `));
  assert.match(changed(edited.replace("_Do believe understand_?", "_Do believe understand_!")), new RegExp(`line ${spot.line} reads `));
  assert.match(changed(edited.replace("HERO turns", "HERO turned")), /the edit changed line \d+, not only line/);
  assert.match(changed(edited + "\n"), /the edit left \d+ lines/);
  const uri = "file:///local/main.sd";
  const stream = (line, said) => [
    JSON.stringify({ method: "game/previewed", params: { location: { uri, range: { start: { line }, end: { line: line + 2 } } } } }),
    JSON.stringify({ method: "ui/batch", params: { beat: 1, messages: [...said].map((text) => ({ params: { text } })) } }),
  ];
  const shows = (said, expected, line = spot.line - 2) => dialoguePaintProblem(stream(line, said), uri, spot, expected);
  assert.equal(shows("Do bel understand?", { typed: "bel" }), null);
  assert.match(shows("Do you understand?", { typed: "bel" }), /the display does not show "Do bel understand"/);
  assert.match(shows("Do believe understand?", { typed: "bel" }), /the display does not show "Do bel understand"/);
  assert.match(shows("Do bel understand?", { typed: "bel" }, 11), /landed on file:\/\/\/local\/main\.sd line 12, not line/);
  const marked = { line: spot.line, start: 3, word: "you", lineText: "Do you _really_ know?" };
  const saysMarked = (said) => dialoguePaintProblem(stream(spot.line - 2, said), uri, marked, { typed: "bel" });
  assert.equal(saysMarked("Do bel really know?"), null);
  assert.match(saysMarked("Do believe really know?"), /the display does not show "Do bel"/);
  const accepted = { opening: "Do  understand?", suggestion: "Do 5 understand?" };
  assert.equal(shows("Do 5 understand?", accepted), null);
  assert.match(shows("Do  understand?", accepted), /as it did before the suggestion was accepted/);
  assert.match(shows("Do 4 understand?", accepted), /not the suggestion's "Do 5 understand\?"/);
  assert.match(shows("", accepted), /without the text around the accepted suggestion/);
  assert.match(dialoguePaintProblem([], uri, spot, { typed: "bel" }), /landed on no line/);
});

await check("the side-by-side table indents each step under the one that holds it, and its outer rows make the total", () => {
  const wall = { "worker compile, game and route": 60, "(of which compile)": 45, "(of which worker game.updateProgram)": 5, "(of which route)": 10, "worker game.load": 8, "worker connect": 3, "worker preview": 4, "(of which message clone)": 2, "total without the DOM": 70 };
  const medians = (values) => Object.fromEntries(Object.entries(values).map(([name, median]) => [name, { median }]));
  const table = bench.besideTable([{ label: "dialogue typed", report: { wall: medians(wall), phases: medians({ incrementalParse: 20 }), paths: { beat: 1 } } }]);
  const rows = table.split("\n").slice(2, -1).map((line) => [/^ */.exec(line)[0].length - 2, line.trim().split(/ {2,}/)]);
  const at = rows.findIndex(([, [name]]) => name === "total without the DOM");
  const outer = rows.slice(0, at).filter(([depth]) => depth === 0);
  assert.deepEqual(outer.map(([, [name]]) => name), ["compile, game and route", "load", "message clone"]);
  assert.equal(outer.reduce((sum, [, [, value]]) => sum + Number(value), 0), Number(rows[at][1][1]));
  assert.deepEqual(rows.filter(([depth]) => depth === 4).map(([, [name]]) => name), ["incrementalParse", "ink/parse", "populateMorphChannel"]);
});

await check("the dialogue options parse, and name the runs they report side by side", () => {
  assert.deepEqual(parseBenchArgs(["--fixture", "--dialogue"]), { mode: "edit", samples: 12, warmup: 4, fixture: true, dialogue: true });
  assert.throws(() => parseBenchArgs(["--project", "p", "--line", "3", "--dialogue"]), /--line and --word/);
  assert.throws(() => parseBenchArgs(["--fixture", "--dialogue", "--structural"]), /exclusive/);
  assert.throws(() => parseBenchArgs(["--fixture", "--dialogue", "--mode", "preview"]), /--dialogue measures the edit mode alone/);
  assert.throws(() => parseBenchArgs(["--fixture", "--dialogue", "--accept", "{tr}"]), /--accept <opening> and --options/);
  assert.throws(() => parseBenchArgs(["--fixture", "--dialogue", "--options", "a"]), /--accept <opening> and --options/);
  assert.throws(() => parseBenchArgs(["--fixture", "--dialogue", "--accept", "{a}", "--options", "{a}"]), /differs from --accept/);
  assert.throws(() => parseBenchArgs(["--fixture", "--accept", "{tr}", "--options", "{trust}"]), /--accept needs --dialogue/);
  assert.throws(() => parseBenchArgs(["--fixture", "--beside", "portrait"]), /--beside needs --dialogue/);
  assert.throws(() => parseBenchArgs(["--project", "p", "--line", "3", "--word", "w", "--dialogue", "--beside", "portrait"]), /--beside portrait needs --fixture/);
  const runs = (args) => {
    const options = parseBenchArgs(["--fixture", ...args]);
    return bench.benchRuns({ ...options, beside: options.beside && { line: target.line, word: target.word } }, { ...bench.benchTarget(options, target), source: files.get("main.sd"), fileNames: [...files.keys()] });
  };
  assert.deepEqual(runs(["--dialogue"]).map((r) => [r.name, r.config.line, r.config.dialogue.words]), [["dialogue", target.dialogue.line, ["imagine", "believe", "suppose", "realize"]]]);
  assert.deepEqual(runs(["--dialogue", "--text", "know"])[0].config.dialogue.words, ["know", "you"]);
  assert.deepEqual(runs(["--dialogue", "--accept", "{tr}", "--options", "{trust}"]).map((r) => r.name), ["dialogue-accepted"]);
  const beside = runs(["--dialogue", "--accept", "{tr}", "--options", "{trust}", "--beside", "portrait"]);
  assert.deepEqual(beside.map((r) => [r.name, r.config.line, r.config.mode]), [
    ["dialogue", target.dialogue.line, "edit"],
    ["dialogue-accepted", target.dialogue.line, "edit"],
    ["edit", target.line, "edit"],
    ["preview", target.line, "preview"],
  ]);
  assert.ok(beside[2].config.options.includes("hero_angry"));
});

await check("the structural-edit option parses, rejects missing text, and changes the fixture's line count and back (#1672)", () => {
  assert.equal(typeof bench.structuralEdits, "function", "preview-bench.mjs exports no structuralEdits");
  assert.deepEqual(parseBenchArgs(["--fixture", "--structural"]), { mode: "edit", samples: 12, warmup: 4, fixture: true, structural: true });
  assert.deepEqual(parseBenchArgs(["--project", "p", "--line", "3514", "--structural"]), { mode: "edit", samples: 12, warmup: 4, project: "p", line: 3514, structural: true });
  assert.deepEqual(parseBenchArgs(["--fixture", "--structural", "--text", "Wait."]), { mode: "edit", samples: 12, warmup: 4, fixture: true, structural: true, text: "Wait." });
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--text"]), /--text needs a value/);
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--text", "   "]), /--text is one line of text/);
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--text", "one\ntwo"]), /--text is one line of text/);
  assert.throws(() => parseBenchArgs(["--fixture", "--text", "Wait."]), /--text needs --structural/);
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--mode", "preview"]), /--structural measures the edit mode alone/);
  assert.throws(() => parseBenchArgs(["--project", "p", "--structural"]), /--project --structural needs --line/);
  assert.equal(parseBenchArgs(["--fixture", "--structural", "--indent", "4"]).indent, 4);
  assert.equal(parseBenchArgs(["--fixture", "--structural", "--indent", "0"]).indent, 0);
  assert.throws(() => parseBenchArgs(["--fixture", "--structural", "--indent", "-1"]), /--indent must be an integer of at least 0/);
  assert.throws(() => parseBenchArgs(["--fixture", "--indent", "4"]), /--indent needs --structural/);

  const text = files.get("main.sd");
  const edits = bench.structuralEdits(text, target.line, bench.STRUCTURAL_TEXT);
  assert.equal(edits.lineText, target.lineText);
  assert.equal(edits.inserted, `      ${bench.STRUCTURAL_TEXT}`);
  const inserted = applyChange(text, edits.insert);
  const insertedLines = inserted.split("\n");
  assert.equal(insertedLines.length, lines.length + 1);
  assert.equal(insertedLines[target.line - 1], target.lineText);
  assert.equal(insertedLines[target.line], edits.inserted);
  assert.deepEqual(insertedLines.slice(target.line + 1), lines.slice(target.line));
  assert.equal(applyChange(inserted, edits.remove), text);
  const optionBody = lines.indexOf("      Everything clatters to the floor.") + 1;
  const choice = bench.structuralEdits(text, optionBody, "+ [Try again]", 4);
  assert.equal(choice.inserted, "    + [Try again]");
  const withChoice = applyChange(text, choice.insert).split("\n");
  assert.deepEqual(withChoice.slice(optionBody - 2, optionBody + 2), ["    + [Fail...]", "      Everything clatters to the floor.", "    + [Try again]", "  then"]);
  assert.equal(applyChange(applyChange(text, choice.insert), choice.remove), text);
  const crlf = "scene A\r\n  HERO:\r\n    Hi.\r\nend\r\n";
  const crlfEdits = bench.structuralEdits(crlf, 3, "Wait.");
  assert.equal(applyChange(crlf, crlfEdits.insert), "scene A\r\n  HERO:\r\n    Hi.\r\n    Wait.\r\nend\r\n");
  assert.equal(applyChange(applyChange(crlf, crlfEdits.insert), crlfEdits.remove), crlf);
  assert.throws(() => bench.structuralEdits(crlf, 9, "Wait."), /there is no line 9/);
});

await check("unattributed time counts a nested phase once and ignores what lies outside the window", () => {
  const gaps = uncovered([0, 100], [[60, 70], [20, 30], [10, 40], [35, 50], [90, 120], [-5, 2]]);
  assert.deepEqual(gaps, [[2, 10], [50, 60], [70, 90]]);
  assert.equal(totalLength(gaps), 38);
  assert.deepEqual(uncovered([0, 10], []), [[0, 10]]);
  assert.deepEqual(uncovered([0, 10], [[0, 10]]), []);
  assert.equal(within(gaps, 2), true);
  assert.equal(within(gaps, 10), false);
  assert.equal(within(gaps, 55), true);
  assert.equal(within(gaps, 89.9), true);
  assert.equal(within(gaps, 95), false);
});

await check("profile shares with --gaps count only the samples taken in a gap", () => {
  const profile = {
    startTime: 0,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)" }, children: [2, 3] },
      { id: 2, callFrame: { functionName: "inPhase" } },
      { id: 3, callFrame: { functionName: "between" } },
    ],
    samples: [2, 3, 3, 2, 2],
    timeDeltas: [5, 10, 10, 10, 10],
  };
  const result = profileShares(profile, { under: ["(root)"], keep: (t) => within([[10, 30]], t), nameOf: (frame) => frame.functionName });
  assert.equal(result.underMs, 0.02);
  assert.deepEqual(
    result.functions.map((f) => [f.name, f.share]),
    [["between", 1]],
  );
  const none = profileShares(profile, { under: ["(root)"], inclusive: ["between"], keep: () => false, nameOf: (frame) => frame.functionName });
  assert.equal(none.underMs, 0);
  assert.equal(none.shareOfProfile, 0);
  assert.equal(none.collectorShareOfProfile, 0);
  assert.deepEqual(none.inclusive, [{ function: "between", share: 0 }]);
  assert.deepEqual(none.functions, []);
  assert.equal(parseShareArgs(["a.cpuprofile", "--under", "(root)", "--gaps"]).gaps, true);
  const groupOf = (name) => GAPS.find(([, re]) => re.test(name))?.[0];
  assert.equal(groupOf("ProgramRoot.ts:addressAt"), groupOf("programLocator.ts:addressAt"));
  assert.equal(groupOf("ProgramRoot.ts:addressAt"), groupOf("RoutePlanner.ts:setStartFrom"));
  assert.notEqual(groupOf("RoutePlanner.ts:setStartFrom"), undefined);
  assert.equal(groupOf("scopeDefineInstances.ts:scopeDefineInstances"), groupOf("SparkdownCompiler.ts:applyBuiltinOverrides"));
  assert.notEqual(groupOf("SparkdownCompiler.ts:populateSceneAssets"), groupOf("SparkdownCompiler.ts:compileStory"));
  assert.equal(groupOf("(vm):(garbage collector)"), "garbage collector");
  assert.equal(parseShareArgs(["a.cpuprofile", "--under", "f", "--by-path", "--windows"]).byPath, true);
  assert.equal(parseShareArgs(["a.cpuprofile", "--under", "f", "--windows"]).windows, true);
  assert.equal(repositoryPath("../../../../Documents/GitHub/impower.worktrees/docs/x/packages/sparkdown/src/program/ChunkStore.ts"), "packages/sparkdown/src/program/ChunkStore.ts");
  assert.equal(repositoryPath("../../node_modules/@lezer/common/dist/index.js"), "node_modules/@lezer/common/dist/index.js");
  const bypassOf = (name) => BYPASS.find(([, re]) => re.test(name))?.[0];
  const parsed = "packages/sparkdown/src/inkjs/compiler/Parser/ParsedHierarchy/";
  const hierarchy = path.join(HERE, "..", "..", "packages/sparkdown/src/inkjs/compiler/Parser/ParsedHierarchy");
  for (const file of ["MemoizedStatement.ts", "Divert/MemoizedDivert.ts", "Gather/MemoizedGather.ts", "Variable/MemoizedAssignment.ts"]) {
    if (fs.existsSync(hierarchy)) assert.ok(fs.existsSync(path.join(hierarchy, file)), file);
    assert.match(bypassOf(`${parsed}${file}:Prepare`), /statement memo/, file);
  }
  assert.match(bypassOf(`${parsed}Weave.ts:prepareRoot`), /the weave/);
  assert.match(bypassOf(`${parsed}Divert/Divert.ts:ResolveWith`), /every other class/);
  assert.match(bypassOf("packages/sparkdown/src/compiler/lower/lowerers/lowerChoice.ts:lowerChoice"), /lowering/);
  assert.match(bypassOf("packages/sparkdown/src/program/ProgramResolver.ts:resolve"), /program resolver/);
  assert.match(bypassOf("packages/sparkdown/src/program/BinaryProgramWriter.ts:emitObject"), /writing chunks/);
  assert.equal(bypassOf("ChunkStore.ts:build"), undefined);
});

await check("profile-shares --gaps says no sample landed only when none did, before any summary", () => {
  const profile = {
    startTime: 0,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)" }, children: [2] },
      { id: 2, callFrame: { functionName: "between" } },
    ],
    samples: [2, 2],
    timeDeltas: [5, 10],
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-profile-shares-test-"));
  try {
    const write = (name, gaps) => {
      fs.writeFileSync(path.join(dir, `${name}.cpuprofile`), JSON.stringify(profile));
      fs.writeFileSync(path.join(dir, `${name}.gaps.json`), JSON.stringify({ samples: [gaps] }));
      return path.join(dir, `${name}.cpuprofile`);
    };
    const shares = (...args) => {
      const run = spawnSync(process.execPath, [path.join(HERE, "profile-shares.mjs"), ...args, "--gaps"], { encoding: "utf8", windowsHide: true });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      return run.stdout;
    };
    const landed = shares(write("landed", [[0, 20]]), "--under", "missing");
    assert.doesNotMatch(landed, /no profiler sample landed/);
    assert.match(landed, /time under missing: 0\.0% of the profile/);
    assert.doesNotMatch(shares(write("last", [[10, 20]]), "--under", "(root)"), /no profiler sample landed/);
    const empty = shares(write("a", [[100, 200]]), write("b", [[100, 200]]), "--under", "(root)");
    assert.match(empty, /no profiler sample landed in them/);
    assert.doesNotMatch(empty, /profiles, shares|first profile|garbage collector/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("profile-shares --windows counts only the measured samples, per sample", () => {
  const profile = {
    startTime: 0,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)" }, children: [2, 3, 4] },
      { id: 2, callFrame: { functionName: "inPhase" } },
      { id: 3, callFrame: { functionName: "between" } },
      { id: 4, callFrame: { functionName: "warmup" } },
    ],
    samples: [4, 2, 3, 4, 2, 4],
    timeDeltas: [5000, 10000, 10000, 10000, 10000, 10000],
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-profile-windows-test-"));
  try {
    fs.writeFileSync(path.join(dir, "edit.cpuprofile"), JSON.stringify(profile));
    fs.writeFileSync(path.join(dir, "edit.windows.json"), JSON.stringify({ samples: [[[10000, 30000]], [[40000, 50000]]] }));
    const json = path.join(dir, "shares.json");
    const run = spawnSync(process.execPath, [path.join(HERE, "profile-shares.mjs"), path.join(dir, "edit.cpuprofile"), "--under", "(root)", "--windows", "--json", json], { encoding: "utf8", windowsHide: true });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /only the measured samples: 15\.0 ms of profiled time under \(root\) per benchmark sample/);
    const result = JSON.parse(fs.readFileSync(json, "utf8"));
    assert.equal(result.keptSamples, 3);
    assert.equal(result.underMs, 30);
    assert.equal(result.underMsPerSample, 15);
    assert.deepEqual(
      result.functions.map((f) => [f.name, +f.share.toFixed(4)]),
      [["(vm):inPhase", 0.6667], ["(vm):between", 0.3333]],
    );
    const all = spawnSync(process.execPath, [path.join(HERE, "profile-shares.mjs"), path.join(dir, "edit.cpuprofile"), "--under", "(root)", "--json", json], { encoding: "utf8", windowsHide: true });
    assert.equal(all.status, 0, all.stdout + all.stderr);
    assert.equal(JSON.parse(fs.readFileSync(json, "utf8")).underMs, 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("heap-retained counts a WeakMap value whose key only a parsed object holds", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-heap-retained-test-"));
  try {
    const script = [
      `import v8 from "node:v8";`,
      `import { readSnapshot, retainedBy } from ${JSON.stringify(pathToFileURL(path.join(HERE, "heap-retained.mjs")).href)};`,
      `class ProbeParsed { constructor(k) { this.key = k; } }`,
      `class Payload { constructor() { this.values = new Array(300000).fill(1.5); } }`,
      `const build = (keyElsewhere) => { const map = new WeakMap(); const k = {}; map.set(k, new Payload()); globalThis.holder = { map, parsed: new ProbeParsed(k), key: keyElsewhere ? k : null }; };`,
      `const out = [];`,
      `for (const keyElsewhere of [false, true]) {`,
      `  build(keyElsewhere); globalThis.gc(); globalThis.gc();`,
      `  out.push(retainedBy(readSnapshot(v8.writeHeapSnapshot(${JSON.stringify(path.join(dir, "h.heapsnapshot"))})), (n) => n === "ProbeParsed").retainedBytes);`,
      `}`,
      `console.log(JSON.stringify(out));`,
    ].join("\n");
    fs.writeFileSync(path.join(dir, "probe.mjs"), script);
    const run = spawnSync(process.execPath, ["--expose-gc", path.join(dir, "probe.mjs")], { encoding: "utf8", windowsHide: true, timeout: 120_000 });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const [onlyThrough, keptElsewhere] = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.ok(onlyThrough > 2_400_000, `held only through the parsed object: ${onlyThrough} bytes`);
    assert.ok(keptElsewhere < 10_000, `with the key held elsewhere: ${keptElsewhere} bytes`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("heap-retained isBaseConstructor excludes same-named classes outside the base hierarchy and does not fall back when no base matches", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-heap-retained-base-test-"));
  try {
    const script = [
      `import v8 from "node:v8";`,
      `import { readSnapshot, retainedBy } from ${JSON.stringify(pathToFileURL(path.join(HERE, "heap-retained.mjs")).href)};`,
      `class BaseParsed {}`,
      `const makeParsedText = () => { class SharedName extends BaseParsed { constructor(v) { super(); this.v = v; } } return SharedName; };`,
      `const makeUnrelatedText = () => { class SharedName { constructor(v) { this.v = v; } } return SharedName; };`,
      `const ParsedText = makeParsedText();`,
      `const UnrelatedText = makeUnrelatedText();`,
      `globalThis.holder = [new ParsedText(1), new ParsedText(2), new UnrelatedText(3), new UnrelatedText(4), new UnrelatedText(5)];`,
      `globalThis.gc(); globalThis.gc();`,
      `const snap = readSnapshot(v8.writeHeapSnapshot(${JSON.stringify(path.join(dir, "h.heapsnapshot"))}));`,
      `const countOf = (r) => Object.values(r.byClass).reduce((a, c) => a + c.count, 0);`,
      `const unfiltered = countOf(retainedBy(snap, (n) => n === "SharedName"));`,
      `const filtered = countOf(retainedBy(snap, (n) => n === "SharedName", { isBaseConstructor: (n) => n === "BaseParsed" }));`,
      `const missingBase = countOf(retainedBy(snap, (n) => n === "SharedName", { isBaseConstructor: (n) => n === "NoSuchBaseClass" }));`,
      `console.log(JSON.stringify({ unfiltered, filtered, missingBase }));`,
    ].join("\n");
    fs.writeFileSync(path.join(dir, "probe.mjs"), script);
    const run = spawnSync(process.execPath, ["--expose-gc", path.join(dir, "probe.mjs")], { encoding: "utf8", windowsHide: true, timeout: 120_000 });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const result = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.equal(result.unfiltered, 5, JSON.stringify(result));
    assert.equal(result.filtered, 2, JSON.stringify(result));
    assert.equal(result.missingBase, 0, JSON.stringify(result));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const root = path.resolve(HERE, "..", "..");
if (!fs.existsSync(path.join(root, "packages", "sparkdown", "package.json"))) {
  console.log("SKIP: the workspace alias check needs the package manifests under packages/ (a sparse checkout has none)");
} else
await check("the bench bundle aliases every @impower workspace package to this checkout's own directory", () => {
  const aliases = workspaceAliases();
  const names = Object.keys(aliases);
  for (const name of ["@impower/sparkdown", "@impower/spark-engine", "@impower/spark-web-player", "@impower/jsonrpc", "@impower/definitions"]) assert.ok(names.includes(name), `${name} among ${names.join(", ")}`);
  for (const [name, dir] of Object.entries(aliases)) {
    assert.ok(name.startsWith("@impower/"), name);
    assert.ok(path.isAbsolute(dir) && !path.relative(root, dir).startsWith(".."), `${name} at ${dir}`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).name, name);
  }
});

const esbuildInstalled = (() => {
  try {
    createRequire(path.join(HERE, "..", "..", "package.json")).resolve("esbuild");
    return true;
  } catch {
    return false;
  }
})();
if (!esbuildInstalled) {
  console.log("SKIP: the benchmark's end-to-end run needs the workspace install (esbuild is not resolvable)");
} else {
  await check("the bench bundle resolves a package-name import to this checkout's module, not to a node_modules above the entry", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-bench-alias-test-"));
    try {
      const module = "src/inkjs/compiler/Parser/ParsedHierarchy/Object";
      const decoy = path.join(scratch, "node_modules", "@impower", "sparkdown");
      fs.mkdirSync(path.join(decoy, path.dirname(module)), { recursive: true });
      fs.writeFileSync(path.join(decoy, "package.json"), JSON.stringify({ name: "@impower/sparkdown", type: "module" }));
      fs.writeFileSync(path.join(decoy, `${module}.ts`), `export class ParsedObject { static decoy = true; }\n`);
      const own = path.join(HERE, "..", "..", "packages", "sparkdown", module);
      const entry = path.join(scratch, "entry.ts");
      fs.writeFileSync(entry, [`import { ParsedObject as byName } from "@impower/sparkdown/${module}";`, `import { ParsedObject as byPath } from ${JSON.stringify(own.split(path.sep).join("/"))};`, `console.log(JSON.stringify({ same: byName === byPath, decoy: "decoy" in byName }));`].join("\n"));
      const bundle = path.join(scratch, "out");
      fs.mkdirSync(bundle);
      const script = path.join(scratch, "bundle.mjs");
      fs.writeFileSync(script, [`import { bundleBench } from ${JSON.stringify(pathToFileURL(path.join(HERE, "benchLauncher.mjs")).href)};`, `console.log(await bundleBench(${JSON.stringify(entry)}, ${JSON.stringify(bundle)}, null));`].join("\n"));
      const built = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 120_000, windowsHide: true });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const run = spawnSync(process.execPath, [built.stdout.trim()], { encoding: "utf8", timeout: 120_000, windowsHide: true });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.deepEqual(JSON.parse(run.stdout.trim().split("\n").at(-1)), { same: true, decoy: false });
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the benchmark runs both modes on the fixture and reports route, phases, unattributed time and the display, and one replacement alternates with the word it replaced only where the edit stays", () => {
    const profiles = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-bench-test-"));
    try {
      const json = path.join(profiles, "report");
      const run = runBench("--fixture", "--options", "hero_angry", "--samples", "1", "--warmup", "0", "--high-priority", "--cpu-prof", profiles, "--json", json);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const reportOf = (mode) => JSON.parse(fs.readFileSync(`${json}.${mode}.json`, "utf8"));
      assert.deepEqual(reportOf("preview").options, ["hero_angry"]);
      assert.deepEqual(reportOf("edit").options, ["hero_angry", "hero_concerned"]);
      const phasesOf = (mode) => Object.keys(reportOf(mode).phases);
      const header = (mode) => `mode ${mode}: line ${target.line} "${target.lineText}", replacing hero_concerned`;
      const sectionOf = (mode) => {
        const at = run.stdout.indexOf(header(mode));
        assert.ok(at >= 0, `no ${mode} report`);
        const next = run.stdout.indexOf("\nmode ", at + 1);
        return run.stdout.slice(at, next > at ? next : run.stdout.length);
      };
      for (const mode of ["preview", "edit"]) {
        const section = sectionOf(mode);
        assert.match(section, /1 samples after 0 warm-up; route \d{3,} steps; heap \d+ MB; process priority (PRIORITY_HIGH|\S+ \(PRIORITY_HIGH refused: \w+\))\n/);
        assert.match(section, /game\/simulateRoute/);
        assert.match(section, /process CPU time \(ms\)\s+min\s+mean\s+max/);
        assert.match(section, /profiler phases \(ms per sample\)\s+min\s+median\s+max\s+cpu mean/);
        const report = reportOf(mode);
        for (const step of ["worker compile, game and route", "(of which compile)", "(of which worker game.updateProgram)", "(of which route)", "worker game.load", "worker connect", "worker preview", "(of which message clone)", "total without the DOM"]) {
          assert.ok(report.cpu[step] && report.cpu[step].mean >= 0, `${mode}: no CPU row ${step}`);
          assert.ok(report.wall[step], `${mode}: no wall row ${step}`);
        }
        const [sample] = report.perSample;
        assert.ok(sample.wall["(of which route)"] > 0 && sample.wall["(of which compile)"] > 0, `${mode}: ${JSON.stringify(sample.wall)}`);
        const parts = sample.wall["(of which compile)"] + sample.wall["(of which worker game.updateProgram)"] + sample.wall["(of which route)"];
        assert.ok(Math.abs(parts - sample.wall["worker compile, game and route"]) < 1e-6, `${mode}: compile, game and route add to ${parts}`);
        assert.ok(sample.wall["(of which route)"] >= report.phases["game/simulateRoute"].max, `${mode}: the route row holds the simulation`);
        assert.ok(report.cpuPhases["ink/parse"] && report.cpuPhases["game/simulateRoute"], `${mode}: no CPU per phase among ${Object.keys(report.cpuPhases).join(", ")}`);
        assert.ok(sample.cpu["worker compile, game and route"] >= 0);
        const phases = phasesOf(mode);
        for (const phase of ["program/resolve", "program/chunks", "program/changes", "game/setStartFrom", "game/routeResumption", "scopeDefineInstances"]) assert.ok(phases.includes(phase), `${mode}: no ${phase} phase among ${phases.join(", ")}`);
        assert.ok(phases.includes("game/planRoute"), `${mode}: no onward search among ${phases.join(", ")}`);
        const unattributed = section.match(/\(of which unattributed\)\s+(\S+)\s+(\S+)\s+(\S+)/);
        assert.ok(unattributed, `no unattributed row in ${mode}`);
        const worker = Number(section.match(/worker compile, game and route\s+(\S+)/)[1]);
        for (const value of unattributed.slice(1).map(Number)) assert.ok(value >= 0 && value <= worker, `${mode}: unattributed ${value} of ${worker} ms`);
        const shares = spawnSync(process.execPath, [path.join(HERE, "profile-shares.mjs"), path.join(profiles, `${mode}.cpuprofile`), "--under", "(root)", "--gaps"], { encoding: "utf8", windowsHide: true });
        assert.equal(shares.status, 0, shares.stdout + shares.stderr);
        assert.match(shares.stdout, /only the unattributed stretches: \d+\.\d ms/);
        assert.match(section, /worker connect/);
        assert.match(section, /worker preview/);
        assert.match(section, /\(of which message clone\)/);
        assert.match(section, /display messages \(cloned\)/);
        assert.match(section, /program, checkpoint or path locations in what was cloned: none/);
        assert.match(section, /engine calls before each display: none; fields reset by hand: none/);
      }
      assert.match(sectionOf("preview"),/messages it sent outside a display, over the run: \{\}/);
    } finally {
      fs.rmSync(profiles, { recursive: true, force: true });
    }
  });

  await check("the benchmark builds the statement chunks and re-emits one chunk per edit", () => {
    const run = runBench("--fixture", "--mode", "preview", "--samples", "1", "--warmup", "1");
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /1 samples after 1 warm-up; route \d{3,} steps; heap \d+ MB/);
    assert.match(run.stdout, /heap after full collections: \d+(\.\d)? MB after the first sample/);
    assert.match(run.stdout, /program\/chunks/);
    assert.doesNotMatch(run.stdout, /populateLocations/);
    assert.match(run.stdout, /display messages \(cloned\)/);
    assert.match(run.stdout, /program, checkpoint or path locations in what was cloned: none/);
    assert.match(run.stdout, /"emitted":1,/);
    assert.match(run.stdout, /"fallback":null/);
  });

  await check("the benchmark's structural edit alternates an insert and its removal on the fixture and reports the edit mode's phases", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-structural-"));
    try {
      const json = path.join(scratch, "report");
      const run = runBench("--fixture", "--structural", "--samples", "3", "--warmup", "0", "--json", json);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.ok(run.stdout.includes(`mode edit, structural: line ${target.line} ${JSON.stringify(target.lineText)}`), run.stdout);
      assert.match(run.stdout, /restoredMatches: true/);
      assert.match(run.stdout, /display paths over the samples: /);
      const report = JSON.parse(fs.readFileSync(`${json}.edit.json`, "utf8"));
      assert.equal(report.structural.inserted, `      ${bench.STRUCTURAL_TEXT}`);
      assert.deepEqual(
        report.perSample.map((s) => [s.direction, s.lines, s.previewLine]),
        [
          ["insert", lines.length + 1, target.line + 1],
          ["remove", lines.length, target.line],
          ["insert", lines.length + 1, target.line + 1],
        ],
      );
      assert.equal(report.perSample[1].restored, true);
      assert.equal(report.restoredMatches, true);
      for (const s of report.perSample) assert.match(s.path, /^(beat|full: \w+)$/);
      for (const phase of ["program/resolve", "program/chunks", "program/changes", "game/setStartFrom", "game/routeResumption"]) assert.ok(report.phases[phase], `no ${phase} among ${Object.keys(report.phases).join(", ")}`);
      assert.ok(report.wall["worker compile, game and route"] && report.wall["total without the DOM"]);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the benchmark's dialogue edit types into the fixture's line and accepts a suggestion there, beside the portrait swap, and gives the document back", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-dialogue-"));
    try {
      const json = path.join(scratch, "report");
      const run = runBench("--fixture", "--dialogue", "--accept", "{tr}", "--options", "{trust}", "--beside", "portrait", "--samples", "3", "--warmup", "0", "--json", json);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const report = (name) => JSON.parse(fs.readFileSync(`${json}.${name}.json`, "utf8"));
      const typed = report("dialogue");
      assert.equal(typed.line, target.dialogue.line);
      assert.deepEqual(typed.perSample.map((s) => [s.key, s.lineText]), [
        ["i", "      _Do i understand_?"],
        ["m", "      _Do im understand_?"],
        ["a", "      _Do ima understand_?"],
      ]);
      assert.equal(typed.restoredMatches, true);
      assert.equal(typed.acceptsPreview, undefined);
      const accepted = report("dialogue-accepted");
      assert.deepEqual(accepted.perSample.map((s) => s.lineText), Array(3).fill("      _Do {trust} understand_?"));
      assert.equal(accepted.acceptsPreview, true);
      assert.equal(accepted.restoredMatches, true);
      assert.equal(report("edit").line, target.line);
      assert.equal(report("preview").line, target.line);
      const table = run.stdout.slice(run.stdout.indexOf("worker time side by side"));
      assert.match(table, /dialogue typed +dialogue suggestion accepted +portrait swap accepted +portrait suggestion highlighted/);
      for (const row of ["compile", "incrementalParse", "ink/parse", "populateMorphChannel", "route", "message clone", "total without the DOM", "connect, with its clone", "display, with its clone"]) assert.match(table, new RegExp(`^ +${row}( +\\d+\\.\\d){4}$`, "m"));
      for (const phase of ["incrementalParse", "ink/parse"]) assert.ok(typed.phases[phase], `no ${phase} among ${Object.keys(typed.phases).join(", ")}`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the benchmark's edit mode accepts each replacement over its speculative preview, as the editor's highlight and accept do, and the worker no longer refuses the committed display for following a speculative one (#3451, #3443)", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-accept-"));
    try {
      const json = path.join(scratch, "report");
      const run = runBench("--fixture", "--mode", "edit", "--options", "hero_angry", "--samples", "3", "--warmup", "1", "--json", json);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const report = JSON.parse(fs.readFileSync(`${json}.edit.json`, "utf8"));
      assert.equal(report.acceptsPreview, true);
      assert.equal(Object.values(report.paths).reduce((sum, count) => sum + count, 0), 3);
      assert.equal(report.paths["full: swap"], undefined);
      assert.doesNotMatch(run.stdout, /full: swap/);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the coverage report counts the fixture's statements, all of which the writer emits", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-coverage-"));
    try {
      const json = path.join(scratch, "report");
      const run = spawnSync(process.execPath, [path.join(HERE, "preview-bench.mjs"), "--fixture", "--mode", "coverage", "--json", json], { encoding: "utf8", timeout: 600_000, windowsHide: true });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const report = JSON.parse(fs.readFileSync(`${json}.coverage.json`, "utf8"));
      assert.ok(report.statements > 1000 && report.emitted === report.statements, `${report.emitted} of ${report.statements}`);
      assert.equal(report.fallback ?? null, null);
      assert.deepEqual(report.unsupported, {});
      assert.equal(report.unsupportedStatements, 0);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the packed report round-trips the fixture's program and every update for the one-line edit, a line added above the script and an edited define, and one replacement alternates with the word it replaced", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-packed-"));
    try {
      const json = path.join(scratch, "report");
      const run = runBench("--fixture", "--mode", "packed", "--options", "hero_angry", "--samples", "3", "--warmup", "1", "--json", json);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /mode packed: line \d+ .*, replacing hero_concerned/);
      assert.match(run.stdout, /of the 13 made, warm-ups included, 0 differ from a fresh pack, 0 rebuild a part otherwise than the compiler built it and 0 hold nothing/);
      assert.match(run.stdout, /the one-line edit: holding the sections .*; applied to the previous program, 3 of 3 equal a fresh pack/);
      assert.match(run.stdout, /a line added above the script and taken out again: holding the sections sequences; applied to the previous program, 3 of 3 equal a fresh pack/);
      assert.match(run.stdout, /a define added above the script, its value edited: holding the sections .*structDefinitions; applied to the previous program, 3 of 3 equal a fresh pack/);
      const report = JSON.parse(fs.readFileSync(`${json}.packed.json`, "utf8"));
      assert.equal(report.program.sections, 17);
      assert.ok(report.program.bytes > 10000 && report.program.repacksTheSame && report.program.rebuiltAsCompiled && report.program.playsTheSame, JSON.stringify(report.program));
      assert.ok(report.program.beats > 100, `${report.program.beats} beats`);
      assert.deepEqual(report.followed, { updates: 13, unequalToAFreshPack: 0, rebuiltOtherwise: 0, holdingNothing: 0 });
      assert.deepEqual(report.options, ["hero_angry", "hero_concerned"]);
      const { edit, shift, define } = report.updates;
      assert.deepEqual(edit.perSample.map((sample) => sample.text), ["hero_concerned", "hero_angry", "hero_concerned"]);
      assert.ok(edit.perSample.every((sample) => sample.sections.includes("chunks")), JSON.stringify(edit.perSample.map((sample) => sample.sections)));
      for (const update of [edit, shift, define]) {
        assert.equal(update.matchingAFreshPack, 3);
        assert.equal(update.perSample.length, 3);
        assert.ok(update.produceMs.median > 0 && update.applyMs.median > 0);
      }
      for (const update of [edit, shift]) {
        assert.ok(update.bytes.max < report.program.bytes / 10, `${update.bytes.max} bytes of ${report.program.bytes}`);
      }
      assert.ok(edit.sections.includes("chunks") && edit.sections.includes("sequences"), edit.sections.join(", "));
      assert.deepEqual(shift.sections, ["sequences"]);
      assert.ok(define.sections.includes("structDefinitions"), define.sections.join(", "));
      assert.ok(define.bytes.max < report.program.bytes / 2, `${define.bytes.max} bytes of ${report.program.bytes}`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("a cold compile counts its parsed objects, the heap only they hold, and profiles by path", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-preview-cold-"));
    try {
      const json = path.join(scratch, "report");
      const probe = path.join(scratch, "heap");
      const profiles = path.join(scratch, "profiles");
      const run = runBench("--fixture", "--mode", "cold", "--samples", "1", "--warmup", "0", "--json", json, "--heap-probe", probe);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const profiled = runBench("--fixture", "--mode", "cold", "--samples", "1", "--warmup", "0", "--cpu-prof", profiles);
      assert.equal(profiled.status, 0, profiled.stdout + profiled.stderr);
      assert.match(run.stdout, /mode cold: 1 samples after 0 warm-up, a compiler of its own each/);
      const report = JSON.parse(fs.readFileSync(`${json}.cold.json`, "utf8"));
      for (const phase of ["fullParse", "ink/parse", "program/resolve", "program/chunks"]) assert.ok(report.phases[phase]?.median > 0, `no ${phase} among ${Object.keys(report.phases).join(", ")}`);
      assert.ok(report.parsedProbe.parsedObjects > 1000, `${report.parsedProbe.parsedObjects} parsed objects`);
      assert.ok(report.parsedProbe.byClass.Knot >= 1 || Object.keys(report.parsedProbe.byClass).some((c) => /Knot/.test(c)), JSON.stringify(report.parsedProbe.byClass));
      const retained = spawnSync(process.execPath, ["--max-old-space-size=4096", path.join(HERE, "heap-retained.mjs"), `${probe}.cold`], { encoding: "utf8", timeout: 600_000, windowsHide: true });
      assert.equal(retained.status, 0, retained.stdout + retained.stderr);
      const counted = retained.stdout.match(/parsed objects: (\d+) in the snapshot \((\d+) counted by the probe/);
      assert.ok(counted && counted[1] === counted[2], retained.stdout);
      const own = Number(retained.stdout.match(/, ([\d.]+) MB of their own/)[1]);
      const held = Number(retained.stdout.match(/held only through parsed objects: ([\d.]+) MB/)[1]);
      assert.ok(own > 0 && held >= own, retained.stdout);
      const shares = spawnSync(process.execPath, [path.join(HERE, "profile-shares.mjs"), path.join(profiles, "cold.cpuprofile"), "--under", "buildProgramChunks", "--windows", "--by-path", "--groups", `${path.join(HERE, "profile-groups.mjs")}:BYPASS`], { encoding: "utf8", windowsHide: true });
      assert.equal(shares.status, 0, shares.stdout + shares.stderr);
      assert.match(shares.stdout, /only the measured samples: \d+\.\d ms of profiled time under buildProgramChunks per benchmark sample/);
      assert.match(shares.stdout, /writing chunks: the writer, emitter, chunk store and root/);
      assert.match(shares.stdout, /packages\/sparkdown\/src\/program\/\w+\.ts:/);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  await check("the language server benchmark edits a script other than main.sd on the fixture and reports its compile, phases and CPU time per edit", () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-language-server-bench-test-"));
    try {
      const json = path.join(scratch, "report.json");
      const run = spawnSync(process.execPath, [path.join(HERE, "language-server-bench.mjs"), "--fixture", "--file", "scripts/portraits.sd", "--line", "2", "--word", "hero_calm", "--options", "hero_happy", "--samples", "2", "--warmup", "0", "--json", json], { encoding: "utf8", timeout: 600_000, windowsHide: true });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /language server compile: scripts\/portraits\.sd line 2 "  image = image\.hero_calm", replacing hero_calm/);
      assert.match(run.stdout, /process CPU across together \(ms\)/);
      assert.match(run.stdout, /mean per edit over all 2 samples: CPU \d+\.\d ms \(user \d+\.\d, system \d+\.\d\) against \d+\.\d ms wall clock/);
      const report = JSON.parse(fs.readFileSync(json, "utf8"));
      assert.equal(report.file, "scripts/portraits.sd");
      assert.deepEqual(report.perSample.map((s) => s.option), ["hero_happy", "hero_calm"]);
      for (const row of ["user", "system", "total"]) assert.ok(report.cpu[row] && report.cpu[row].min >= 0, `no ${row} CPU row`);
      assert.ok(report.cpuMean.total > 0, `CPU ${report.cpuMean.total} ms per edit`);
      assert.ok(report.wall.compile.median > 0);
      for (const phase of ["incrementalParse", "buildContext", "references"]) assert.ok(Object.keys(report.phases).some((name) => name.split("+").includes(phase)), `no ${phase} among ${Object.keys(report.phases).join(", ")}`);
      assert.match(run.stdout, /comparing recorded reads \(ms\)/);
      assert.ok(report.compare.median >= 0 && report.comparedReads.median > 0, `compared ${JSON.stringify(report.comparedReads)} reads`);
      assert.ok(report.perSample.every((s) => s.work && typeof s.work === "object"), "no work counts per sample");
      const labelled = ["transport encode", "wait", "checker start", "conversion", "transfer", "native check", "worker encoding", "everything else"];
      for (const [name, typed] of [["first compile", report.coldTypeCheck], ...report.perSample.map((s) => [s.option, s.typeCheck])]) {
        assert.deepEqual(Object.keys(typed.phases), labelled, name);
        for (const [phase, ms] of Object.entries(typed.phases)) assert.ok(ms >= 0, `${name}: ${phase} took ${ms} ms`);
        const sum = Object.values(typed.phases).reduce((total, ms) => total + ms, 0);
        assert.ok(Math.abs(sum - typed.total) < 1e-6 && Math.abs(typed.compile + typed.total - typed.toWarnings) < 1e-6, `${name}: ${sum} of ${typed.total} ms`);
        assert.ok(typed.counts.units > 0 && typed.counts.checkedUnits + typed.counts.reusedUnits === typed.counts.units, `${name}: ${JSON.stringify(typed.counts)}`);
      }
      const { phases: coldPhases, counts: coldCounts } = report.coldTypeCheck;
      for (const phase of ["checker start", "conversion", "native check"]) assert.ok(coldPhases[phase] > 0, `no ${phase} for the first compile`);
      assert.equal(coldCounts.sentUnits, coldCounts.units);
      assert.ok(coldCounts.inputBytes > 0 && coldCounts.outputBytes > 0, JSON.stringify(coldCounts));
      for (const title of ["first compile, then its type check", "each edit, then its type check"]) assert.ok(run.stdout.includes(title), title);
      const main = spawnSync(process.execPath, [path.join(HERE, "language-server-bench.mjs"), "--fixture", "--options", "hero_angry", "--samples", "1", "--warmup", "0"], { encoding: "utf8", timeout: 600_000, windowsHide: true });
      assert.equal(main.status, 0, main.stdout + main.stderr);
      assert.match(main.stdout, new RegExp(`language server compile: main\\.sd line ${target.line} "${target.lineText.replace(/[[\]]/g, "\\$&")}", replacing hero_concerned`));
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
}

if (esbuildInstalled) {
  await check("the compiler profile times the type check after the first compile and after the edits", () => {
    const run = spawnSync(process.execPath, [path.join(HERE, "compiler-profile.mjs"), "--scenes", "4", "--edits", "2", "--warmup", "0"], { encoding: "utf8", timeout: 600_000, windowsHide: true });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const [, cold, edits] = run.stdout.split(/COLD TYPE CHECK|PER-EDIT TYPE CHECK/);
    for (const [name, text] of [["first compile", cold], ["edits", edits]]) {
      for (const label of ["conversion", "transfer", "native check", "everything else", "end of compile() to the type warnings", "sentUnits", "checkedUnits", "reusedUnits", "inputBytes", "outputBytes"]) assert.ok(text?.includes(`  ${label} `), `${name}: no ${label}`);
    }
  });
}

await check("language server benchmark arguments take a project or the fixture, a script path inside the project, and default to main.sd", () => {
  const parse = (args) => languageServerBench.parseLanguageServerBenchArgs(args);
  assert.deepEqual(parse(["--project", "rb", "--file", "Scripts\\ui.sd", "--line", "303", "--word", "100%", "--options", "90%,80%,100%"]), { file: "Scripts/ui.sd", samples: 12, warmup: 4, project: "rb", line: 303, word: "100%", options: ["90%", "80%", "100%"] });
  assert.deepEqual(parse(["--fixture"]), { file: "main.sd", samples: 12, warmup: 4, fixture: true });
  assert.throws(() => parse(["--project", "rb", "--line", "1"]), /--project needs --line <N> and --word <text>/);
  assert.throws(() => parse(["--fixture", "--file", "scripts/start.sd"]), /--fixture --file needs --line <N> and --word <text>/);
  assert.throws(() => parse(["--fixture", "--project", "rb"]), /exclusive/);
  assert.throws(() => parse([]), /--project <dir> or --fixture/);
  for (const bad of ["../x.sd", "/x.sd", "C:/x.sd", "a//b.sd", "a/./b.sd", "."]) assert.throws(() => parse(["--fixture", "--file", bad, "--line", "1", "--word", "x"]), /a path inside the project/, bad);
});

await check("compiler-profile arguments parse defaults, overrides and reject unknown flags", () => {
  assert.deepEqual(parseCompilerProfileArgs([]), { scenes: 280, edits: 10, warmup: 3 });
  assert.deepEqual(parseCompilerProfileArgs(["--scenes", "20", "--edits", "4", "--warmup", "0"]), { scenes: 20, edits: 4, warmup: 0 });
  assert.throws(() => parseCompilerProfileArgs(["--bogus"]), /unknown argument --bogus/);
  assert.throws(() => parseCompilerProfileArgs(["--scenes", "1"]), /at least 2/);
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all preview fixture checks passed");
