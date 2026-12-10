import {
  directiveOwners,
  type DirectiveClause,
  type DirectiveReading,
} from "../compiler/utils/readDirective";
import { tagMarks } from "./shorthandTags";
import { LOOK_TAGS, readStoryTag, storyTagLevel, type StoryTag } from "./storyTags";
import { tagLook } from "./tagLooks";

import type {
  CarriedDirective,
  CarriedWith,
  ClauseValue,
  CompiledTag,
  DisplayCue,
  DisplayRun,
} from "../vm/DisplayRun";

export type { CarriedDirective, CarriedWith, ClauseValue, CompiledTag, DisplayCue, DisplayRun };

export type TextRun = Extract<DisplayRun, { text: string }>;

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const isTextRun = (run: DisplayRun): run is TextRun =>
  run.kind === "text" || run.kind === "raw" || run.kind === "value";

export function plainText(runs: readonly DisplayRun[]): string {
  let text = "";
  for (const run of runs) {
    if (isTextRun(run)) text += run.text;
  }
  return text;
}

export function hasContent(runs: readonly DisplayRun[]): boolean {
  return runs.some((run) => !isTextRun(run) || /\S/.test(run.text));
}

export function withoutDirectives(runs: readonly DisplayRun[]): DisplayRun[] {
  return runs.filter((run) => run.kind !== "directive");
}

export function sameRuns(a: readonly DisplayRun[], b: readonly DisplayRun[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

export function appendRun(runs: DisplayRun[], run: DisplayRun): void {
  if (isTextRun(run)) {
    if (!run.text) return;
    const last = runs.at(-1);
    if (last && last.kind === run.kind && run.kind !== "value") {
      runs[runs.length - 1] = { kind: run.kind, text: last.text + run.text };
      return;
    }
  }
  runs.push(run);
}

export function joinRuns(...parts: readonly (readonly DisplayRun[])[]): DisplayRun[] {
  const runs: DisplayRun[] = [];
  for (const part of parts) {
    for (const run of part) appendRun(runs, run);
  }
  return runs;
}

const mapRunText = (
  runs: readonly DisplayRun[],
  map: (text: string, run: TextRun) => string,
): DisplayRun[] => {
  const out: DisplayRun[] = [];
  for (const run of runs) {
    appendRun(out, isTextRun(run) ? { kind: run.kind, text: map(run.text, run) } : run);
  }
  return out;
};

export function trimRuns(
  runs: readonly DisplayRun[],
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): DisplayRun[] {
  const out = [...runs];
  if (start) {
    for (let i = 0; i < out.length; i += 1) {
      const run = out[i]!;
      if (run.kind === "tag") continue;
      if (!isTextRun(run)) break;
      const text = run.text.replace(/^\s+/, "");
      out[i] = { kind: run.kind, text };
      if (text) break;
    }
  }
  if (end) {
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const run = out[i]!;
      if (run.kind === "tag") continue;
      if (!isTextRun(run)) break;
      const text = run.text.replace(/\s+$/, "");
      out[i] = { kind: run.kind, text };
      if (text) break;
    }
  }
  return out.filter((run) => !isTextRun(run) || run.text);
}

export function trimmedCounts(
  runs: readonly DisplayRun[],
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): { lead: number; trail: number } {
  const count = (ordered: readonly DisplayRun[], edge: RegExp): number => {
    let trimmed = 0;
    for (const run of ordered) {
      if (run.kind === "tag") continue;
      if (!isTextRun(run)) break;
      const space = edge.exec(run.text)![0].length;
      trimmed += space;
      if (space < run.text.length) break;
    }
    return trimmed;
  };
  const lead = start ? count(runs, /^\s*/) : 0;
  const total = plainText(runs).length;
  const trail = end ? Math.min(total - lead, count([...runs].reverse(), /\s*$/)) : 0;
  return { lead, trail };
}

export function splitRunLines(runs: readonly DisplayRun[]): DisplayRun[][] {
  const lines: DisplayRun[][] = [[]];
  for (const run of runs) {
    if (!isTextRun(run) || !run.text.includes("\n")) {
      appendRun(lines.at(-1)!, run);
      continue;
    }
    const parts = run.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      appendRun(lines.at(-1)!, { kind: run.kind, text: part });
    });
  }
  return lines;
}

function withoutEscapes(text: string): string {
  let out = "";
  let escaped = false;
  for (const c of text) {
    if (escaped) {
      out += c;
      escaped = false;
    } else if (c === "\\") {
      escaped = true;
    } else {
      out += c;
    }
  }
  return out;
}

export function cleanRuns(
  runs: readonly DisplayRun[],
  processEscapes: boolean,
  collapseWhitespace: boolean,
): DisplayRun[] {
  const escaped = processEscapes
    ? mapRunText(runs, (text, run) => (run.kind === "raw" ? text : withoutEscapes(text)))
    : [...runs];
  if (!collapseWhitespace) return escaped;
  const out: DisplayRun[] = [];
  let spaced = false;
  let lineStart = true;
  const spaceBefore = () => {
    appendRun(out, { kind: "text", text: " " });
  };
  for (const run of escaped) {
    if (run.kind !== "text" && run.kind !== "value") {
      if (run.kind === "raw" && !run.text) continue;
      if (spaced && !lineStart) spaceBefore();
      spaced = false;
      appendRun(out, run);
      lineStart = run.kind === "raw" && run.text.endsWith("\n");
      continue;
    }
    let text = "";
    for (const c of run.text) {
      if (c === " " || c === "\t") {
        spaced = true;
        continue;
      }
      if (spaced && c !== "\n" && !lineStart) {
        if (text) text += " ";
        else spaceBefore();
      }
      spaced = false;
      text += c;
      lineStart = c === "\n";
    }
    appendRun(out, { kind: run.kind, text });
  }
  return out;
}

const tagValue = (tag: StoryTag): number | undefined => {
  const argument = tag.argument;
  if (tag.name === "speed") return numberOr(argument, 1);
  if (tag.name === "pitch" || tag.name === "p") return numberOr(argument, 0);
  if (tag.name === "wait" || tag.name === "w") return argument ? numberOr(argument, 0) : undefined;
  return undefined;
};

const numberOr = (written: string | undefined, fallback: number): number => {
  const value = Number(written);
  return Number.isNaN(value) ? fallback : value;
};

export function compileTag(content: string): CompiledTag | undefined {
  const tag = readStoryTag(content);
  if (!tag.known) return undefined;
  if (tag.closes) return { name: tag.name, closes: true };
  const level = storyTagLevel(tag)?.level;
  const value = tagValue(tag);
  const looks = LOOK_TAGS.includes(tag.name) && tag.name !== "br";
  const look = looks ? tagLook(tag.name, level === undefined ? (tag.argument ?? "") : "") : undefined;
  return {
    name: tag.name,
    ...(tag.argument !== undefined ? { argument: tag.argument } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(look ? { look } : {}),
  };
}

export function writtenTag(tag: CompiledTag): string {
  if (tag.closes) return `</${tag.name}>`;
  return tag.argument !== undefined ? `<${tag.name}=${tag.argument}>` : `<${tag.name}>`;
}

export function shorthandTag(tag: CompiledTag, open: string[]): string {
  if (tag.closes) {
    const index = open.findLastIndex((entry) => entry.startsWith(`${tag.name}\u0000`));
    const marks = index >= 0 ? open.splice(index, 1)[0]!.slice(tag.name.length + 1) : "";
    return marks || writtenTag(tag);
  }
  const marks = tagMarks(tag.argument !== undefined ? `${tag.name}=${tag.argument}` : tag.name)?.marks ?? "";
  open.push(`${tag.name}\u0000${marks}`);
  return marks || writtenTag(tag);
}

const writtenRaw = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${text}${fence}`;
};

export function writtenRuns(runs: readonly DisplayRun[]): string {
  let text = "";
  for (const run of runs) {
    if (run.kind === "raw") text += writtenRaw(run.text);
    else if (isTextRun(run)) text += run.text;
    else if (run.kind === "tag") text += writtenTag(run.tag);
  }
  return text;
}

export function shorthandRuns(runs: readonly DisplayRun[]): string {
  const open: string[] = [];
  let text = "";
  for (const run of runs) {
    if (isTextRun(run)) text += run.text;
    else if (run.kind === "tag") text += shorthandTag(run.tag, open);
  }
  return text;
}

const MILLISECONDS = /((?:\d*[.])?\d+)ms/;
const SECONDS = /((?:\d*[.])?\d+)s/;

export function timeValue(written: string | undefined): number | undefined {
  if (written === undefined) return undefined;
  const number = Number(written);
  if (!Number.isNaN(number)) return number;
  const ms = written.match(MILLISECONDS);
  if (ms && !Number.isNaN(Number(ms[1]))) return Number(ms[1]) / 1000;
  const s = written.match(SECONDS);
  if (s && !Number.isNaN(Number(s[1]))) return Number(s[1]);
  return undefined;
}

function clauseValues(
  clauses: readonly DirectiveClause<{ text: string }>[],
): Record<string, ClauseValue> {
  const values: Record<string, ClauseValue> = {};
  for (const { word, takesValue, value } of clauses) {
    const key = word.text;
    const converted = !takesValue
      ? true
      : key === "after" || key === "over"
        ? timeValue(value?.text)
        : key === "to"
          ? numberValue(value?.text)
          : value?.text;
    if (converted === undefined) delete values[key];
    else values[key] = converted;
  }
  return values;
}

const numberValue = (written: string | undefined): number | undefined => {
  const value = Number(written);
  return Number.isNaN(value) ? undefined : value;
};

export function carryDirective(reading: DirectiveReading): CarriedDirective {
  const kind = reading.kind;
  const owners = directiveOwners(kind, reading.clauses);
  const clauses = clauseValues(owners.line);
  if (kind === "image") {
    const framing = reading.clauses.findLast((clause) => clause.word.text === "to");
    if (framing?.value) clauses["to"] = framing.value.text;
    else if (framing) delete clauses["to"];
  }
  const withs = owners.withs.flatMap((entry): CarriedWith[] =>
    entry.name ? [{ name: entry.name.text, clauses: clauseValues(entry.clauses) }] : [],
  );
  const navigates = kind === "layout" && reading.destination !== undefined;
  return {
    kind,
    ...(reading.control ? { control: reading.control.text } : {}),
    ...(reading.target ? { target: reading.target.text } : {}),
    assets: navigates
      ? [reading.destination!.text]
      : reading.names.map((name) => name.text),
    clauses,
    ...(withs.length > 0 ? { with: withs } : {}),
  };
}
