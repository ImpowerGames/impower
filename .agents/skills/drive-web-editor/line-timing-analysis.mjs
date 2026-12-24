export const JUMP_PX = 2;
export const FADE_LOW = 0.05;
export const FADE_HIGH = 0.95;
export const HOLD_LEAD_MS = 20;
export const SPEAKER_TARGETS = ["speakername", "speakerparen"];

const SAME_MOVE_PX = 1;
const SIZE_PX = 0.5;

const element = ([id, parent, left, top, width, height, opacity, seen, kind, content, target]) => ({ id, parent, left, top, width, height, opacity, seen: Boolean(seen), kind, content, target });

export function statesOf({ base, frames }) {
  const states = [{ t: base.t, raf: base.raf, elements: new Map(base.rows.map((row) => [row[0], element(row)])), moving: new Map(base.moving.map(([id]) => [id, 0])) }];
  for (const frame of frames) {
    const elements = new Map(states[states.length - 1].elements);
    for (const id of frame.gone ?? []) elements.delete(id);
    for (const row of frame.rows) elements.set(row[0], element(row));
    states.push({ t: frame.t, raf: frame.raf, elements, moving: new Map(frame.moving) });
  }
  return states;
}

function* holders(state, id) {
  for (let el = state.elements.get(id); el; el = state.elements.get(el.parent)) yield el;
}

function motionOn(state, id) {
  let found = null;
  for (const el of holders(state, id)) {
    const motion = state.moving.get(el.id);
    if (motion === 1) return "line";
    if (motion === 0) found = "standing";
  }
  return found;
}

const targetOf = (state, id) => {
  for (const el of holders(state, id)) if (el.target) return el;
  return null;
};

const isWords = (state, el) => el.kind === "letter" && !SPEAKER_TARGETS.includes(targetOf(state, el.id)?.target);

const drawnOn = (el) => Boolean(el?.seen && el.kind);

function changed(before, after, id) {
  const a = before.elements.get(id);
  const b = after.elements.get(id);
  if (drawnOn(a) !== drawnOn(b)) return true;
  if (!drawnOn(a)) return false;
  if (a.content !== b.content) return true;
  const looks = a.left !== b.left || a.top !== b.top || a.width !== b.width || a.height !== b.height || a.opacity !== b.opacity;
  if (!looks) return false;
  const motions = [motionOn(before, id), motionOn(after, id)];
  return motions.includes("line") || !motions.includes("standing");
}

const firstVisibleChange = (states) => states.find((state, i) => i > 0 && [...new Set([...states[i - 1].elements.keys(), ...state.elements.keys()])].some((id) => changed(states[i - 1], state, id)));

function newLetterIn(base, state) {
  for (const el of state.elements.values()) {
    if (!el.seen || el.opacity <= FADE_LOW || !isWords(state, el)) continue;
    const was = base.elements.get(el.id);
    if (!was?.seen || was.content !== el.content) return el;
  }
  return null;
}

function picturesIn(state) {
  const found = new Map();
  for (const el of state.elements.values()) {
    if (el.kind !== "picture" || !el.seen || !el.content) continue;
    const holder = targetOf(state, el.id) ?? state.elements.get(el.parent) ?? el;
    const key = `${holder.id} ${el.content}`;
    const known = found.get(key);
    if (!known || known.opacity < el.opacity) found.set(key, { image: el.content, target: holder.target, holder: holder.id, opacity: el.opacity });
  }
  return found;
}

const drawingOf = (image) => image.split(/[:@]/)[0];

function newPictures(states, fired, nodes) {
  const before = picturesIn(states[0]);
  const drawings = new Set([...before.values()].map(({ image, target }) => `${target} ${drawingOf(image)}`));
  const paths = new Map();
  for (const state of states.slice(1)) {
    for (const [key, picture] of picturesIn(state)) {
      if (before.has(key)) continue;
      if (!paths.has(key)) paths.set(key, { ...picture, firstAt: state.t, opacities: [] });
      paths.get(key).opacities.push(picture.opacity);
    }
  }
  return [...paths.values()].map(({ image, target, holder, firstAt, opacities }) => {
    const settled = opacities.reduce((most, opacity) => Math.max(most, opacity), 0);
    const arrival = opacities.slice(0, opacities.indexOf(settled));
    return { image, target: target || null, element: nodes[holder] ?? null, arrives: !drawings.has(`${target} ${drawingOf(image)}`), firstFrame: Math.round(firstAt - fired), faded: arrival.some((opacity) => opacity > FADE_LOW && opacity < FADE_HIGH) };
  });
}

function lastSizeChange(states, letterState, letter) {
  const around = [];
  let inside = Boolean(targetOf(letterState, letter.id));
  for (const el of holders(letterState, letter.id)) {
    if (!inside && el.id !== letter.id) around.push(el.id);
    if (el.target) inside = false;
  }
  let last = null;
  for (let i = 1; i < states.length; i++) {
    for (const id of around) {
      const a = states[i - 1].elements.get(id);
      const b = states[i].elements.get(id);
      if (a && b && (Math.abs(a.width - b.width) > SIZE_PX || Math.abs(a.height - b.height) > SIZE_PX)) last = states[i].t;
    }
  }
  return last;
}

const along = (near, far) => (Math.sign(near) === Math.sign(far) ? Math.sign(near) * Math.min(Math.abs(near), Math.abs(far)) : 0);

function moveOf(a, b) {
  const x = along(b.left - a.left, b.left + b.width - a.left - a.width);
  const y = along(b.top - a.top, b.top + b.height - a.top - a.height);
  return { x, y, distance: Math.hypot(x, y) };
}

const holdsDrawing = (state) => {
  const held = new Set();
  for (const el of state.elements.values()) if (drawnOn(el)) for (const holder of holders(state, el.id)) held.add(holder.id);
  return held;
};

export function jumpsIn(states, nodes, click) {
  const jumps = [];
  for (let i = 1; i < states.length; i++) {
    const before = states[i - 1];
    const after = states[i];
    const moved = new Map();
    for (const [id, b] of after.elements) {
      const a = before.elements.get(id);
      if (!a?.seen || !b.seen) continue;
      const move = moveOf(a, b);
      if (move.distance > JUMP_PX && !motionOn(before, id) && !motionOn(after, id)) moved.set(id, move);
    }
    if (!moved.size) continue;
    const drawn = [holdsDrawing(before), holdsDrawing(after)];
    for (const id of moved.keys()) if (!drawn.every((held) => held.has(id))) moved.delete(id);
    for (const [id, move] of moved) {
      const carried = [...holders(after, after.elements.get(id).parent)].some(({ id: holder }) => {
        const with_ = moved.get(holder);
        return with_ && Math.hypot(with_.x - move.x, with_.y - move.y) <= SAME_MOVE_PX;
      });
      if (!carried) jumps.push({ frame: i, at: Math.round(after.t - click), distance: Math.round(move.distance * 10) / 10, x: Math.round(move.x * 10) / 10, y: Math.round(move.y * 10) / 10, element: nodes[id] ?? String(id) });
    }
  }
  return jumps;
}

const lineOf = (name) => {
  const [, script, line] = name.match(/^batch fired (.+):(\d+) #\d+$/) ?? [];
  return line ? { script, line: Number(line) } : null;
};

const nameOf = (result) => `${result.script}:${result.line}`;

export function analyzeLine(record, { hasWords = false } = {}) {
  const { click, base, frames, marks, nodes = {}, written = [], sound = null } = record;
  if (click == null) return { failure: "the click never reached the page" };
  if (!base || !frames.length) return { failure: "the page drew no frame around the click" };
  const fires = marks.filter(([name, at]) => at >= click && lineOf(name)).sort((a, b) => a[1] - b[1]);
  if (!fires.length) return { failure: "the click fired no line" };
  const [firedName, firedAt] = fires[0];
  const label = firedName.slice("batch fired ".length);
  const from = (origin, at) => (at == null ? null : Math.round(at - origin));
  const mark = (step) => marks.find(([name]) => name === `batch ${step} ${label}`)?.[1];
  const states = statesOf(record);
  const following = fires.slice(1);
  const own = following.length ? states.filter((state, i) => i === 0 || state.t < following[0][1]) : states;
  const letterState = own.find((state, i) => i > 0 && newLetterIn(states[0], state));
  const letter = letterState && newLetterIn(states[0], letterState);
  const boxAt = letter ? lastSizeChange(own, letterState, letter) : null;
  const wrote = (!following.length && written.some((target) => !SPEAKER_TARGETS.includes(target))) || own.some((state) => [...state.elements.values()].some((el) => isWords(state, el) && states[0].elements.get(el.id)?.content !== el.content));
  const costs = frames.map((frame) => frame.cost ?? 0).sort((a, b) => a - b);
  const result = {
    ...lineOf(firedName),
    followedBy: following.map(([name]) => nameOf(lineOf(name))),
    received: from(click, mark("received")),
    ready: from(click, mark("ready")),
    fired: from(click, firedAt),
    firstChange: from(click, firstVisibleChange(own)?.t),
    pictures: newPictures(own, firedAt, nodes),
    firstLetter: from(firedAt, letterState?.t),
    boxLastResize: from(firedAt, boxAt),
    letterAfterBox: boxAt == null ? null : Math.round(letterState.t - boxAt),
    longestGap: Math.round(Math.max(...states.slice(1).map((state, i) => state.raf - states[i].raf))),
    jumps: jumpsIn(states, nodes, click),
    sound,
    readCost: Math.round(costs[Math.floor(costs.length / 2)] * 10) / 10,
  };
  if ((wrote || hasWords) && !letterState) result.failure = "the line has words and never showed a letter";
  return result;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

export function spread(values) {
  const known = values.filter((value) => value != null);
  if (!known.length) return "-";
  const low = Math.min(...known);
  const high = Math.max(...known);
  return low === high ? String(low) : `${median(known)} (${low}–${high})`;
}

const FIGURES = [
  ["received", "click to received"],
  ["ready", "click to ready"],
  ["fired", "click to fired"],
  ["firstChange", "click to first change"],
  ["firstLetter", "fired to first letter"],
  ["boxLastResize", "fired to box's last resize"],
  ["letterAfterBox", "box's last resize to first letter"],
  ["longestGap", "longest frame gap"],
];

function pictureCell(rows) {
  const groups = Map.groupBy(rows.flatMap((row) => row.pictures), (picture) => `${picture.image}${picture.target ? ` in ${picture.target}` : ""}${picture.arrives ? "" : " (another look)"}`);
  return [...groups].map(([name, seen]) => `${name} ${spread(seen.map((p) => p.firstFrame))}, faded in ${seen.filter((p) => p.faded).length} of ${seen.length}`).join("; ") || "-";
}

const soundCell = (rows) => {
  const running = rows.filter((row) => row.sound?.running).length;
  return `${spread(rows.map((row) => row.sound?.delayMs))}, ${running === rows.length ? "running" : running ? `running in ${running} of ${rows.length}` : "not running"}`;
};

function table(title, rows, factor) {
  const headers = [...FIGURES.map(([, label]) => label), "new pictures, from fired", "jumps", "load before, %", "sound delay"];
  const lines = [...Map.groupBy(rows, nameOf)].map(([name, seen]) => {
    const jumps = seen.reduce((sum, row) => sum + row.jumps.length, 0);
    const then = [...new Set(seen.flatMap((row) => row.followedBy))];
    return [`${name}${seen[0].kind ? ` ${seen[0].kind}` : ""}${then.length ? `, then ${then.join(", ")}` : ""}${factor}`, ...FIGURES.map(([key]) => spread(seen.map((row) => row[key]))), pictureCell(seen), String(jumps), spread(seen.map((row) => row.loadBefore)), soundCell(seen)];
  });
  return [title, "", `| line | ${headers.join(" | ")} |`, `|---|${headers.map(() => "---").join("|")}|`, ...lines.map((cells) => `| ${cells.join(" | ")} |`)].join("\n");
}

export function portraitFades(results) {
  const portraits = results.filter((row) => !row.failure).flatMap((row) => row.pictures.filter((picture) => picture.target === "portrait" && picture.arrives));
  return { shown: portraits.length, faded: portraits.filter((picture) => picture.faded).length };
}

export function formatReport(report) {
  const good = report.results.filter((row) => !row.failure);
  const slowed = report.slow > 1;
  const factor = slowed ? ` (page slowed ${report.slow}x, workers at full speed)` : "";
  const first = good.filter((row) => row.firstTime);
  const later = good.filter((row) => !row.firstTime);
  const { shown, faded } = report.portraits;
  const jumps = good.flatMap((row) => row.jumps.map((jump) => `  ${nameOf(row)} browser ${row.browser} round ${row.round}: ${jump.element} moved ${jump.distance} px (${jump.x}, ${jump.y}) in frame ${jump.frame}, ${jump.at} ms after the click`));
  const out = [];
  out.push(`Times are in ms, as median (lowest–highest)${factor}. Each is read from the first frame that draws it.`);
  if (first.length) out.push(table(`First time a browser plays the line${factor}`, first, factor));
  if (later.length) out.push(table(`Later times${factor}`, later, factor));
  out.push(
    !shown
      ? "New portraits: none was shown."
      : faded === 0
        ? `New portraits: none of ${shown} passed through a partly faded frame.`
        : `New portraits: ${faded} of ${shown} passed through a partly faded frame.`,
  );
  out.push(jumps.length ? [`Jumps: ${jumps.length}`, ...jumps].join("\n") : "Jumps: none");
  if (slowed) out.push(`Slowed: ${report.slowNote}`);
  for (const run of report.runs) {
    const { environment: env, sound } = run;
    out.push(
      `Browser ${run.browser}: ${run.quiet?.verdict ?? "load not read"}; game view ${env?.gameView ?? "?"} at ${env?.refreshHz ?? "?"} Hz; ${sound ? `sound ${sound.running ? "running" : "not running"}, output delay ${sound.delayMs ?? "?"} ms, so the page holds a line ${sound.running ? Math.round(sound.delayMs + HOLD_LEAD_MS) : HOLD_LEAD_MS} ms` : "sound not read"}`,
    );
  }
  const failed = [...report.failed];
  if (failed.length) out.push([`FAILED: ${failed.length}`, ...failed.map((reason) => `  ${reason}`)].join("\n"));
  return out.join("\n\n");
}
