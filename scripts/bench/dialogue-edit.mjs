export const DIALOGUE_WORDS = ["imagine", "believe", "suppose", "realize"];

const WORD_CHARACTER = /[\p{L}\p{N}]/u;
const NOT_SPOKEN = /\[\[.*?\]\]|\(\(.*?\)\)|\{.*?\}|<[^>]*>/g;
const indentOf = (line) => /^\s*/.exec(line)[0].length;

export function dialogueSpot(text, line, word) {
  const lines = text.split(/\r?\n/);
  const lineText = lines[line - 1];
  if (lineText == null) throw new Error(`there is no line ${line}`);
  let cue = line - 1;
  while (cue >= 0 && lines[cue].trim() && indentOf(lines[cue]) >= indentOf(lineText)) cue--;
  if (!lines[cue]?.trim().endsWith(":") || /^\s*\([^(].*\)\s*$/.test(lineText)) throw new Error(`line ${line} is not a line of dialogue under a speaker's cue: ${JSON.stringify(lineText)}`);
  const unspoken = [...lineText.matchAll(NOT_SPOKEN)].map((m) => [m.index, m.index + m[0].length]);
  for (let start = lineText.indexOf(word); start >= 0; start = lineText.indexOf(word, start + 1)) {
    const end = start + word.length;
    if (WORD_CHARACTER.test(lineText[start - 1] ?? "") || WORD_CHARACTER.test(lineText[end] ?? "")) continue;
    if (unspoken.some(([from, to]) => start < to && end > from)) continue;
    return { line, start, word, lineText };
  }
  throw new Error(`"${word}" is not a spoken word on line ${line}: ${JSON.stringify(lineText)}`);
}

export function dialogueEditProblem(original, current, spot, typed) {
  const was = original.split("\n");
  const now = current.split("\n");
  if (now.length !== was.length) return `the edit left ${now.length} lines, not ${was.length}`;
  const elsewhere = now.findIndex((text, i) => i !== spot.line - 1 && text !== was[i]);
  if (elsewhere >= 0) return `the edit changed line ${elsewhere + 1}, not only line ${spot.line}`;
  const wanted = spot.lineText.slice(0, spot.start) + typed + spot.lineText.slice(spot.start + spot.word.length);
  const found = now[spot.line - 1];
  return found === wanted ? null : `line ${spot.line} reads ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`;
}

export function dialogueShown(stream) {
  const letters = [];
  const read = (value) => {
    if (!value || typeof value !== "object") return;
    if (typeof value.text === "string") letters.push(value.text);
    for (const child of Object.values(value)) read(child);
  };
  for (const m of stream.map((text) => JSON.parse(text))) if (m.method === "ui/batch" && m.params?.beat !== undefined) read(m.params);
  return letters.join("");
}

export function dialoguePaintProblem(stream, uri, spot, { typed, opening, suggestion }) {
  const shown = stream
    .map((text) => JSON.parse(text))
    .filter((m) => m.method === "game/previewed")
    .at(-1)?.params.location;
  const line = spot.line - 1;
  if (!shown || shown.uri !== uri || line < shown.range.start.line || line > shown.range.end.line) {
    return `the display landed on ${shown ? `${shown.uri} line ${shown.range.start.line + 1}` : "no line"}, not line ${spot.line}`;
  }
  const said = dialogueShown(stream);
  const before = /[\p{L}\p{N}' ]*$/u.exec(spot.lineText.slice(0, spot.start))[0].trimStart();
  const follows = /^[\p{L}\p{N}' .,?!]*/u.exec(spot.lineText.slice(spot.start + spot.word.length))[0];
  const after = follows.trimEnd();
  const wordEnds = (text) => !follows || Boolean(after) || !WORD_CHARACTER.test(text[0] ?? "");
  if (typed != null) return said.split(before + typed + after).slice(1).some(wordEnds) ? null : `the display does not show ${JSON.stringify(before + typed + after)}`;
  const at = said.indexOf(before);
  if (at < 0 || !said.includes(after, at + before.length)) return `the display shows ${JSON.stringify(said)}, without the text around the accepted suggestion`;
  if (said === opening) return `the display shows ${JSON.stringify(said)}, as it did before the suggestion was accepted`;
  return said === suggestion ? null : `the display shows ${JSON.stringify(said)}, not the suggestion's ${JSON.stringify(suggestion)}`;
}

export const FIXTURE_PORTRAIT = "portrait";

export function besideTarget(text) {
  if (text === FIXTURE_PORTRAIT) return text;
  const [, line, word] = /^([1-9]\d*):(\S+)$/.exec(text) ?? [];
  if (!line) throw new Error("--beside is <line>:<word>, the portrait swap's line of main.sd and the word on it, or portrait for the fixture's own");
  return { line: Number(line), word };
}

export const resolveBeside = (beside, target) => (beside === FIXTURE_PORTRAIT ? { line: target.line, word: target.word } : beside);
