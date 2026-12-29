#!/usr/bin/env node

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeLine, formatReport, portraitFades, spread } from "../../../skills/drive-web-editor/line-timing-analysis.mjs";
import { LINE_TIMING_FIXTURE, checkLine, failureOf, parseCases, parseLineTimingArgs, planCases, slowNote } from "../../../skills/drive-web-editor/line-timing.mjs";
import { readFixture } from "../../../skills/drive-web-editor/pacing-run.mjs";

const root = path.resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const outside = path.dirname(root);
const FRAME = 16;
const CLICK = 1000;
const FIRED = 1050;

const NODES = { 1: "div.frame", 2: "div.box", 3: "span.instance", 4: "div.dialogue", 5: "span.textletter", 6: "div.speakername", 7: "span.textletter", 8: "div.actor", 9: "div.portrait", 10: "span.instance", 11: "div.portrait", 12: "span.instance", 13: "span.textletter", 14: "span.textletter" };

const el = (id, parent, box, { opacity = 1, seen = opacity > 0, kind = "", content = "", target = "" } = {}) => [id, parent, ...box, opacity, seen ? 1 : 0, kind, content, target];

const frameRow = (width = 800) => el(1, 0, [(1280 - width) / 2, 500, width, 160]);
const actor = el(8, 0, [300, 50, 500, 650]);
const oldPortrait = (opacity = 1) => [el(9, 8, [300, 50, 500, 650], { opacity, target: "portrait" }), el(10, 9, [300, 50, 500, 650], { opacity, kind: "picture", content: "iris" })];
const newPortrait = (opacity) => [el(11, 8, [300, 50, 500, 650], { opacity, target: "portrait" }), el(12, 11, [300, 50, 500, 650], { opacity, kind: "picture", content: "toby" })];
const nameLetter = (id, content) => [el(6, 1, [300, 520, 40, 20], { target: "speakername" }), el(id, 6, [300, 520, 40, 20], { kind: "letter", content })];
const words = (id, content, opacity) => [el(4, 1, [300, 560, 600, 20], { target: "dialogue" }), el(id, 4, [300, 560, 8, 20], { opacity, kind: "letter", content })];

const baseRows = () => [frameRow(), el(2, 1, [240, 500, 800, 160], { kind: "picture", content: "ui_box" }), actor, ...oldPortrait(), ...nameLetter(7, "I"), ...words(5, "F", 1)];

const MARKS = [
  ["batch received main.sd:12 #3", 1020],
  ["batch ready main.sd:12 #3", 1040],
  ["batch fired main.sd:12 #3", FIRED],
];

function recording(changes, { base = baseRows(), baseMoving = [], marks = MARKS, written = ["dialogue"], count = 20 } = {}) {
  const frames = Array.from({ length: count }, (_, i) => {
    const t = CLICK + 8 + i * FRAME;
    const change = changes[i] ?? {};
    return { t: change.t ?? t, raf: (change.t ?? t) - 1, rows: change.rows ?? [], gone: change.gone ?? [], moving: change.moving ?? [] };
  });
  return { click: CLICK, base: { t: CLICK - 8, raf: CLICK - 9, rows: base, moving: baseMoving }, frames, marks, nodes: NODES, written, sound: { running: true, delayMs: 40 } };
}

const at = (i) => CLICK + 8 + i * FRAME;
const speaking = { 4: { rows: [...nameLetter(13, "T"), ...words(14, "W", 0)], gone: [5, 7] }, 8: { rows: words(14, "W", 1) } };

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${String(err.stack ?? err.message).split("\n").join("\n  ")}`);
  }
};

await check("the player's marks and the first visible change are timed from the click", () => {
  const line = analyzeLine(recording(speaking));
  assert.equal(line.failure, undefined);
  assert.equal(line.script, "main.sd");
  assert.equal(line.line, 12);
  assert.deepEqual([line.received, line.ready, line.fired], [20, 40, 50]);
  assert.equal(line.firstChange, at(4) - CLICK);
  assert.deepEqual(line.sound, { running: true, delayMs: 40 });
});

await check("the first letter is the line's words, not the speaker's name and not a letter still hidden", () => {
  const line = analyzeLine(recording(speaking));
  assert.equal(line.firstLetter, at(8) - FIRED);
});

await check("a letter the last line already showed is not the first letter", () => {
  const line = analyzeLine(recording({ 6: { rows: words(5, "F", 0.9) }, 9: { rows: words(5, "G", 1) } }));
  assert.equal(line.firstLetter, at(9) - FIRED);
});

await check("each part's own change counts as the first visible change", () => {
  const first = (change) => analyzeLine(recording({ 2: change, ...speaking })).firstChange;
  const expected = at(2) - CLICK;
  assert.equal(first({ rows: [el(2, 1, [240, 501, 800, 160], { kind: "picture", content: "ui_box" })] }), expected, "a box");
  assert.equal(first({ rows: oldPortrait(0.9) }), expected, "an opacity");
  assert.equal(first({ rows: [el(2, 1, [240, 500, 800, 160], { kind: "picture", content: "ui_box:shape.action" })] }), expected, "a picture");
  assert.equal(first({ gone: [7] }), expected, "a letter");
  assert.equal(first({ rows: [frameRow(700)] }), at(4) - CLICK, "an element that draws nothing");
});

await check("a motion that was already running at the click is not the line's change, and its end is", () => {
  const arrow = (top, parent = 0) => el(20, parent, [900, top, 20, 20], { kind: "paint" });
  const bob = [[20, 0]];
  const base = [...baseRows(), arrow(600)];
  const bobbing = { 0: { rows: [arrow(601)], moving: bob }, 1: { rows: [arrow(602)], moving: bob }, 2: { rows: [arrow(603)], moving: bob } };
  const later = analyzeLine(recording({ ...bobbing, ...speaking }, { base, baseMoving: [[20, 1]] }));
  assert.equal(later.firstChange, at(4) - CLICK);
  const leaving = analyzeLine(recording({ ...bobbing, 3: { gone: [20] }, ...speaking }, { base, baseMoving: [[20, 1]] }));
  assert.equal(leaving.firstChange, at(3) - CLICK);
  const carried = analyzeLine(recording({ ...bobbing, 3: { rows: [arrow(620, 1)], moving: [[20, 0], [1, 1]] }, ...speaking }, { base: [...baseRows(), arrow(600, 1)], baseMoving: [[20, 1]] }));
  assert.equal(carried.firstChange, at(3) - CLICK, "a motion the line starts on what holds it");
});

await check("a new portrait that fades in is seen to, and is timed from the line firing", () => {
  const line = analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(0.02) }, 6: { rows: newPortrait(0.4) }, 7: { rows: newPortrait(1), gone: [9, 10] } }));
  assert.deepEqual(line.pictures, [{ image: "toby", target: "portrait", element: "div.portrait", arrives: true, firstFrame: at(5) - FIRED, faded: true }]);
});

await check("a new portrait that arrives solid, or nearly so, did not fade", () => {
  const solid = analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(1) } }));
  assert.deepEqual(solid.pictures.map((p) => p.faded), [false]);
  const nearly = analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(0.03) }, 6: { rows: newPortrait(0.97) }, 7: { rows: newPortrait(1) } }));
  assert.deepEqual(nearly.pictures.map((p) => p.faded), [false]);
});

await check("a picture that shows at an opacity of its own and one that later fades out did not fade in", () => {
  const dim = analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(0.6) } }));
  assert.deepEqual(dim.pictures.map((p) => p.faded), [false]);
  const passing = analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(1) }, 6: { rows: newPortrait(0.5) }, 7: { gone: [11, 12] } }));
  assert.deepEqual(passing.pictures.map((p) => p.faded), [false]);
});

await check("the picture that was on screen at the click is not new when its element is made again", () => {
  const line = analyzeLine(recording({ ...speaking, 5: { rows: [el(15, 9, [300, 50, 500, 650], { kind: "picture", content: "iris" })], gone: [10] } }));
  assert.deepEqual(line.pictures, []);
});

await check("another look of the speaker on screen is a new picture and not a new portrait", () => {
  for (const image of ["iris:face.smile", "iris@happy"]) {
    const line = analyzeLine(recording({ ...speaking, 5: { rows: [el(10, 9, [300, 50, 500, 650], { kind: "picture", content: image })] } }));
    assert.deepEqual(line.pictures.map((p) => [p.image, p.arrives]), [[image, false]]);
    assert.deepEqual(portraitFades([line]), { shown: 0, faded: 0 });
  }
  assert.deepEqual(portraitFades([analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(0.5) }, 6: { rows: newPortrait(1) } }))]), { shown: 1, faded: 1 });
});

await check("the box's last change of size is read above the line's text, and the first letter is timed from it", () => {
  const line = analyzeLine(recording({ ...speaking, 5: { rows: [frameRow(700)], moving: [[1, 1]] }, 6: { rows: [frameRow(600)], moving: [[1, 1]] } }));
  assert.equal(line.boxLastResize, at(6) - FIRED);
  assert.equal(line.letterAfterBox, at(8) - at(6));
  const taller = analyzeLine(recording({ ...speaking, 6: { rows: [el(1, 0, [240, 480, 800, 180])], moving: [[1, 1]] } }));
  assert.equal(taller.boxLastResize, at(6) - FIRED);
  const still = analyzeLine(recording({ ...speaking, 6: { rows: [el(4, 1, [300, 560, 600, 60], { target: "dialogue" })] } }));
  assert.equal(still.boxLastResize, null);
  assert.equal(still.letterAfterBox, null);
});

await check("a line that follows by itself does not lend its box to the line before it", () => {
  const marks = [...MARKS, ["batch fired main.sd:14 #4", at(12) - 1]];
  const line = analyzeLine(recording({ ...speaking, 6: { rows: [frameRow(600)], moving: [[1, 1]] }, 13: { rows: [frameRow(800)], moving: [[1, 1]] } }, { marks }));
  assert.equal(line.line, 12);
  assert.deepEqual(line.followedBy, ["main.sd:14"]);
  assert.equal(line.boxLastResize, at(6) - FIRED);
});

await check("a line without words, or whose words never show, takes nothing from the line that follows by itself", () => {
  const marks = [...MARKS, ["batch fired main.sd:14 #4", at(8) - 1]];
  const shifted = words(14, "W", 1).map(([id, parent, left, ...rest]) => [id, parent, left + 9, ...rest]);
  const follower = { 9: { rows: [frameRow(600), ...newPortrait(1)], moving: [[1, 1]] }, 11: { rows: words(14, "W", 1) }, 12: { rows: shifted } };
  const wordless = analyzeLine(recording(follower, { marks }));
  assert.equal(wordless.failure, undefined);
  assert.deepEqual([wordless.firstChange, wordless.firstLetter, wordless.boxLastResize, wordless.letterAfterBox], [null, null, null, null]);
  assert.deepEqual(wordless.pictures, []);
  assert.equal(wordless.jumps.length, 1, "a jump in the line that follows is still reported");
  assert.match(analyzeLine(recording(follower, { marks }), { hasWords: true }).failure, /never showed a letter/);
  assert.match(analyzeLine(recording({ 4: speaking[4], 11: speaking[8] }, { marks })).failure, /never showed a letter/);
  const own = analyzeLine(recording({ 5: { rows: newPortrait(1) }, 11: { rows: words(14, "W", 1) } }, { marks }));
  assert.deepEqual(own.pictures.map((p) => [p.image, p.firstFrame]), [["toby", at(5) - FIRED]]);
});

await check("the longest gap is the longest time between two frames", () => {
  const line = analyzeLine(recording({ ...speaking, 19: { t: at(18) + 90 } }));
  assert.equal(line.longestGap, 90);
});

const badge = (left) => el(16, 1, [left, 510, 30, 20], { kind: "paint" });
const withBadge = { base: [...baseRows(), badge(900)] };

await check("an element that moves 6 pixels in one frame with no motion running is a jump", () => {
  const record = recording({ ...speaking, 10: { rows: [badge(894)] } }, withBadge);
  record.nodes = { ...NODES, 16: "div.badge" };
  assert.deepEqual(analyzeLine(record).jumps, [{ frame: 11, at: at(10) - CLICK, distance: 6, x: -6, y: 0, element: "div.badge" }]);
});

await check("the same move under a transition of its own, or of an element that holds it, is no jump", () => {
  for (const mover of [16, 1]) {
    assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [badge(894)], moving: [[mover, 1]] } }, withBadge)).jumps, []);
    assert.deepEqual(analyzeLine(recording({ ...speaking, 9: { moving: [[mover, 1]] }, 10: { rows: [badge(894)] } }, withBadge)).jumps, [], "the transition's last step");
  }
  assert.equal(analyzeLine(recording({ ...speaking, 10: { rows: [badge(894)], moving: [[8, 1]] } }, withBadge)).jumps.length, 1, "a transition elsewhere");
});

await check("an element that moves and grows has moved by its nearer edge, and one that draws nothing has not jumped", () => {
  const grown = analyzeLine(recording({ ...speaking, 10: { rows: [el(16, 1, [903, 510, 40, 20], { kind: "paint" })] } }, withBadge));
  assert.deepEqual(grown.jumps.map((jump) => jump.distance), [3]);
  const empty = (left) => el(16, 1, [left, 510, 30, 20]);
  assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [empty(894)] } }, { base: [...baseRows(), empty(900)] })).jumps, []);
});

await check("a move of 2 pixels, a size change around a fixed middle or edge, and a hidden element are no jumps", () => {
  assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [badge(898)] } }, withBadge)).jumps, []);
  assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [frameRow(700)] } }, withBadge)).jumps, []);
  assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [el(16, 1, [900, 510, 90, 20], { kind: "paint" })] } }, withBadge)).jumps, []);
  const hidden = (left) => el(16, 1, [left, 510, 30, 20], { kind: "paint", opacity: 0 });
  assert.deepEqual(analyzeLine(recording({ ...speaking, 10: { rows: [hidden(800)] } }, { base: [...baseRows(), hidden(900)] })).jumps, []);
});

await check("what an element carries along is one jump with it", () => {
  const shifted = baseRows().filter(([id]) => [1, 2].includes(id)).map(([id, parent, left, top, ...rest]) => [id, parent, left + 10, top, ...rest]);
  const line = analyzeLine(recording({ ...speaking, 10: { rows: shifted } }));
  assert.deepEqual(line.jumps.map((jump) => [jump.element, jump.distance]), [["div.frame", 10]]);
});

await check("a line that never shows a letter fails, named or not by the page", () => {
  const hidden = { 4: speaking[4] };
  assert.match(analyzeLine(recording(hidden)).failure, /never showed a letter/);
  assert.match(analyzeLine(recording({}, { written: ["action"] })).failure, /never showed a letter/);
  assert.match(analyzeLine(recording({}, { written: [] }), { hasWords: true }).failure, /never showed a letter/);
  assert.equal(analyzeLine(recording({}, { written: ["speakername"] })).failure, undefined);
  assert.equal(failureOf(analyzeLine(recording(hidden)), 9, 12), "line main.sd:12: the line has words and never showed a letter");
});

await check("a click that fires no line, or that the page never saw, fails and names the line", () => {
  const early = MARKS.map(([name, t]) => [name, t - 500]);
  const none = analyzeLine(recording({}, { marks: early }));
  assert.equal(none.failure, "the click fired no line");
  assert.equal(failureOf(none, 9, 12), "line 12: the click fired no line");
  assert.equal(failureOf(none, 9), "the click after line 9: the click fired no line");
  assert.match(analyzeLine({ ...recording({}), click: null }).failure, /never reached/);
});

await check("a fixture click that fires another line than the listed one fails", () => {
  const line = analyzeLine(recording(speaking));
  assert.deepEqual(checkLine(line, null), line);
  assert.equal(checkLine(line, { line: 12, kind: "new speaker" }).failure, undefined);
  assert.equal(checkLine(line, { line: 12, kind: "new speaker" }).kind, "new speaker");
  assert.match(checkLine(line, { line: 13, kind: "new speaker" }).failure, /fired line 12, not line 13/);
});

await check("a line recorded from the fixture gives back its figures", () => {
  const record = JSON.parse(fs.readFileSync(path.join(LINE_TIMING_FIXTURE, "frames", "narration-after-speech.json"), "utf8"));
  const { readCost, ...line } = analyzeLine(record, { hasWords: true });
  assert.ok(readCost < 5);
  assert.deepEqual(line, {
    script: "main.sd",
    line: 130,
    followedBy: [],
    received: 36,
    ready: 62,
    fired: 157,
    firstChange: 126,
    pictures: [{ image: "ui_box:shape.action", target: null, element: "div.image", arrives: false, firstFrame: 319, faded: false }],
    firstLetter: 505,
    boxLastResize: 202,
    letterAfterBox: 304,
    longestGap: 17,
    jumps: [],
    sound: { running: true, delayMs: 48 },
  });
});

const reportOf = (over = {}) => {
  const result = { browser: 1, round: 1, firstTime: true, loadBefore: 4, ...analyzeLine(recording({ ...speaking, 5: { rows: newPortrait(1) }, 10: { rows: [badge(894)] } }, withBadge)) };
  const results = [result, { ...result, round: 2, firstTime: false, firstLetter: result.firstLetter + 10 }];
  return { slow: 1, results, runs: [{ browser: 1, quiet: { verdict: "quiet: CPU load 4%" }, environment: { gameView: "1280x720", refreshHz: 60 }, sound: { running: true, delayMs: 40 } }], failed: [], portraits: portraitFades(results), ...over };
};

await check("the report has a row for each line, the first time apart from later times, and names jumps, sound and fades", () => {
  const text = formatReport(reportOf());
  assert.equal(text.match(/^\| main\.sd:12 /gm).length, 2);
  assert.ok(text.indexOf("First time a browser plays the line") < text.indexOf("Later times"));
  assert.match(text, /New portraits: none of 2 passed through a partly faded frame/);
  assert.match(text, /Jumps: 2/);
  assert.match(text, /moved 6 px \(-6, 0\) in frame 11/);
  assert.match(text, /sound running, output delay 40 ms, so the page holds a line 60 ms/);
  assert.ok(!text.includes("slowed"));
  const report = reportOf();
  const followed = formatReport({ ...report, results: report.results.map((row) => ({ ...row, followedBy: ["main.sd:14"] })) });
  assert.ok(followed.includes("| main.sd:12, then main.sd:14 |"));
});

await check("a slowed run names its factor and the workers' full speed beside every table and line", () => {
  const text = formatReport(reportOf({ slow: 4, slowNote: slowNote(4) }));
  for (const line of text.split("\n").filter((l) => /^(First time|Later times|\| main\.sd)/.test(l))) assert.match(line, /page slowed 4x, workers at full speed/);
  assert.match(text, /cannot slow workers/);
});

await check("a spread is the median with the lowest and highest", () => {
  assert.equal(spread([5, 1, 3]), "3 (1–5)");
  assert.equal(spread([2, 2, null]), "2");
  assert.equal(spread([null]), "-");
});

await check("the arguments take cases, counts and a factor, and refuse what they cannot play", () => {
  assert.deepEqual(parseCases("3885:3,149:3"), [{ line: 3885, clicks: 3 }, { line: 149, clicks: 3 }]);
  for (const bad of ["3885", "0:3", "5:0", "5:3,", "a:b"]) assert.throws(() => parseCases(bad), /--cases takes/);
  const game = path.join(outside, "a-game");
  const options = parseLineTimingArgs(["--project", game, "--cases", "5:2", "--browsers", "3", "--repeat", "3", "--slow", "4", "--headless"]);
  assert.deepEqual([options.project, options.browsers, options.repeat, options.slow, options.headed], [game, 3, 3, 4, false]);
  assert.throws(() => parseLineTimingArgs(["--project", game]), /needs --cases/);
  assert.throws(() => parseLineTimingArgs(["--cases", "5:2"]), /needs --project/);
  assert.throws(() => parseLineTimingArgs(["--slow", "0.5"]), /at least 1/);
  assert.throws(() => parseLineTimingArgs(["--browsers", "0"]), /at least 1/);
  assert.throws(() => parseLineTimingArgs(["--fast"]), /unknown/);
});

await check("a game outside the repository leaves no evidence inside it", () => {
  const game = path.join(outside, "a-game");
  assert.throws(() => parseLineTimingArgs(["--project", game, "--cases", "5:2", "--out", path.join(root, "evidence")]), /outside the repository/);
  assert.equal(parseLineTimingArgs(["--project", game, "--cases", "5:2", "--out", path.join(outside, "evidence")]).project, game);
  assert.equal(parseLineTimingArgs(["--out", path.join(root, "evidence")]).out, path.join(root, "evidence"));
});

await check("the fixture's listed lines are the script's own", () => {
  const fixture = readFixture(LINE_TIMING_FIXTURE);
  const script = fs.readFileSync(path.join(LINE_TIMING_FIXTURE, "project", "main.sd"), "utf8").split(/\r?\n/);
  const near = (line) => script.slice(line - 1, line + 1).map((text) => text.trim());
  assert.equal(near(fixture.start)[0], "Follow me.");
  for (const { line, text } of fixture.lines) assert.ok(near(line).includes(text), `line ${line} is not at ${JSON.stringify(text)}`);
  assert.deepEqual(planCases({}, fixture), [{ line: fixture.start, clicks: 6, lines: fixture.lines }]);
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nline-timing: all checks passed");
