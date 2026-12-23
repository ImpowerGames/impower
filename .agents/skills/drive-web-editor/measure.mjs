import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DIALOGUE_WORDS, FIXTURE_PORTRAIT, besideTarget, dialogueEditProblem, dialogueSpot } from "../../../scripts/bench/dialogue-edit.mjs";
import { STRUCTURAL_TEXT } from "../../../scripts/bench/preview-fixture.mjs";
import { WAIT_SECONDS, loadBefore, loadReport, loadedWarning, machine as thisMachine, reserveMachine } from "../../../scripts/bench/quiet-machine.mjs";

export { STRUCTURAL_TEXT };

export const MEASURE_USAGE = [
  "measure options:",
  "  --project <dir-or-zip>  the project to measure; seeded into a browser profile of this run's own",
  "  --fixture               generate the fixture project (scripts/bench/preview-fixture.mjs) instead",
  "  --line <N>              the line of main.sd, counting from one (--fixture: its target line)",
  "  --word <text>           the word on that line to delete so the list offers every candidate",
  "  --samples <K>           measured samples (default 10)",
  "  --warmup <W>            discarded samples first (default 2)",
  "  --edit                  accept a suggestion per sample and time the real compile instead",
  "  --burst                 type --text at the end of --line, a key every 80 to 120 ms, per sample, and count",
  "                          the keystroke compiles it caused (--word is not needed)",
  "  --structural            insert a dialogue line after --line, at its indentation, then remove it, alternating,",
  "                          one per sample, and time each like --edit (--word is not needed)",
  "  --dialogue              type another word over --word inside the dialogue line --line, a key every 80 to 120 ms,",
  "                          and time the last key and its compile to the paint (--fixture: its dialogue line)",
  "  --accept <opening>      with --dialogue, type <opening> in the word's place (such as \"{tr\"), and accept the",
  "                          suggestion the completion list highlights for it, instead of typing the whole edit",
  "  --beside <line>:<word>  with --dialogue, also measure the portrait swap at that line and word, accepted and",
  "                          highlighted, each in a browser of its own, and report every figure side by side",
  "                          (with --fixture, --beside portrait names its portrait line)",
  "  --text <text>           what a burst types (default: a 52-character clause, about five seconds), or the",
  `                          line --structural inserts after the indentation (default "${STRUCTURAL_TEXT}"), or the`,
  `                          word --dialogue types, by turns with --word (default: ${DIALOGUE_WORDS.join(", ")})`,
  "  --click                 click --line with the mouse after the caret stands on --from, one click per sample,",
  "                          and time the click to the preview reaching the line and to its paint (--word is not needed)",
  "  --from <N>              with --click, the line of main.sd the caret stands on before each click",
  "  --walk <first>-<last>   click down a range of lines of main.sd, all in one scene, each once and in order, at",
  "                          --pace, and time each click to its own paint; lines that show no beat of their own",
  "                          are skipped and listed (neither --word nor --samples is needed)",
  "  --pace <ms>             with --walk, the time from one click to the next (default 1000)",
  "  --budget <ms>           fail the run when the median of the measured samples is over <ms>; on a loaded machine",
  "                          the run neither passes nor fails, and exits with 2",
  `  --wait <seconds>        how long to wait for other test runs and measurements to finish (default ${WAIT_SECONDS})`,
  "  --indent <n>            with --structural, the inserted line's indentation in spaces instead of --line's own",
  "  --screenshots <dir>     with --structural or --dialogue, also write before.png, inserted.png or edited.png (after the first edit painted)",
  "                          and restored.png (after the run put the document back) into <dir>",
  "  --timeout <ms>          how long one sample may take before it is a failure (default 20000)",
  "  --settle <ms>           wait after each result so its trailing measures arrive (default 1500)",
  "  --json <file>           also write the full report, with the raw event log of every sample",
  "  --headed                run a visible browser instead of headless",
  "  --heap                  also read the page's heap, collected, before the list opens and after it closes",
];

function value(args, i, name) {
  const v = args[i + 1];
  if (v == null || v === "" || v.startsWith("--")) throw new Error(`${name} needs a value`);
  return v;
}
function integer(text, name, min) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer of at least ${min}`);
  return n;
}

export function parseMeasureArgs(args) {
  const out = { samples: 10, warmup: 2, edit: false, timeout: 20_000, settle: 1500, wait: WAIT_SECONDS, headed: false };
  let samplesGiven = false;
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--project":
        out.project = value(args, i++, name);
        break;
      case "--fixture":
        out.fixture = true;
        break;
      case "--line":
        out.line = integer(value(args, i++, name), name, 1);
        break;
      case "--word":
        out.word = value(args, i++, name);
        break;
      case "--samples":
        out.samples = integer(value(args, i++, name), name, 1);
        samplesGiven = true;
        break;
      case "--warmup":
        out.warmup = integer(value(args, i++, name), name, 0);
        break;
      case "--edit":
        out.edit = true;
        break;
      case "--burst":
        out.burst = true;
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
      case "--click":
        out.click = true;
        break;
      case "--from":
        out.from = integer(value(args, i++, name), name, 1);
        break;
      case "--walk": {
        const text = value(args, i++, name);
        const range = /^(\d+)-(\d+)$/.exec(text);
        if (!range) throw new Error(`--walk is <first>-<last>, two lines of main.sd, not ${JSON.stringify(text)}`);
        out.walk = { first: integer(range[1], "--walk's first line", 1), last: Number(range[2]) };
        if (out.walk.last <= out.walk.first) throw new Error("--walk's last line comes after its first");
        break;
      }
      case "--pace":
        out.pace = integer(value(args, i++, name), name, 1);
        break;
      case "--budget":
        out.budget = integer(value(args, i++, name), name, 1);
        break;
      case "--indent":
        out.indent = integer(value(args, i++, name), name, 0);
        break;
      case "--screenshots":
        out.screenshots = value(args, i++, name);
        break;
      case "--text":
        out.text = value(args, i++, name);
        break;
      case "--timeout":
        out.timeout = integer(value(args, i++, name), name, 1);
        break;
      case "--settle":
        out.settle = integer(value(args, i++, name), name, 0);
        break;
      case "--wait":
        out.wait = integer(value(args, i++, name), name, 0);
        break;
      case "--json":
        out.json = value(args, i++, name);
        break;
      case "--headed":
        out.headed = true;
        break;
      case "--heap":
        out.heap = true;
        break;
      default:
        throw new Error(`unknown measure argument ${name}`);
    }
  }
  if (out.project && out.fixture) throw new Error("--project and --fixture are exclusive");
  if (!out.project && !out.fixture) throw new Error("measure needs --project <dir-or-zip> or --fixture");
  if ([out.edit, out.burst, out.structural, out.dialogue, out.click, out.walk].filter(Boolean).length > 1) throw new Error("--edit, --burst, --structural, --dialogue, --click and --walk are exclusive");
  if (out.accept != null && !out.dialogue) throw new Error("--accept needs --dialogue");
  if (out.beside && !out.dialogue) throw new Error("--beside needs --dialogue");
  if (out.beside === FIXTURE_PORTRAIT && !out.fixture) throw new Error("--beside portrait needs --fixture");
  if (out.accept != null && out.text != null && !out.beside) throw new Error("--text is what the typed form types, and --accept measures the accepted form");
  if (Boolean(out.click) !== (out.from != null)) throw new Error("--click and --from go together");
  if (out.pace != null && !out.walk) throw new Error("--pace needs --walk");
  if (out.walk) {
    if (out.line != null || out.word != null) throw new Error("--walk names its own lines and edits nothing, so it takes no --line and no --word");
    if (samplesGiven) throw new Error("--walk clicks each line once, so it takes no --samples");
    out.line = out.walk.first;
    out.pace ??= WALK_PACE_MS;
  }
  if (out.budget != null && out.burst) throw new Error("--budget reads a sample's ms, which a burst does not report");
  if (out.click && out.word != null) throw new Error("--click edits nothing, so it takes no --word");
  if (out.click && out.from === out.line) throw new Error("--from names the line the caret leaves, so it differs from --line");
  if (out.text != null && !out.burst && !out.structural && !out.dialogue) throw new Error("--text needs --burst, --structural or --dialogue");
  if ((out.structural || out.dialogue) && out.text != null && (!out.text.trim() || /[\r\n]/.test(out.text))) throw new Error("--text is one line of text");
  if (out.screenshots != null && !out.structural && !out.dialogue) throw new Error("--screenshots needs --structural or --dialogue");
  if (out.indent != null && !out.structural) throw new Error("--indent needs --structural");
  if (out.burst || out.structural || out.click || out.walk) {
    if (out.project && out.line == null) throw new Error(`--project ${out.burst ? "--burst" : out.click ? "--click" : "--structural"} needs --line`);
  } else if (out.project && (out.line == null || out.word == null)) throw new Error("--project needs --line and --word");
  return out;
}

export function fixtureTarget(options, target) {
  if (options.walk) return { line: options.line, word: options.word };
  if (options.dialogue) return { line: options.line ?? target.dialogue.line, word: options.word ?? target.dialogue.word };
  const line = options.line ?? target.line;
  if (options.click && options.from === line) throw new Error(`--from names the line the caret leaves, so it differs from the fixture's target line ${line}; pass another --line`);
  const word = options.burst || options.structural || options.click ? options.word : (options.word ?? target.word);
  return { line, word };
}

export const WALK_PACE_MS = 1000;
const WALK_AIM_MS = 150;

const DIRECTIVES_ONLY = /^((\[\[[^\]]*\]\]|\(\([^)]*\)\))\s*)+$/;
const CHOICE = /^([*]+|[+]+)(\s|$)/;
const SCENE = /^\s*scene\s/;
const indentOf = (line) => /^\s*/.exec(line)[0].length;

export function walkPlan(text, { first, last }) {
  const lines = text.split("\n");
  if (last > lines.length) throw new Error(`main.sd has ${lines.length} lines, so there is no line ${last}`);
  const scene = lines.findIndex((line, i) => i >= first && i < last && SCENE.test(line));
  if (scene >= 0) throw new Error(`a scene starts at line ${scene + 1}, and --walk stays in one scene`);
  const clicked = [];
  const skipped = [];
  let block = null;
  for (let line = first; line <= last; line++) {
    const raw = lines[line - 1];
    const own = raw.trim();
    const skip = (reason) => skipped.push({ line, text: own, reason });
    if (!own) {
      skip("blank");
      block = null;
      continue;
    }
    if (SCENE.test(raw)) {
      skip("scene heading");
      continue;
    }
    if (block && indentOf(raw) <= block.indent) block = null;
    if ((!block || block.continued) && /^(\/\/|#)/.test(own)) {
      skip("comment or heading");
      continue;
    }
    if (block && !block.continued) {
      skip("in the beat of the line above");
      clicked.at(-1).last = line;
    } else if (!block && DIRECTIVES_ONLY.test(own)) skip("only directives");
    else clicked.push({ line, last: line, text: own });
    const bare = own.replace(/\s+(\/\/|#).*$/, "");
    if (!block && bare.endsWith(":") && !CHOICE.test(own)) block = { indent: indentOf(raw) };
    if (block) block.continued = bare.endsWith(">");
  }
  if (clicked.length < 2) throw new Error(`lines ${first} to ${last} hold ${clicked.length} line(s) to click, and a walk needs one to stand on and one to click`);
  return { clicked, skipped };
}

export const BURST_TEXT = " and then the storm broke over the old house at last";
export const BURST_GAPS = [100, 85, 115, 90, 120, 80, 105, 95, 110];

export function analyzeBurst(events) {
  const pressed = events.filter((e) => e.kind === "key");
  const keys = pressed.map((e) => e.ts ?? e.t).sort((a, b) => a - b);
  if (keys.length < 2) return { failure: `${keys.length} keydown(s) were recorded` };
  const delays = pressed.map((e) => ms(e.t - (e.ts ?? e.t))).sort((a, b) => a - b);
  const handled = Math.max(...pressed.map((e) => e.t));
  const first = keys[0];
  const last = keys.at(-1);
  const compiles = events
    .filter((e) => e.kind === "measure" && /\bworkspace compile\b/.test(e.name) && e.start >= first - 1)
    .map((e) => ({ start: e.start, end: e.start + e.dur }))
    .sort((a, b) => a.start - b.start);
  const gaps = keys.slice(1).map((t, i) => t - keys[i]).sort((a, b) => a - b);
  let busy = 0;
  let reach = first;
  for (const c of compiles) {
    const from = Math.max(c.start, reach);
    const to = Math.min(c.end, last);
    if (to > from) busy += to - from;
    reach = Math.max(reach, c.end);
  }
  let maxConcurrent = 0;
  for (const c of compiles) {
    const running = compiles.filter((o) => o.start <= c.start && o.end > c.start).length;
    maxConcurrent = Math.max(maxConcurrent, running);
  }
  const starts = compiles.filter((c) => c.start <= last).map((c) => c.start);
  const marks = [first, ...starts, last];
  const longestWithoutCompile = Math.max(...marks.slice(1).map((t, i) => t - marks[i]));
  const final = compiles.find((c) => c.start >= last);
  const sample = {
    keys: keys.length,
    burstMs: ms(last - first),
    keyGap: { median: ms(gaps[Math.floor(gaps.length / 2)]), max: ms(gaps.at(-1)) },
    inputDelay: { median: delays[Math.floor(delays.length / 2)], max: delays.at(-1) },
    longtaskMs: ms(events.filter((e) => e.kind === "longtask" && e.start >= first && e.start <= handled).reduce((sum, e) => sum + e.dur, 0)),
    compiles: compiles.length,
    compilesDuringBurst: starts.length,
    staleOnArrival: compiles.filter((c) => keys.some((t) => t > c.start && t <= c.end)).length,
    maxConcurrent,
    busyShare: Math.round((busy / (last - first)) * 1000) / 1000,
    longestWithoutCompile: ms(longestWithoutCompile),
    compileMs: stats(compiles.map((c) => ms(c.end - c.start)).sort((a, b) => a - b)),
    lastKeyToCompiled: final ? ms(final.end - last) : null,
  };
  if (!final) sample.failure = "no workspace compile started after the last key";
  return sample;
}

const stats = (list) => (list.length ? { min: list[0], median: list[Math.floor(list.length / 2)], max: list.at(-1) } : null);

const BURST_FIGURES = ["burstMs", "inputDelayMedian", "inputDelayMax", "longtaskMs", "compiles","compilesDuringBurst", "staleOnArrival", "maxConcurrent", "busyShare", "longestWithoutCompile", "lastKeyToCompiled"];

export function summarizeBurst(samples) {
  const passed = samples.filter((s) => !s.failure);
  return {
    samples: samples.length,
    failures: samples.length - passed.length,
    ...Object.fromEntries(
      BURST_FIGURES.map((name) => {
        const read = (s) => (name === "inputDelayMedian" ? s.inputDelay?.median : name === "inputDelayMax" ? s.inputDelay?.max : s[name]);
        return [name, stats(passed.map(read).sort((a, b) => a - b))];
      }),
    ),
  };
}

export const phaseName = (name) =>
  name
    .split(" ")
    .filter((part) => !part.includes("://"))
    .join(" ");

const DISPLAY_PATH = /^player displayPreview path (.+)$/;

function pathsBetween(events, from, to) {
  return events
    .filter((e) => e.kind === "measure" && e.start >= from - 1 && e.start <= to)
    .map((e) => DISPLAY_PATH.exec(e.name)?.[1])
    .filter(Boolean);
}

function phasesBetween(events, from, to, nameOf = phaseName) {
  const phases = {};
  for (const e of events) {
    if (e.kind !== "measure" || e.start < from - 1 || e.start > to) continue;
    if (DISPLAY_PATH.test(e.name)) continue;
    const name = nameOf(e.name);
    phases[name] = (phases[name] ?? 0) + e.dur;
  }
  for (const name of Object.keys(phases)) phases[name] = ms(phases[name]);
  return phases;
}
const longtasksFrom = (events, from) => events.filter((e) => e.kind === "longtask" && e.start >= from - 1).map((e) => Math.round(e.dur));
const ms = (n) => Math.round(n * 10) / 10;

export function attributePreviewSample(events, target, key = "ArrowDown") {
  const press = events.find((e) => e.kind === "key" && e.key === key);
  if (!press) return { failure: `no ${key} keydown was recorded` };
  const request = events.find((e) => e.kind === "request" && e.state === "focus" && e.t >= press.t);
  if (!request) return { failure: "the key produced no textDocument/previewCompletion" };
  const answer = events.find(
    (e) => e.kind === "state" && e.t >= request.t && e.completion?.request === request.request && (e.completion.status === "showing" || e.completion.status === "unavailable"),
  );
  const base = { request: request.request, edit: request.edit ?? null, keyToRequest: ms(request.t - press.t) };
  if (!answer) return { ...base, failure: `no preview/didChangeGameState answered request ${request.request}` };
  if (answer.completion.status === "unavailable") return { ...base, status: "unavailable", phases: phasesBetween(events, press.t, answer.t), failure: `the preview reported request ${request.request} unavailable` };
  const elsewhere = offTarget(answer.position, target);
  if (elsewhere) return { ...base, status: "showing", phases: phasesBetween(events, press.t, answer.t), failure: `request ${request.request} was painted at ${elsewhere}` };
  const showing = ms(answer.t - press.t);
  const received = events.findLast((e) => e.kind === "received" && e.t >= press.t);
  if (!received) return { ...base, status: "showing", showing, failure: `request ${request.request} brought no beat, so the key painted nothing` };
  const sample = { ...base, status: "showing", showing, ...timePaint(events, press.t, received, answer) };
  if (sample.ms == null) sample.failure = unpainted(sample.beatLine, sample.fired != null);
  return sample;
}

function offTarget(position, target) {
  if (position?.uri === target.uri && position?.line === target.line) return null;
  const where = position ? `${position.uri} line ${position.line + 1}` : "no position";
  return `${where}, not ${target.uri} line ${target.line + 1}`;
}

export function attributeEditSample(events, versionBefore, target, key = "Enter") {
  const press = events.find((e) => e.kind === "key" && e.key === key);
  if (!press) return { failure: `no ${key} keydown was recorded` };
  const compile = events.find((e) => isCompile(e) && e.start >= press.t);
  const painted = events.find((e) => e.kind === "state" && e.t >= press.t && e.programVersion != null && e.programVersion > (versionBefore ?? -1) && e.position != null);
  if (!compile) return { failure: "the edit started no workspace compile" };
  if (!painted) return { failure: `no preview/didChangeGameState carried a program newer than version ${versionBefore}` };
  const elsewhere = offTarget(painted.position, target);
  if (elsewhere) return { programVersion: painted.programVersion, failure: `program ${painted.programVersion} was painted at ${elsewhere}` };
  return {
    programVersion: painted.programVersion,
    ms: ms(painted.t - compile.start),
    msFromKey: ms(painted.t - press.t),
    debounce: ms(compile.start - press.t),
    phases: phasesBetween(events, press.t, painted.t),
    paths: pathsBetween(events, press.t, painted.t),
    longtasks: longtasksFrom(events, press.t),
  };
}

const COMPLETION_RETRY_MS = 4000;

const isCompile = (e) => e.kind === "measure" && /\bworkspace compile\b/.test(e.name);

const measuresNamed = (events, name) => events.filter((e) => e.kind === "measure" && name.test(e.name)).sort((a, b) => a.start - b.start);

export function programOfLastKey(events, keyCount) {
  const clockGrain = 0.5;
  const updates = measuresNamed(events, / send request compiler\/updateDocument$/);
  if (updates.length < keyCount) return { failure: `${updates.length} of ${keyCount} edits reached the compiler` };
  const asked = measuresNamed(events, / send request compiler\/compile$/).find((e) => e.start >= updates[keyCount - 1].start);
  const compile = asked && measuresNamed(events, /\bworkspace compile\b/).findLast((e) => e.start <= asked.start && e.start + e.dur > asked.start + clockGrain);
  if (!compile) return { failure: "the last key started no workspace compile" };
  const published = measuresNamed(events, /^compiler\/didCompile$/).find((e) => e.start > compile.start + clockGrain);
  if (!published) return { failure: "the compile that holds the last key published no program" };
  return { compileStart: compile.start, publishedAt: published.start };
}

export function paintOfLastKey(events, keyCount) {
  const clockGrain = 0.5;
  const { failure, compileStart, publishedAt } = programOfLastKey(events, keyCount);
  if (failure) return { failure };
  const display = measuresNamed(events, / send request player\/displayPreview$/).find((e) => e.start >= publishedAt);
  if (!display) return { failure: "no display followed the program that holds the last key" };
  const shown = measuresNamed(events, / displayPreview path /).find((e) => e.start >= display.start);
  if (!shown) return { failure: "the display of the last key's program did not complete" };
  const painted = events.find((e) => e.kind === "state" && e.t >= shown.start - clockGrain && e.position != null);
  if (!painted) return { failure: "no preview/didChangeGameState with a position followed the display of the last key's program" };
  return { compileStart, painted };
}

export function attributeTypedSample(events, target, keyCount) {
  const keys = events.filter((e) => e.kind === "key");
  if (keys.length !== keyCount) return { failure: `${keys.length} of ${keyCount} keydowns were recorded` };
  const last = keys.at(-1);
  const base = { keys: keys.length, inputDelay: ms(last.t - (last.ts ?? last.t)) };
  const { compileStart, painted, failure } = paintOfLastKey(events, keyCount);
  if (failure) return { ...base, failure };
  const { programVersion } = painted;
  const elsewhere = offTarget(painted.position, target);
  if (elsewhere) return { ...base, programVersion, failure: `program ${programVersion} was painted at ${elsewhere}` };
  return {
    ...base,
    programVersion,
    ms: ms(painted.t - compileStart),
    msFromKey: ms(painted.t - last.t),
    debounce: ms(compileStart - last.t),
    phases: phasesBetween(events, compileStart, painted.t),
    paths: pathsBetween(events, compileStart, painted.t),
    longtasks: longtasksFrom(events, compileStart),
  };
}

export const STRUCTURAL_KEYS = { insert: "insertText", remove: "Backspace" };

export function attributeStructuralSample(events, versionBefore, target, direction) {
  const key = STRUCTURAL_KEYS[direction];
  if (!key) return { direction, failure: `unknown structural direction ${direction}` };
  return { direction, ...attributeEditSample(events, versionBefore, target, key) };
}

const pressedAt = (click) => click.ts ?? click.t;
const reachedLine = (events, from, target) => events.find((e) => e.kind === "state" && e.t >= from && e.position?.uri === target.uri && e.position?.line === target.line);
const paintPhase = (name) => phaseName(name).replace(/^batch wait .*/, "batch wait");
const beatLine = (label) => Number(/:(\d+) #\d+$/.exec(label)?.[1]);

function timePaint(events, from, received, shown) {
  const own = (kind) => events.find((e) => e.kind === kind && e.beat === received.beat && e.t >= received.t);
  const fired = own("fired");
  const painted = own("painted");
  const until = Math.max(painted?.t ?? from, shown?.t ?? from);
  return {
    ms: painted ? ms(painted.t - from) : null,
    fired: fired ? ms(fired.t - from) : null,
    beatLine: beatLine(received.beat),
    phases: phasesBetween(events, from, painted?.t ?? until, paintPhase),
    paths: pathsBetween(events, from, until),
    longtasks: longtasksFrom(events, from),
  };
}

const timeClick = (events, click, received, reached) => ({
  reached: reached ? ms(reached.t - pressedAt(click)) : null,
  clickToEvent: ms(click.t - pressedAt(click)),
  ...timePaint(events, pressedAt(click), received, reached),
});

const unpainted = (line, fired) => `no frame finished after the beat of line ${line} ${fired ? "fired" : "was received, and it never fired"}`;

export function attributeClickSample(events, target) {
  const click = events.find((e) => e.kind === "click");
  if (!click) return { failure: "no pointerdown was recorded" };
  const from = pressedAt(click);
  const reached = reachedLine(events, from, target);
  if (!reached) {
    const last = events.filter((e) => e.kind === "state" && e.t >= from && e.position).at(-1);
    return { failure: `the preview never reached ${target.uri} line ${target.line + 1}${last ? `; it last stood at ${offTarget(last.position, target)}` : ""}` };
  }
  const received = events.findLast((e) => e.kind === "received" && e.t >= from);
  if (!received) return { reached: ms(reached.t - from), failure: `line ${target.line + 1} shows the beat that was on screen already, so the click painted nothing` };
  const sample = timeClick(events, click, received, reached);
  if (sample.ms == null) sample.failure = unpainted(target.line + 1, sample.fired != null);
  return sample;
}

export function attributeWalk(events, clicked, uri) {
  const clicks = events.filter((e) => e.kind === "click").sort((a, b) => pressedAt(a) - pressedAt(b));
  if (clicks.length !== clicked.length) throw new Error(`${clicks.length} of ${clicked.length} clicks were recorded`);
  const script = `${uri.split("/").at(-1)}:`;
  const seen = new Set();
  const look = (painted) => {
    const fresh = painted.portraits.filter((name) => !seen.has(name));
    for (const name of painted.portraits) seen.add(name);
    return fresh.length > 0;
  };
  const paints = events.filter((e) => e.kind === "painted").sort((a, b) => a.t - b.t);
  const firstLooks = new Set(paints.filter(look));
  return clicks.map((click, i) => {
    const from = pressedAt(click);
    const next = clicks[i + 1] ? pressedAt(clicks[i + 1]) : Infinity;
    const own = events.filter((e) => e === click || (e.kind !== "click" && (e.start ?? e.t) >= from && e.t < next));
    const { line, last, text } = clicked[i];
    const sample = { line, text, events: own };
    const caret = events.find((e) => e.kind === "caret" && e.t >= click.t && e.t < (clicks[i + 1]?.t ?? Infinity));
    if (caret?.line !== line - 1) return { ...sample, failure: caret ? `the click put the caret on line ${caret.line + 1}, not line ${line}` : `the click on line ${line} did not move the caret` };
    const reached = reachedLine(own, from, { uri, line: line - 1 });
    const beats = events.filter((e) => e.kind === "received" && e.t >= from && e.beat.startsWith(script) && beatLine(e.beat) >= line);
    const starts = (e) => beatLine(e.beat) <= last;
    const other = beats.find((e) => e.t < next);
    const repeated = pathsBetween(own, from, next).at(-1) === "repeat";
    const received = beats.findLast((e) => e.t < next && starts(e)) ?? (other || repeated ? undefined : beats.find(starts));
    const painted = received && own.find((e) => e.kind === "painted" && e.beat === received.beat);
    if (painted) return { ...sample, ...timeClick(own, click, received, reached), firstPortrait: firstLooks.has(painted) };
    if (!received && other) return { ...sample, noBeat: `shows the beat of line ${beatLine(other.beat)}` };
    if (reached && !received) return { ...sample, noBeat: "shows no beat of its own" };
    if (next !== Infinity) return { ...sample, overtaken: true };
    return { ...sample, failure: received ? unpainted(line, own.some((e) => e.kind === "fired" && e.beat === received.beat)) : `the last click, on line ${line}, never reached its line` };
  });
}

export function overBudget(summary, budget) {
  return budget != null && summary?.ms?.median != null && summary.ms.median > budget;
}

const CLOCKS = ["msFromKey", "debounce", "keyToRequest", "showing", "reached", "fired"];

export function summarize(samples) {
  const passed = samples.filter((s) => !s.failure);
  const times = passed.map((s) => s.ms).sort((a, b) => a - b);
  const phaseNames = [...new Set(samples.flatMap((s) => Object.keys(s.phases ?? {})))];
  const clocks = CLOCKS.map((name) => [name, passed.filter((s) => s[name] != null).map((s) => s[name]).sort((a, b) => a - b)]).filter(([, list]) => list.length);
  const paths = {};
  for (const s of passed) {
    const path = s.paths?.at(-1) ?? "unrecorded";
    paths[path] = (paths[path] ?? 0) + 1;
  }
  return {
    samples: samples.length,
    failures: samples.filter((s) => s.failure).length,
    ms: stats(times),
    paths,
    ...Object.fromEntries(clocks.map(([name, list]) => [name, stats(list)])),
    phases: Object.fromEntries(
      phaseNames.map((name) => [
        name,
        stats(
          samples
            .filter((s) => !s.failure)
            .map((s) => s.phases?.[name] ?? 0)
            .sort((a, b) => a - b),
        ),
      ]),
    ),
  };
}

const percentile90 = (list) => list[Math.ceil(list.length * 0.9) - 1];

export function summarizeWalk(samples) {
  const counted = samples.filter((s) => !s.overtaken && !s.noBeat);
  const withTail = (list) => {
    const summary = summarize(list);
    const times = list.filter((s) => !s.failure).map((s) => s.ms).sort((a, b) => a - b);
    return summary.ms ? { ...summary, ms: { ...summary.ms, p90: percentile90(times) } } : summary;
  };
  const passed = counted.filter((s) => !s.failure);
  return {
    ...withTail(counted),
    clicks: samples.length,
    overtaken: samples.filter((s) => s.overtaken).length,
    firstPortrait: withTail(passed.filter((s) => s.firstPortrait)),
    otherLines: withTail(passed.filter((s) => !s.firstPortrait)),
  };
}

export function runFailed(report) {
  return Boolean(report.error || report.restoredMatches === false || report.samples.some((s) => s.failure) || report.overBudget === true);
}

export function replacedSpan(original, word, current) {
  const at = original.indexOf(word);
  const before = original.slice(0, at);
  const after = original.slice(at + word.length);
  if (!current.startsWith(before) || !current.endsWith(after) || current.length < before.length + after.length) return null;
  return { start: before.length, text: current.slice(before.length, current.length - after.length) };
}

export function restoreSpan(current, original) {
  if (current === original) return null;
  const now = current.split("\n");
  const was = original.split("\n");
  let head = 0;
  while (head < now.length && head < was.length && now[head] === was[head]) head++;
  let tail = 0;
  while (tail < now.length - head && tail < was.length - head && now[now.length - 1 - tail] === was[was.length - 1 - tail]) tail++;
  const lines = was.slice(head, was.length - tail);
  if (tail > 0) {
    return { range: { start: { line: head, character: 0 }, end: { line: now.length - tail, character: 0 } }, text: lines.map((l) => `${l}\n`).join("") };
  }
  if (head > 0) {
    const start = { line: head - 1, character: now[head - 1].length };
    return { range: { start, end: { line: now.length - 1, character: now.at(-1).length } }, text: lines.map((l) => `\n${l}`).join("") };
  }
  return { range: { start: { line: 0, character: 0 }, end: { line: now.length - 1, character: now.at(-1).length } }, text: original };
}

const send = (page, method, params = {}, timeout = 30_000) =>
  page.evaluate(({ method, params, timeout }) => window.__editorProtocol.send({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }, timeout), { method, params, timeout });
const notify = (page, method, params = {}) => page.evaluate(({ method, params }) => window.__editorProtocol.send({ jsonrpc: "2.0", method, params }), { method, params });
const readLine = async (page, line) => (await send(page, "editor/read")).textDocument.text.split("\n")[line - 1];

async function instrument(page) {
  return page.evaluate(() => {
    const log = (window.__measureLog = []);
    window.__measureState = null;
    const origin = performance.timeOrigin;
    window.addEventListener("keydown", (e) => log.push({ t: performance.now(), ts: e.timeStamp, kind: "key", key: e.key }), true);
    window.addEventListener("pointerdown", (e) => log.push({ t: performance.now(), ts: e.timeStamp, kind: "click" }), true);
    window.__editorProtocol.subscribe((m) => {
      if (m.method === "textDocument/previewCompletion") {
        log.push({ t: performance.now(), kind: "request", request: m.params.request, state: m.params.state, edit: m.params.contentChanges?.[0]?.text });
      } else if (m.method === "preview/didChangeGameState") {
        window.__measureState = m.params;
        log.push({ t: performance.now(), kind: "state", completion: m.params.completion, position: m.params.position, programVersion: m.params.programVersion });
      } else if (m.method === "textDocument/didChange" || m.method === "textDocument/didSelect") {
        log.push({ t: performance.now(), kind: "editor", method: m.method, version: m.params.textDocument?.version });
      }
    });
    let observed = 0;
    for (const frame of document.querySelectorAll("iframe")) {
      try {
        const w = frame.contentWindow;
        const shift = w.performance.timeOrigin - origin;
        new w.PerformanceObserver((list) => {
          for (const e of list.getEntries()) log.push({ t: e.startTime + e.duration + shift, kind: "measure", name: e.name, start: e.startTime + shift, dur: e.duration });
        }).observe({ entryTypes: ["measure"] });
        try {
          new w.PerformanceObserver((list) => {
            for (const e of list.getEntries()) log.push({ t: e.startTime + shift, kind: "longtask", start: e.startTime + shift, dur: e.duration });
          }).observe({ entryTypes: ["longtask"] });
        } catch {}
        observed++;
      } catch {}
    }
    return observed;
  });
}
export const BATCH_MARK = /^batch (received|fired) (.+)$/;

async function watchBeats(page) {
  await page.evaluate((pattern) => {
    const log = window.__measureLog;
    const w = document.querySelector("#iframe").contentWindow;
    const mark = w.performance.mark.bind(w.performance);
    const deeperThanAnyLayer = 200;
    const box = w.document.createElement("div");
    box.style.cssText = "position:fixed;width:1px;height:1px;visibility:hidden;contain:strict";
    w.document.documentElement.append(box);
    let sized = box;
    for (let depth = 0; depth < deeperThanAnyLayer; depth++) sized = sized.appendChild(w.document.createElement("div"));
    sized.style.cssText = "width:1px;height:1px";
    const afterFrame = (finished) => {
      const observer = new w.ResizeObserver(() => {
        observer.disconnect();
        w.scheduler.postTask(finished, { priority: "user-blocking" });
      });
      observer.observe(sized);
    };
    w.performance.mark = (name, options) => {
      const entry = mark(name, options);
      const [, kind, beat] = new RegExp(pattern).exec(name) ?? [];
      if (!kind) return entry;
      log.push({ t: performance.now(), kind, beat });
      if (kind === "fired") {
        afterFrame(() => {
          const t = performance.now();
          const portraits = [...new Set([...w.document.querySelectorAll(".portrait [image]")].filter((el) => el.checkVisibility({ visibilityProperty: true })).map((el) => el.getAttribute("image")))];
          log.push({ t, kind: "painted", beat, portraits });
        });
      }
      return entry;
    };
    window.__editorProtocol.subscribe((m) => {
      if (m.method === "textDocument/didSelect") log.push({ t: performance.now(), kind: "caret", line: m.params.selectedRange.start.line });
    });
  }, BATCH_MARK.source);
}
const takeLog = (page) => page.evaluate(() => window.__measureLog.splice(0));

const waitInPage = (page, predicate, arg, timeout) =>
  page.waitForFunction(predicate, arg, { timeout, polling: 25 }).then(
    () => true,
    () => false,
  );

const answeredLatest = (key) => {
  const log = window.__measureLog;
  const press = log.find((e) => e.kind === "key" && e.key === key);
  const request = press && log.find((e) => e.kind === "request" && e.state === "focus" && e.t >= press.t);
  return (
    !!request && log.some((e) => e.kind === "state" && e.t >= request.t && e.completion?.request === request.request && (e.completion.status === "showing" || e.completion.status === "unavailable"))
  );
};
const answerPainted = (key) => {
  const log = window.__measureLog;
  const press = log.find((e) => e.kind === "key" && e.key === key);
  const { request } = log.find((e) => e.kind === "request" && e.state === "focus" && e.t >= press.t);
  const received = log.findLast((e) => e.kind === "received" && e.t >= press.t);
  return log.some((e) => (e.kind === "painted" ? e.beat === received?.beat : e.completion?.request === request && e.completion.status === "unavailable"));
};
const answeredAny = () => {
  const log = window.__measureLog;
  return log.some((r) => r.kind === "request" && r.state === "focus" && log.some((e) => e.kind === "state" && e.completion?.request === r.request && e.completion.status !== "preparing"));
};
const answeredHighlight = () => {
  const log = window.__measureLog;
  const request = log.filter((e) => e.kind === "request" && e.state === "focus").at(-1);
  return !!request && log.some((e) => e.kind === "state" && e.completion?.request === request.request && e.completion.status !== "preparing");
};
const standsAt = (at) => window.__measureState?.position?.uri === at.uri && window.__measureState?.position?.line === at.line;
const clickShown = (at) => {
  const log = window.__measureLog;
  const pressed = log.findLast((e) => e.kind === "click")?.t ?? Infinity;
  const since = log.filter((e) => e.t >= pressed);
  const received = since.findLast((e) => e.kind === "received" && Number(/:(\d+) #/.exec(e.beat)?.[1]) >= (at.from ?? 0));
  const repeated = since.findLast((e) => e.kind === "measure" && e.name.startsWith("player displayPreview path "))?.name.endsWith(" repeat");
  return since.some((e) => e.kind === "state" && e.position?.uri === at.uri && e.position?.line === at.line) && (received ? since.some((e) => e.kind === "painted" && e.beat === received.beat) : repeated);
};
const takesClick = ({ x, y }) => {
  let el = document.elementFromPoint(x, y);
  let inner = el?.shadowRoot?.elementFromPoint(x, y);
  while (inner && inner !== el) {
    el = inner;
    inner = el.shadowRoot?.elementFromPoint(x, y);
  }
  return Boolean(el?.closest(".cm-content"));
};
const onceKeysLogged = (reached) => `(keyCount) => {
  const measuresNamed = ${measuresNamed};
  ${programOfLastKey}
  ${paintOfLastKey}
  const log = window.__measureLog;
  return log.filter((e) => e.kind === "key").length >= keyCount && !${reached.name}(log, keyCount).failure;
}`;
const paintedAfter = (versionBefore) => window.__measureLog.some((e) => e.kind === "state" && e.programVersion != null && e.programVersion > (versionBefore ?? -1) && e.position != null);

async function typeOnSchedule(page, text) {
  const typed = [];
  const startedAt = Date.now();
  let at = 0;
  for (let k = 0; k < text.length; k++) {
    const wait = startedAt + at - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    typed.push(page.keyboard.type(text[k]));
    at += BURST_GAPS[k % BURST_GAPS.length];
  }
  await Promise.all(typed);
}

async function pageHeapMB(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    return Math.round((usedSize / (1024 * 1024)) * 10) / 10;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

export function privateLaunch(deps, dir) {
  return async ({ headless }) => {
    const { chromium } = await deps.importPlaywright();
    const executablePath = deps.resolveChromiumExecutablePath(chromium, { headless });
    deps.log(`browser: ${deps.chromiumChoiceLine()}`);
    return chromium.launchPersistentContext(dir, {
      headless,
      viewport: { width: 1600, height: 1000 },
      args: ["--autoplay-policy=no-user-gesture-required"],
      ...(executablePath ? { executablePath } : {}),
    });
  };
}

export const PLAYER_WORKER_LIMIT_MS = 60_000;

const playerFrame = async (page) => (await page.$("#iframe"))?.contentFrame();
const hasController = () => !!navigator.serviceWorker?.controller;

const isProjectFile = (url) => URL.canParse(url) && new URL(url).pathname.startsWith("/file:/");

export function notTheEditor({ controlledBefore, controlledAfter, devServerFiles }) {
  const missing = [controlledBefore === false && "before the first sample", controlledAfter === false && "after the last sample"].filter(Boolean);
  const causes = [
    missing.length && `the player page had no service worker controller ${missing.join(" and ")}`,
    devServerFiles > 0 && `the dev server answered ${devServerFiles} file request${devServerFiles === 1 ? "" : "s"} itself`,
  ].filter(Boolean);
  return causes.length ? `${causes.join(", and ")}: the numbers are not a measurement of the editor, so do not use them` : null;
}

const watchingPlayerWorker = (report, run) => async (session) => {
  const { page } = session;
  const worker = (report.serviceWorker = { controlledBefore: null, controlledAfter: null, devServerFiles: 0 });
  page.on("response", (response) => {
    if (!response.fromServiceWorker() && isProjectFile(response.url())) worker.devServerFiles++;
  });
  try {
    await run(session);
  } finally {
    if (report.samples.length) {
      worker.controlledAfter = await playerFrame(page)
        .then((frame) => frame.evaluate(hasController))
        .catch(() => false);
    }
  }
};

async function waitForPlayerWorker(page, worker) {
  const frame = await playerFrame(page);
  worker.controlledBefore = !!frame && (await waitInPage(frame, hasController, null, PLAYER_WORKER_LIMIT_MS));
  if (!worker.controlledBefore) {
    throw new Error(`${frame ? `no service worker controlled the player page within ${PLAYER_WORKER_LIMIT_MS / 1000} s` : "the page has no player frame to read a service worker controller from"}, so the dev server answers its file requests; no sample was taken`);
  }
}

export function besideRuns(options) {
  const { beside, accept, text, screenshots, json, dialogue, line, word, ...shared } = options;
  const at = { line, word, dialogue, screenshots };
  const portrait = beside === FIXTURE_PORTRAIT ? {} : beside;
  return {
    dialogueTyped: { ...shared, ...at, text },
    ...(accept != null ? { dialogueAccepted: { ...shared, ...at, accept, screenshots: screenshots && path.join(screenshots, "accepted") } } : {}),
    portraitSwapAccepted: { ...shared, ...portrait, edit: true },
    portraitSuggestionHighlighted: { ...shared, ...portrait },
  };
}

const withoutEvents = (report) => ({ ...report, samples: report.samples.map(({ events, ...rest }) => rest) });

export async function measure(args, deps) {
  let options;
  try {
    options = parseMeasureArgs(args);
  } catch (error) {
    return deps.die([error.message, "", ...MEASURE_USAGE].join("\n"));
  }
  const machine = deps.machine ?? thisMachine;
  let reservation;
  try {
    reservation = await reserveMachine(machine, "driver.mjs measure", { waitSeconds: options.wait, log: deps.log });
  } catch (error) {
    return deps.die(error.message);
  }
  try {
    return await measureAlone(options, deps, machine);
  } finally {
    reservation.release();
  }
}

export const exitCodeOf = (reports) => (reports.some(runFailed) ? 1 : reports.some((report) => report.overBudget === "inconclusive") ? 2 : 0);

async function measureAlone(options, deps, machine) {
  if (!options.beside) {
    const report = await measureRun(options, deps, machine);
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(report, null, 2));
    deps.log(JSON.stringify(withoutEvents(report), null, 2));
    process.exitCode = exitCodeOf([report]) || process.exitCode;
    return report;
  }
  const runs = {};
  for (const [name, run] of Object.entries(besideRuns(options))) runs[name] = await measureRun(run, deps, machine);
  const summary = Object.fromEntries(
    Object.entries(runs).map(([name, { line, lineText, error, load, summary: s }]) => [
      name,
      { line, lineText, ...(error ? { error } : {}), load, samples: s.samples, failures: s.failures + s.warmupFailures, ms: s.ms, msFromKey: s.msFromKey ?? s.showing ?? null, ...(s.fired ? { fired: s.fired } : {}), ...(s.debounce ? { debounce: s.debounce } : {}), paths: s.paths, ...(s.warning ? { warning: s.warning } : {}) },
    ]),
  );
  const report = { mode: "beside", runs, summary };
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(report, null, 2));
  deps.log(JSON.stringify({ ...report, runs: Object.fromEntries(Object.entries(runs).map(([name, run]) => [name, withoutEvents(run)])) }, null, 2));
  process.exitCode = exitCodeOf(Object.values(runs)) || process.exitCode;
  return report;
}

async function measureRun(options, deps, machine) {
  const before = await loadBefore(machine);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-measure-"));
  const report = { mode: options.burst ? "burst" : options.structural ? "structural" : options.dialogue ? "dialogue" : options.click ? "click" : options.walk ? "walk" : options.edit ? "edit" : "preview", line: options.line, word: options.word, samples: [], warmup: options.warmup };
  let pageConsole = [];
  let stopLoad;
  try {
    let project = options.project;
    if (options.fixture) {
      const { writePreviewFixture } = await import("../../../scripts/bench/preview-fixture.mjs");
      project = path.join(scratch, "fixture");
      Object.assign(options, fixtureTarget(options, writePreviewFixture(project)));
      report.line = options.line;
      report.word = options.word;
    }
    report.project = path.resolve(project);
    await deps.withEditor(
      watchingPlayerWorker(report, async ({ page, url, consoleLines }) => {
        pageConsole = consoleLines;
        await deps.openEditorPage(page, url);
        await deps.waitForApp(page);
        report.seed = await deps.seedProject(page, project, { expectMainSd: true });
        if (report.seed.reason) throw new Error(`seed failed: ${report.seed.reason}`);
        await deps.reloadEditorPage(page);
        await deps.waitForApp(page);
        await deps.switchScreen(page, "logic", { followedByMain: true }).catch(() => {});
        await deps.switchScreen(page, "main").catch(() => {});
        await deps.scriptEditorPresent(page, 60_000);
        await deps.settleEditor(page, 120_000);
        const mount = await deps.waitForGame(page);
        report.gameMounted = mount.mounted;
        if (!mount.mounted) throw new Error(`the game never mounted, so the Game Preview is blank; try \`down\` then \`up\`${mount.error ? ` (on the reload retry: ${mount.error})` : ""}`);
        await waitForPlayerWorker(page, report.serviceWorker);
        report.program = await deps.waitForProgram(page, 180_000);
        if (!report.program.loaded) throw new Error(`the player loaded no program within 180 s${report.program.errors ? `; the open document has ${report.program.errors} error(s)` : ""}`);

        const { uri, text } = (await send(page, "editor/read")).textDocument;
        report.uri = uri;
        const lineText = text.split("\n")[options.line - 1];
        report.lineText = lineText ?? null;
        if (lineText == null) throw new Error(`${uri} has no line ${options.line}`);
        const spot = options.dialogue ? dialogueSpot(text, options.line, options.word) : null;
        const pointing = options.click || options.walk;
        const wordAt = options.burst || options.structural || pointing ? lineText.length : spot ? spot.start : lineText.indexOf(options.word);
        if (wordAt < 0) throw new Error(`"${options.word}" is not on line ${options.line} of ${uri}: ${JSON.stringify(lineText)}`);
        const target = { uri, line: options.line - 1 };
        report.playerFramesObserved = await instrument(page);
        if (report.playerFramesObserved === 0) report.warning = "no player frame could be observed (a cross-origin launch?), so samples carry no phases or long tasks";

        if (pointing || report.mode === "preview") await watchBeats(page);
        stopLoad = machine.startLoad();

        const at = (character) => ({ line: options.line - 1, character });
        const select = (from, to, extra = {}) => notify(page, "editor/select", { textDocument: { uri }, range: { start: at(from), end: at(to) }, takeFocus: true, ...extra });
        if (!pointing) {
          await select(wordAt, wordAt, { scrollIntoView: "center" });
          await page.waitForTimeout(6000);
        }

        let span = { start: wordAt, text: options.word };
        report.reopenedLists = 0;
        const openList = async () => {
          await select(span.start, span.start + span.text.length);
          await page.keyboard.press("Backspace");
          await page.waitForTimeout(4000);
          for (let attempt = 1; ; attempt++) {
            await takeLog(page);
            await page.keyboard.press("Control+Space");
            await deps.waitLanguageSurface(page, "completion", { timeout: 15_000 });
            await waitInPage(page, answeredAny, null, options.timeout);
            await page.waitForTimeout(500);
            const popup = await deps.readLanguageSurface(page, "completion");
            if (popup.popupPresent) return popup;
            if (attempt === 3) throw new Error("the completion list closed on each of three openings with Ctrl+Space");
            report.reopenedLists++;
          }
        };

        const readText = async () => (await send(page, "editor/read")).textDocument.text;
        const shoot = async (name) => {
          if (!options.screenshots) return;
          fs.mkdirSync(options.screenshots, { recursive: true });
          const file = path.resolve(options.screenshots, `${name}.png`);
          await page.screenshot({ path: file, fullPage: false });
          (report.screenshots ??= []).push(file);
        };
        const restoreDocument = async (caret) => {
          try {
            const span = restoreSpan(await readText(), text);
            if (span) {
              await notify(page, "editor/select", { textDocument: { uri }, range: span.range, takeFocus: true });
              if (span.text) await page.keyboard.insertText(span.text);
              else await page.keyboard.press("Backspace");
              await page.waitForTimeout(3000);
            }
            const restored = await readText();
            report.restoredMatches = restored === text;
            report.linesAfter = restored.split("\n").length;
            report.restored = await readLine(page, options.line);
          } catch (error) {
            report.restoreError = String(error?.message ?? error);
            report.restoredMatches = false;
          }
          if (options.screenshots) {
            try {
              await select(caret, caret, options.dialogue ? { userEvent: true } : {});
              await page.waitForTimeout(options.settle);
              await shoot("restored");
            } catch (error) {
              report.screenshotError = String(error?.message ?? error);
            }
          }
        };

        const caretAt = (line) => ({ textDocument: { uri }, range: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } }, takeFocus: true });
        const pointOf = async (line) => {
          const { coordinates } = await send(page, "editor/read", { textDocument: { uri }, position: { line: line - 1, character: 0 } });
          return coordinates && { x: coordinates.left + 1, y: (coordinates.top + coordinates.bottom) / 2 };
        };

        const total = options.warmup + options.samples;
        if (options.dialogue) {
          const accepting = options.accept != null;
          const words = options.text != null ? [options.text, options.word] : DIALOGUE_WORDS.filter((w) => w !== options.word);
          report.form = accepting ? "accepted" : "typed";
          report[accepting ? "opening" : "words"] = accepting ? options.accept : words;
          const caret = spot.start + spot.word.length;
          let standing = spot.word;
          let edited = false;
          const pressAndWait = async (reached, keyCount, press) => {
            await takeLog(page);
            await press();
            return waitInPage(page, `(${onceKeysLogged(reached)})(${keyCount})`, undefined, options.timeout);
          };
          const listed = async () => {
            const popup = await deps.readLanguageSurface(page, "completion");
            return { options: popup.popupPresent ? (popup.options?.length ?? 0) : 0, selected: popup.popupPresent ? (popup.selected ?? null) : null };
          };
          try {
            for (let i = 0; i < total; i++) {
              const before = dialogueEditProblem(text, await readText(), spot, standing);
              if (before) throw new Error(`before dialogue sample ${i + 1}, ${before}`);
              await select(spot.start, spot.start + standing.length);
              await page.waitForTimeout(options.settle + 1500);
              if (i === 0) await shoot("before");
              let unready;
              let offered;
              let sample;
              if (accepting) {
                const openingCompiled = await pressAndWait(programOfLastKey, options.accept.length + 1, async () => {
                  await page.keyboard.press("Backspace");
                  await typeOnSchedule(page, options.accept);
                });
                await page.waitForTimeout(options.settle + 1500);
                offered = await listed();
                for (let waited = 0; !offered.options && waited < options.timeout; waited += COMPLETION_RETRY_MS) {
                  for (const character of [spot.start, spot.start + options.accept.length]) await select(character, character);
                  await page.keyboard.press("Control+Space");
                  await deps.waitLanguageSurface(page, "completion", { timeout: COMPLETION_RETRY_MS });
                  offered = await listed();
                  if (!offered.options) continue;
                  await page.waitForTimeout(options.settle + 1500);
                  offered = await listed();
                }
                if (!offered.options) await shoot("unoffered");
                if (!offered.options) throw new Error(`the editor offers no completion after ${JSON.stringify(options.accept)} on line ${options.line}, so there is no suggestion to accept`);
                const answered = await waitInPage(page, answeredHighlight, null, options.timeout);
                await page.waitForTimeout(options.settle);
                offered = await listed();
                if (!offered.options) throw new Error(`the completion list closed before dialogue sample ${i + 1} could accept a suggestion`);
                if (!openingCompiled) unready = "the opening was still compiling when Enter was pressed";
                else if (!answered) unready = "the highlighted suggestion's preview was not answered before Enter";
                await pressAndWait(paintOfLastKey, 1, () => page.keyboard.press("Enter"));
              } else {
                const word = words[i % words.length];
                await pressAndWait(paintOfLastKey, word.length, () => typeOnSchedule(page, word));
              }
              await page.waitForTimeout(options.settle);
              const events = await takeLog(page);
              const after = await readText();
              const line = after.split("\n")[options.line - 1] ?? "";
              const typed = accepting ? replacedSpan(`${lineText.slice(0, spot.start)}\n${lineText.slice(caret)}`, "\n", line)?.text : words[i % words.length];
              if (accepting) {
                sample = attributeTypedSample(events, target, 1);
                if (unready) sample.failure = unready;
                if (typed === options.accept && !sample.failure) sample.failure = "accepting the suggestion changed nothing";
              } else {
                sample = attributeTypedSample(events, target, typed.length);
                offered = await listed();
                if (offered.options) await page.keyboard.press("Escape");
              }
              const problem = typed == null ? `line ${options.line} lost the text around the word: ${JSON.stringify(line)}` : dialogueEditProblem(text, after, spot, typed);
              if (problem) sample.failure = problem;
              if (!sample.failure && !edited) {
                edited = true;
                await shoot("edited");
              }
              report.samples.push({ index: i + 1, warmup: i < options.warmup, line, offered, ...sample, events });
              if (problem) break;
              standing = typed;
            }
            if (!accepting && standing !== spot.word) {
              const end = spot.start + standing.length;
              await select(end, end);
              await page.keyboard.press("Control+Space");
              await page.waitForTimeout(options.settle + 1500);
              report.wordCompletions = (await listed()).options;
            }
          } finally {
            await page.keyboard.press("Escape");
            await restoreDocument(caret);
          }
        } else if (options.click) {
          const fromText = text.split("\n")[options.from - 1];
          if (fromText == null) throw new Error(`${uri} has no line ${options.from}`);
          report.from = options.from;
          report.fromText = fromText;
          const park = { uri, line: options.from - 1 };
          const clickAt = async (line) => {
            const point = await pointOf(line);
            if (!point) throw new Error(`line ${line} is not on screen, so it cannot be clicked`);
            await page.mouse.click(point.x, point.y);
          };
          for (let i = 0; i < total; i++) {
            await notify(page, "editor/select", { ...caretAt(options.line), scrollIntoView: "center" });
            await notify(page, "editor/select", { ...caretAt(options.from), userEvent: true });
            if (!(await waitInPage(page, standsAt, park, options.timeout))) throw new Error(`the preview never reached line ${options.from} before sample ${i + 1}`);
            await page.waitForTimeout(options.settle + 1500);
            await takeLog(page);
            await clickAt(options.line);
            await waitInPage(page, clickShown, target, options.timeout);
            await page.waitForTimeout(options.settle);
            const events = await takeLog(page);
            const sample = { index: i + 1, warmup: i < options.warmup, ...attributeClickSample(events, target), events };
            const { caret } = await send(page, "editor/read");
            if (caret?.line !== target.line) sample.failure = `the click put the caret on line ${caret ? caret.line + 1 : "none"}, not line ${options.line}`;
            report.samples.push(sample);
          }
        } else if (options.walk) {
          const { clicked, skipped } = walkPlan(text, options.walk);
          const [standing, ...lines] = clicked;
          report.walk = { ...options.walk, pace: options.pace, from: standing.line };
          await notify(page, "editor/select", { ...caretAt(standing.line), userEvent: true, scrollIntoView: "center" });
          if (!(await waitInPage(page, standsAt, { uri, line: standing.line - 1 }, options.timeout))) throw new Error(`the preview never reached line ${standing.line}, where the walk starts`);
          await page.waitForTimeout(options.settle + 1500);
          const start = await pointOf(standing.line);
          if (!start) throw new Error(`line ${standing.line} is not on screen, so the walk cannot start`);
          const middle = start.y;
          await page.mouse.move(start.x, start.y);
          const aimAt = async (line) => {
            for (let attempt = 0; attempt < 20; attempt++) {
              const point = await pointOf(line);
              if (point && (await page.evaluate(takesClick, point))) return point;
              await page.mouse.wheel(0, point ? point.y - middle : middle);
              await page.waitForTimeout(20);
            }
            throw new Error(`line ${line} could not be scrolled to where it takes a click`);
          };
          const presses = [];
          const until = (at) => page.waitForTimeout(Math.max(0, at - performance.now()));
          let due = performance.now() + options.pace;
          for (const { line } of lines) {
            await until(due - Math.min(WALK_AIM_MS, options.pace / 2));
            const { x, y } = await aimAt(line);
            await until(due);
            const press = page.mouse.click(x, y);
            press.catch(() => {});
            presses.push(press);
            due = Math.max(due, performance.now()) + options.pace;
          }
          await Promise.all(presses);
          await waitInPage(page, clickShown, { uri, line: lines.at(-1).line - 1, from: lines.at(-1).line }, options.timeout);
          await page.waitForTimeout(options.settle);
          const samples = attributeWalk(await takeLog(page), lines, uri);
          report.samples = samples.map((sample, i) => ({ index: i + 1, warmup: i < options.warmup, ...sample }));
          const presstimes = samples.map((s) => pressedAt(s.events.find((e) => e.kind === "click")));
          report.walk.gap = stats(presstimes.slice(1).map((t, i) => ms(t - presstimes[i])).sort((a, b) => a - b));
          report.skipped = [...skipped, ...samples.filter((s) => s.noBeat).map(({ line, text, noBeat }) => ({ line, text, reason: noBeat }))].sort((a, b) => a.line - b.line);
        } else if (options.burst) {
          const text = options.text ?? BURST_TEXT;
          report.text = text;
          const end = lineText.length;
          const compiledAfterLastKey = () => {
            const log = window.__measureLog;
            const keys = log.filter((e) => e.kind === "key");
            const lastKey = keys.at(-1)?.t ?? Infinity;
            return log.some((e) => e.kind === "measure" && /\bworkspace compile\b/.test(e.name) && e.start >= lastKey);
          };
          for (let i = 0; i < total; i++) {
            try {
              await select(end, end);
              await page.waitForTimeout(options.settle + 2500);
              await takeLog(page);
              await typeOnSchedule(page, text);
              await waitInPage(page, compiledAfterLastKey, null, options.timeout);
              await page.waitForTimeout(options.settle);
              const events = await takeLog(page);
              report.samples.push({ index: i + 1, warmup: i < options.warmup, ...analyzeBurst(events), events });
            } finally {
              const current = await readLine(page, options.line);
              if (current !== lineText && current.startsWith(lineText)) {
                await select(end, current.length);
                await page.keyboard.press("Backspace");
              }
              await page.waitForTimeout(3000);
            }
            report.restored = await readLine(page, options.line);
            report.restoredMatches = report.restored === lineText;
            if (!report.restoredMatches) throw new Error(`line ${options.line} was not put back after burst ${i + 1}: ${JSON.stringify(report.restored)}`);
          }
        } else if (options.structural) {
          const indentation = options.indent != null ? " ".repeat(options.indent) : (/^\s*/.exec(lineText)?.[0] ?? "");
          const inserted = indentation + (options.text ?? STRUCTURAL_TEXT);
          report.text = options.text ?? STRUCTURAL_TEXT;
          report.inserted = inserted;
          report.linesBefore = text.split("\n").length;
          const lines = text.split("\n");
          const withInsert = [...lines.slice(0, options.line), inserted, ...lines.slice(options.line)].join("\n");
          const end = lineText.length;
          const targets = { insert: { uri, line: options.line }, remove: target };
          const selectInserted = () => notify(page, "editor/select", { textDocument: { uri }, range: { start: at(end), end: { line: options.line, character: inserted.length } }, takeFocus: true });
          try {
            for (let i = 0; i < total; i++) {
              const direction = i % 2 === 0 ? "insert" : "remove";
              const expected = direction === "insert" ? text : withInsert;
              const current = await readText();
              if (current !== expected) throw new Error(`before structural sample ${i + 1} (${direction}) the document is not the one the run left`);
              if (direction === "insert") await select(end, end);
              else await selectInserted();
              await page.waitForTimeout(options.settle + 1500);
              if (i === 0) await shoot("before");
              const versionBefore = await page.evaluate(() => window.__measureState?.programVersion ?? null);
              await takeLog(page);
              if (direction === "insert") {
                await page.evaluate((key) => window.__measureLog.push({ t: performance.now(), ts: performance.now(), kind: "key", key }), STRUCTURAL_KEYS.insert);
                await page.keyboard.insertText(`\n${inserted}`);
              } else {
                await page.keyboard.press(STRUCTURAL_KEYS.remove);
              }
              await waitInPage(page, paintedAfter, versionBefore, options.timeout);
              await page.waitForTimeout(options.settle);
              const events = await takeLog(page);
              if (i === 0) await shoot("inserted");
              const after = await readText();
              const sample = { index: i + 1, warmup: i < options.warmup, lines: after.split("\n").length, ...attributeStructuralSample(events, versionBefore, targets[direction], direction), events };
              if (direction === "remove") sample.restoredMatches = after === text;
              const wanted = direction === "insert" ? withInsert : text;
              if (after !== wanted && !sample.failure) sample.failure = direction === "insert" ? "the document after the insert is not the measured one with the line added" : "the removal did not give the document back as it was";
              report.samples.push(sample);
              if (after !== wanted) break;
            }
          } finally {
            await restoreDocument(end);
          }
        } else try {
          if (!options.edit) {
            if (options.heap) report.heapMB = { before: await pageHeapMB(page) };
            const popup = await openList();
            report.lineWithoutWord = await readLine(page, options.line);
            report.listLength = popup.options?.length ?? null;
            await page.waitForTimeout(options.settle + 2500);
            await takeLog(page);
            for (let i = 0; i < total; i++) {
              await page.keyboard.press("ArrowDown");
              if (await waitInPage(page, answeredLatest, "ArrowDown", options.timeout)) await waitInPage(page, answerPainted, "ArrowDown", options.timeout);
              await page.waitForTimeout(options.settle);
              const selected = (await deps.readLanguageSurface(page, "completion")).selected ?? null;
              const events = await takeLog(page);
              const sample = { index: i + 1, warmup: i < options.warmup, selected, ...attributePreviewSample(events, target), events };
              report.samples.push(sample);
            }
            await page.keyboard.press("Escape");
            await page.waitForTimeout(1500);
            if (options.heap) {
              await page.waitForTimeout(options.settle + 3000);
              report.heapMB.after = await pageHeapMB(page);
            }
          } else {
            for (let i = 0; i < total; i++) {
              await openList();
              for (let k = 0; k <= i % 3; k++) {
                await takeLog(page);
                await page.keyboard.press("ArrowDown");
                await waitInPage(page, answeredLatest, "ArrowDown", options.timeout);
              }
              await page.waitForTimeout(options.settle);
              const list = await deps.readLanguageSurface(page, "completion");
              if (!list.popupPresent) throw new Error(`the completion list closed before sample ${i + 1} could accept a suggestion`);
              const versionBefore = await page.evaluate(() => window.__measureState?.programVersion ?? null);
              await takeLog(page);
              await page.keyboard.press("Enter");
              await waitInPage(page, paintedAfter, versionBefore, options.timeout);
              await page.waitForTimeout(options.settle);
              const events = await takeLog(page);
              const accepted = await readLine(page, options.line);
              const sample = { index: i + 1, warmup: i < options.warmup, selected: list.selected ?? null, line: accepted, ...attributeEditSample(events, versionBefore, target), events };
              report.samples.push(sample);
              const next = replacedSpan(lineText, options.word, accepted);
              if (!next) throw new Error(`line ${options.line} no longer has the measured shape: ${JSON.stringify(accepted)}`);
              span = next;
            }
          }
        } finally {
          try {
            await page.keyboard.press("Escape");
            const current = await readLine(page, options.line);
            const last = replacedSpan(lineText, options.word, current) ?? span;
            await select(last.start, last.start + last.text.length);
            await page.keyboard.type(options.word);
            await page.keyboard.press("Escape");
            await page.waitForTimeout(3000);
            report.restored = await readLine(page, options.line);
            report.restoredMatches = report.restored === lineText;
          } catch (error) {
            report.restoreError = String(error?.message ?? error);
            report.restoredMatches = false;
          }
        }
      }),
      { headless: !options.headed, launch: privateLaunch(deps, path.join(scratch, "profile")) },
    );
  } catch (error) {
    report.error = String(error?.message ?? error);
  } finally {
    report.load = loadReport(before, stopLoad?.() ?? null);
    report.consoleErrors = pageConsole.filter((l) => /error/i.test(l)).slice(-10);
    try {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch (error) {
      report.cleanupError = `${scratch} was left behind: ${String(error?.message ?? error)}`;
    }
  }

  const measured = report.samples.filter((s) => !s.warmup);
  report.summary = options.burst ? summarizeBurst(measured) : options.walk ? summarizeWalk(measured) : summarize(measured);
  if (options.structural) report.summary.byDirection = Object.fromEntries(["insert", "remove"].map((d) => [d, summarize(measured.filter((s) => s.direction === d))]));
  report.summary.warmupFailures = report.samples.filter((s) => s.warmup && s.failure).length;
  const warning = [report.serviceWorker && notTheEditor(report.serviceWorker), loadedWarning(report.load)].filter(Boolean).join("; ");
  if (warning) {
    report.summary.warning = warning;
    report.warning = [report.warning, warning].filter(Boolean).join("; ");
  }
  if (options.budget != null) {
    report.budget = options.budget;
    report.overBudget = report.load.loaded ? "inconclusive" : overBudget(report.summary, options.budget);
  }
  return report;
}
