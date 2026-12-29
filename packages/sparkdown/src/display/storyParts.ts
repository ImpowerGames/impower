import {
  directiveOwners,
  type DirectiveClause,
  type DirectiveReading,
} from "../compiler/syntax/directives";
import { tagMarks } from "./shorthandTags";
import {
  LOOK_TAGS,
  parseStoryTag,
  readStoryTag,
  storyTagLevel,
  type EffectNameLookup,
  type StoryTag,
} from "./storyTags";
import { tagClass, tagLook } from "./tagLooks";

import type {
  CompiledDirective,
  CompiledWith,
  ClauseValue,
  CompiledTag,
  StoryCue,
  StoryPart,
  StoryText,
} from "../vm/StoryPart";

export type { CompiledDirective, CompiledWith, ClauseValue, CompiledTag, StoryCue, StoryPart, StoryText };

export type SourcePart = { readonly kind: "source"; readonly text: string };

export type EscapePart = { readonly kind: "escape" };

export interface WrittenMark {
  readonly text: string;
  readonly before: string;
  readonly after: string;
}

export type MarkedTagPart = Extract<StoryPart, { kind: "tag" }> & { readonly mark?: WrittenMark };

export type PrintedPart = StoryPart | MarkedTagPart | SourcePart | EscapePart;

export type TextPart = Extract<PrintedPart, { text: string }>;

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const isTextPart = <P extends PrintedPart>(part: P): part is Extract<P, TextPart> =>
  part.kind === "text" || part.kind === "raw" || part.kind === "source";

export const valuePart = (text: string): Extract<StoryPart, { kind: "text" }> => ({ kind: "text", text: text.replaceAll("\\", "\\\\") });

export function plainText(parts: readonly PrintedPart[]): string {
  let text = "";
  for (const part of parts) {
    if (isTextPart(part)) text += part.text;
    else if (
      part.kind === "directive" &&
      part.directive.kind === "text" &&
      part.directive.inline &&
      part.directive.text
    ) {
      const inner = plainText(part.directive.text);
      if (inner.trim()) text += `(${inner})`;
    }
  }
  return text;
}

export const STORY_TEXT_KEY = "$parts";

export interface StoryTextData {
  readonly [STORY_TEXT_KEY]: StoryText;
}

export const storyTextData = (parts: StoryText): StoryTextData => ({ [STORY_TEXT_KEY]: parts });

export function storyTextOf(value: unknown): StoryText | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== STORY_TEXT_KEY) return undefined;
  const parts = (value as Record<string, unknown>)[STORY_TEXT_KEY];
  return Array.isArray(parts) ? canonicalParts(parts) : undefined;
}

export function storyTextValueOf(value: unknown): StoryText | undefined {
  if (Array.isArray(value)) return value.length > 0 ? canonicalParts(value) : undefined;
  return storyTextOf(value);
}

export function canonicalParts(values: readonly unknown[]): StoryPart[] | undefined {
  const parts: StoryPart[] = [];
  for (const value of values) {
    const part = canonicalPart(value);
    if (!part) return undefined;
    parts.push(part);
  }
  return parts;
}

const withoutUnknownDirectives = (values: readonly unknown[]): unknown[] =>
  values.flatMap((value) => {
    const directive = isRecord(value) && value["kind"] === "directive" ? value["directive"] : undefined;
    if (!isRecord(directive) || typeof directive["kind"] !== "string") return [value];
    if (!DIRECTIVE_KINDS.has(directive["kind"])) return [];
    const text = directive["text"];
    return Array.isArray(text)
      ? [{ kind: "directive", directive: { ...directive, text: withoutUnknownDirectives(text) } }]
      : [value];
  });

export const savedStoryText = (values: readonly unknown[]): StoryPart[] | undefined =>
  canonicalParts(withoutUnknownDirectives(values));

function canonicalPart(value: unknown): StoryPart | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value["kind"];
  if (kind === "text" || kind === "raw") {
    return typeof value["text"] === "string" ? { kind, text: value["text"] } : undefined;
  }
  if (kind === "tag") {
    const tag = canonicalTag(value["tag"]);
    return tag ? { kind, tag } : undefined;
  }
  if (kind === "directive") {
    const directive = canonicalDirective(value["directive"]);
    return directive ? { kind, directive } : undefined;
  }
  return undefined;
}

export function shownText(parts: StoryText): string {
  let text = "";
  for (const part of parts) {
    if (part.kind === "raw") text += part.text;
    else if (part.kind === "text") text += withoutEscapes(part.text);
    else if (
      part.kind === "directive" &&
      part.directive.kind === "text" &&
      part.directive.inline &&
      part.directive.text
    ) {
      const inner = shownText(part.directive.text);
      if (inner.trim()) text += `(${inner})`;
    }
  }
  return text;
}

export function hasContent(parts: StoryText): boolean {
  return parts.some((part) => !isTextPart(part) || /\S/.test(part.text));
}

export function withoutDirectives(parts: StoryText): StoryPart[] {
  const out: StoryPart[] = [];
  let removed = false;
  for (const part of parts) {
    if (part.kind === "directive") {
      removed = true;
      continue;
    }
    appendPart(out, removed && part.kind === "text" ? { kind: "text", text: part.text.replace(/^[ \t]+/, "") } : part);
    removed = false;
  }
  return out;
}

export function sameParts(a: StoryText, b: StoryText): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

const shownParts = (parts: StoryText): StoryPart[] => {
  const shown: StoryPart[] = [];
  for (const part of parts) {
    appendPart(shown, isTextPart(part) ? { kind: "text", text: part.kind === "raw" ? part.text : withoutEscapes(part.text) } : part);
  }
  return shown;
};

export function sameShownParts(a: StoryText, b: StoryText): boolean {
  return sameParts(shownParts(a), shownParts(b));
}

const withText = <P extends PrintedPart>(part: Extract<P, TextPart>, text: string): P =>
  ({ kind: part.kind, text }) as P;

export function appendPart<P extends PrintedPart>(parts: P[], part: P): void {
  if (isTextPart(part)) {
    if (!part.text) return;
    const last = parts.at(-1);
    if (last && isTextPart(last) && last.kind === part.kind) {
      parts[parts.length - 1] = withText<P>(part, last.text + part.text);
      return;
    }
  }
  parts.push(part);
}

export function joinParts<P extends PrintedPart>(...texts: readonly (readonly P[])[]): P[] {
  const parts: P[] = [];
  for (const text of texts) {
    for (const part of text) appendPart(parts, part);
  }
  return parts;
}

const mapPartText = (
  parts: StoryText,
  map: (text: string, part: TextPart) => string,
): StoryPart[] => {
  const out: StoryPart[] = [];
  for (const part of parts) {
    if (isTextPart(part)) {
      appendPart(out, { kind: part.kind, text: map(part.text, part) });
    } else if (part.kind === "directive" && part.directive.text) {
      appendPart(out, {
        kind: "directive",
        directive: { ...part.directive, text: mapPartText(part.directive.text, map) },
      });
    } else {
      appendPart(out, part);
    }
  }
  return out;
};

export function trimParts<P extends PrintedPart>(
  parts: readonly P[],
  {
    start = true,
    end = true,
    throughDirectives = false,
  }: { start?: boolean; end?: boolean; throughDirectives?: boolean } = {},
): P[] {
  const out = [...parts];
  const passes = (part: P) => part.kind === "tag" || part.kind === "escape" || (throughDirectives && part.kind === "directive");
  if (start) {
    for (let i = 0; i < out.length; i += 1) {
      const part = out[i]!;
      if (passes(part)) continue;
      if (!isTextPart(part) || part.kind === "raw") break;
      const text = part.text.replace(/^\s+/, "");
      out[i] = withText<P>(part, text);
      if (text) break;
    }
  }
  if (end) {
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const part = out[i]!;
      if (passes(part)) continue;
      if (!isTextPart(part) || part.kind === "raw") break;
      const text = part.text.replace(/\s+$/, "");
      out[i] = withText<P>(part, text);
      if (text) break;
    }
  }
  return out.filter((part) => !isTextPart(part) || part.text);
}

export function trimmedCounts(
  parts: readonly PrintedPart[],
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): { lead: number; trail: number } {
  const count = (ordered: readonly PrintedPart[], edge: RegExp): number => {
    let trimmed = 0;
    for (const part of ordered) {
      if (part.kind === "tag" || part.kind === "escape") continue;
      if (!isTextPart(part) || part.kind === "raw") break;
      const space = edge.exec(part.text)![0].length;
      trimmed += space;
      if (space < part.text.length) break;
    }
    return trimmed;
  };
  const lead = start ? count(parts, /^\s*/) : 0;
  const total = plainText(parts).length;
  const trail = end ? Math.min(total - lead, count([...parts].reverse(), /\s*$/)) : 0;
  return { lead, trail };
}

export function splitPartLines<P extends PrintedPart>(parts: readonly P[]): P[][] {
  const lines: P[][] = [[]];
  for (const part of parts) {
    if (!isTextPart(part) || !part.text.includes("\n")) {
      appendPart(lines.at(-1)!, part);
      continue;
    }
    const pieces = part.text.split("\n");
    pieces.forEach((piece, index) => {
      if (index > 0) lines.push([]);
      appendPart(lines.at(-1)!, withText<P>(part, piece));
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

export function cleanParts(
  parts: StoryText,
  processEscapes: boolean,
  collapseWhitespace: boolean,
): StoryPart[] {
  const escaped = processEscapes
    ? mapPartText(parts, (text, part) => (part.kind === "raw" ? text : withoutEscapes(text)))
    : [...parts];
  if (!collapseWhitespace) return escaped;
  const out: StoryPart[] = [];
  let spaced = false;
  let lineStart = true;
  const spaceBefore = () => {
    appendPart(out, { kind: "text", text: " " });
  };
  for (const part of escaped) {
    if (part.kind !== "text") {
      if (part.kind === "raw" && !part.text) continue;
      if (spaced && !lineStart) spaceBefore();
      spaced = false;
      appendPart(
        out,
        part.kind === "directive" && part.directive.text
          ? {
              kind: "directive",
              directive: {
                ...part.directive,
                text: cleanParts(part.directive.text, false, collapseWhitespace),
              },
            }
          : part,
      );
      lineStart = part.kind === "raw" && part.text.endsWith("\n");
      continue;
    }
    let text = "";
    for (const c of part.text) {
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
    appendPart(out, { kind: part.kind, text });
  }
  return out;
}

const tagValue = (tag: StoryTag): number | undefined => {
  const argument = tag.argument;
  if (tag.name === "speed") return numberOr(argument, 1);
  if (tag.name === "pitch" || tag.name === "p") return numberOr(argument, 0);
  if (tag.name === "pitch*") return argument ? numberOr(argument, 1) : 1;
  if (tag.name === "wait" || tag.name === "w") return argument ? numberOr(argument, 0) : undefined;
  return undefined;
};

const numberOr = (written: string | undefined, fallback: number): number => {
  const value = Number(written);
  return Number.isFinite(value) ? value : fallback;
};

export function compileTag(
  content: string,
  effectNames?: EffectNameLookup,
): CompiledTag | undefined {
  const tag = readStoryTag(content, effectNames);
  if (!tag.known) return undefined;
  if (tag.closes) return { name: tag.name, closes: true };
  const level = storyTagLevel(tag)?.level;
  const value = tagValue(tag);
  const looks = !tag.effect && LOOK_TAGS.includes(tag.name) && tag.name !== "br";
  const className = looks ? tagClass(tag.name) : undefined;
  const look =
    looks && !className
      ? tagLook(tag.name, level === undefined ? (tag.argument ?? "") : "")
      : undefined;
  return {
    name: tag.name,
    ...(tag.argument !== undefined ? { argument: tag.argument } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(className !== undefined ? { className } : {}),
    ...(look && Object.keys(look).length > 0 ? { look } : {}),
  };
}

export function compileCandidateTag(content: string): CompiledTag | undefined {
  const parsed = parseStoryTag(content);
  if (!parsed) return undefined;
  if (parsed.closes) return { name: parsed.name, closes: true };
  return {
    name: parsed.name,
    ...(parsed.argument !== undefined ? { argument: parsed.argument } : {}),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const recordOf = (value: unknown): Record<string, unknown> | undefined =>
  isRecord(value) ? value : Array.isArray(value) && value.length === 0 ? {} : undefined;

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const DIRECTIVE_KINDS: ReadonlySet<unknown> = new Set(["image", "layout", "load", "cutscene", "audio", "text"]);

export function canonicalTag(value: unknown): CompiledTag | undefined {
  if (!isRecord(value) || typeof value["name"] !== "string") return undefined;
  const name = value["name"];
  if (value["closes"] !== undefined) return value["closes"] === true ? { name, closes: true } : undefined;
  const { argument, level, value: number, className } = value;
  const look = value["look"] === undefined ? undefined : recordOf(value["look"]);
  if (argument !== undefined && typeof argument !== "string") return undefined;
  if (level !== undefined && !isFiniteNumber(level)) return undefined;
  if (number !== undefined && !isFiniteNumber(number)) return undefined;
  if (className !== undefined && typeof className !== "string") return undefined;
  if (value["look"] !== undefined && !(look && Object.values(look).every((entry) => typeof entry === "string"))) {
    return undefined;
  }
  return {
    name,
    ...(argument !== undefined ? { argument } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(number !== undefined ? { value: number } : {}),
    ...(className !== undefined ? { className } : {}),
    ...(look !== undefined ? { look: Object.fromEntries(Object.entries(look as Record<string, string>)) } : {}),
  };
}

const canonicalClauses = (value: unknown): Record<string, ClauseValue> | undefined => {
  const record = recordOf(value);
  if (!record) return undefined;
  const entries = Object.entries(record);
  return entries.every(([, entry]) => typeof entry === "string" || entry === true || isFiniteNumber(entry))
    ? Object.fromEntries(entries as [string, ClauseValue][])
    : undefined;
};

const canonicalNames = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((name) => typeof name === "string") ? [...value] : undefined;

const canonicalPath = (value: unknown): Pick<CompiledDirective, "to"> | undefined => {
  if (value === undefined) return {};
  const to = canonicalNames(value);
  return to && { to };
};

export function canonicalDirective(value: unknown): CompiledDirective | undefined {
  if (!isRecord(value) || !DIRECTIVE_KINDS.has(value["kind"])) return undefined;
  const { control, target } = value;
  if (control !== undefined && typeof control !== "string") return undefined;
  if (target !== undefined && typeof target !== "string") return undefined;
  const assets = canonicalNames(value["assets"]);
  const path = canonicalPath(value["to"]);
  if (!assets || !path) return undefined;
  const clauses = canonicalClauses(value["clauses"]);
  if (!clauses) return undefined;
  let withs: CompiledWith[] | undefined;
  if (value["with"] !== undefined) {
    if (!Array.isArray(value["with"]) || value["with"].length === 0) return undefined;
    withs = [];
    for (const entry of value["with"]) {
      const entryClauses = isRecord(entry) ? canonicalClauses(entry["clauses"]) : undefined;
      if (!isRecord(entry) || typeof entry["name"] !== "string" || !entryClauses) return undefined;
      withs.push({ name: entry["name"], clauses: entryClauses });
    }
  }
  let text: StoryPart[] | undefined;
  if (value["text"] !== undefined) {
    if (!Array.isArray(value["text"])) return undefined;
    text = canonicalParts(value["text"]);
    if (!text) return undefined;
  }
  const inline = value["inline"];
  if (inline !== undefined && inline !== true) return undefined;
  return {
    kind: value["kind"] as CompiledDirective["kind"],
    ...(control !== undefined ? { control } : {}),
    ...(target !== undefined ? { target } : {}),
    ...path,
    assets,
    clauses,
    ...(withs ? { with: withs } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(inline ? { inline: true as const } : {}),
  };
}

export function writtenTag(tag: CompiledTag): string {
  if (tag.closes) return `</${tag.name}>`;
  return tag.argument !== undefined ? `<${tag.name}=${tag.argument}>` : `<${tag.name}>`;
}

function shorthandTag(tag: CompiledTag, open: string[]): string {
  if (tag.closes) {
    const index = open.findLastIndex((entry) => entry.startsWith(`${tag.name}\u0000`));
    const marks = index >= 0 ? open.splice(index, 1)[0]!.slice(tag.name.length + 1) : "";
    return marks || writtenTag(tag);
  }
  const marks = tagMarks(tag.argument !== undefined ? `${tag.name}=${tag.argument}` : tag.name)?.marks ?? "";
  open.push(`${tag.name}\u0000${marks}`);
  return marks || writtenTag(tag);
}

export const writtenRaw = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${text}${fence}`;
};

export function writtenParts(parts: readonly PrintedPart[]): string {
  let text = "";
  for (const part of parts) {
    if (part.kind === "raw") text += writtenRaw(part.text);
    else if (isTextPart(part)) text += part.text;
    else if (part.kind === "tag") text += writtenTag(part.tag);
  }
  return text;
}

export function shorthandParts(parts: StoryText): string {
  const open: string[] = [];
  let text = "";
  for (const part of parts) {
    if (isTextPart(part)) text += part.text;
    else if (part.kind === "tag") text += shorthandTag(part.tag, open);
  }
  return text;
}

const MILLISECONDS = /((?:\d*[.])?\d+)ms/;
const SECONDS = /((?:\d*[.])?\d+)s/;

export function timeValue(written: string | undefined): number | undefined {
  if (written === undefined) return undefined;
  const number = Number(written);
  if (Number.isFinite(number)) return number;
  const ms = written.match(MILLISECONDS);
  if (ms && Number.isFinite(Number(ms[1]))) return Number(ms[1]) / 1000;
  const s = written.match(SECONDS);
  if (s && Number.isFinite(Number(s[1]))) return Number(s[1]);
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
  return Number.isFinite(value) ? value : undefined;
};

export function compileDirective(reading: DirectiveReading): CompiledDirective {
  const kind = reading.kind;
  const owners = directiveOwners(kind, reading.clauses);
  const clauses = clauseValues(owners.line);
  if (kind === "image") {
    const framing = reading.clauses.findLast((clause) => clause.word.text === "to");
    if (framing?.value) clauses["to"] = framing.value.text;
    else if (framing) delete clauses["to"];
  } else if (kind === "layout") {
    delete clauses["to"];
  }
  const withs = owners.withs.flatMap((entry): CompiledWith[] =>
    entry.name ? [{ name: entry.name.text, clauses: clauseValues(entry.clauses) }] : [],
  );
  return {
    kind,
    ...(reading.control ? { control: reading.control.text } : {}),
    ...(reading.target ? { target: reading.target.text } : {}),
    ...(reading.path ? { to: reading.path.map((step) => step.text) } : {}),
    assets: reading.names.map((name) => name.text),
    clauses,
    ...(withs.length > 0 ? { with: withs } : {}),
  };
}
