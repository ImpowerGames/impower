import {
  compileTag,
  type CompiledDirective,
  type CompiledTag,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import { EFFECT_TAGS, LOOK_TAGS, type EffectNameLookup } from "@impower/sparkdown/src/display/storyTags";
import type { Chunk } from "../types/Chunk";

export type Cell =
  | { kind: "char"; char: string; raw: boolean }
  | { kind: "tag"; tag: CompiledTag }
  | { kind: "directive"; directive: CompiledDirective };

export const CHAR_REGEX =
  /\p{RI}\p{RI}|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?(\u{200D}\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?)+|\p{EPres}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})|./gsu;

export const WHITESPACE_REGEX = /[ \t\r\n]+/;

export type StressPauseMark =
  | "bolded"
  | "italicized"
  | "underlined"
  | "struck"
  | "yelled"
  | "tilde";

export const isWhitespace = (part: string | undefined): boolean => {
  if (!part) return false;
  for (let i = 0; i < part.length; i += 1) {
    const c = part[i]!;
    if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") return false;
  }
  return true;
};

export const isSpace = (part: string | undefined): boolean => {
  if (!part) return false;
  for (let i = 0; i < part.length; i += 1) {
    const c = part[i]!;
    if (c !== " " && c !== "\t") return false;
  }
  return true;
};

export const isDash = (part: string | undefined): boolean => {
  if (!part) return false;
  for (let i = 0; i < part.length; i += 1) {
    if (part[i] !== "-") return false;
  }
  return true;
};

export const cellsOf = (line: readonly StoryPart[]): Cell[] => {
  const cells: Cell[] = [];
  const chars = (text: string, raw: boolean) => {
    for (const char of text.match(CHAR_REGEX) ?? []) {
      cells.push({ kind: "char", char, raw });
    }
  };
  for (const run of line) {
    if (run.kind === "tag") {
      cells.push({ kind: "tag", tag: run.tag });
    } else if (run.kind === "directive") {
      cells.push({ kind: "directive", directive: run.directive });
    } else {
      chars(run.text, run.kind === "raw");
    }
  }
  return cells;
};

export const sameLook = (
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean => {
  const aKeys = Object.keys(a ?? {});
  return aKeys.length === Object.keys(b ?? {}).length && aKeys.every((key) => a![key] === b?.[key]);
};

export const stressPauseScale = (
  pauseScales: readonly [StressPauseMark, number][],
  ended: Chunk,
  current: Record<StressPauseMark, number | boolean>,
): number => {
  let largest = 0;
  for (const [mark, scale] of pauseScales) {
    const level = Number(ended[mark] ?? 0);
    if (level && !current[mark]) largest = Math.max(largest, level * scale);
  }
  return largest;
};

export const parsePairParts = (
  text: string,
  effectNames?: EffectNameLookup,
): StoryPart[] => {
  if (!text) return [];
  const parts: StoryPart[] = [];
  let cursor = 0;
  let plain = "";
  const flush = () => {
    if (plain) {
      parts.push({ kind: "text", text: plain });
      plain = "";
    }
  };
  while (cursor < text.length) {
    const ch = text[cursor]!;
    if (ch === "\\" && cursor + 1 < text.length) {
      plain += ch + text[cursor + 1]!;
      cursor += 2;
      continue;
    }
    if (ch === "<") {
      const close = text.indexOf(">", cursor + 1);
      if (close > cursor + 1) {
        const tag = compileTag(text.slice(cursor + 1, close), effectNames);
        if (tag) {
          flush();
          parts.push({ kind: "tag", tag });
          cursor = close + 1;
          continue;
        }
      }
    }
    plain += ch;
    cursor += 1;
  }
  flush();
  return parts;
};

export const unclosedLookTags = (
  prefixParts: readonly StoryPart[],
  suffixParts: readonly StoryPart[],
  effectNames?: EffectNameLookup,
): StoryPart[] => {
  const open: string[] = [];
  for (const part of [...prefixParts, ...suffixParts]) {
    if (part.kind !== "tag") continue;
    const { name, closes } = part.tag;
    if (closes) {
      const idx = open.lastIndexOf(name);
      if (idx >= 0) open.splice(idx, 1);
    } else if (
      (LOOK_TAGS.includes(name) && name !== "br") ||
      EFFECT_TAGS.includes(name) ||
      Boolean(effectNames?.has(name))
    ) {
      open.push(name);
    }
  }
  return open.reverse().map((name) => ({ kind: "tag", tag: { name, closes: true } }));
};

export const hasVisiblePairText = (parts: readonly StoryPart[]): boolean =>
  parts.some(
    (part) =>
      (part.kind === "text" || part.kind === "raw")
        ? part.text.length > 0
        : part.kind === "tag" &&
          (part.tag.name === "br" || part.tag.name === "wait" || part.tag.name === "w"),
  );

export interface BoxPair {
  typewriter: string;
  prefix: string;
  suffix: string;
}

const splitTrailingSpace = (
  parts: readonly StoryPart[],
): { body: StoryPart[]; trail: StoryPart[] } => {
  const body = [...parts];
  const trail: StoryPart[] = [];
  for (let i = body.length - 1; i >= 0; i -= 1) {
    const part = body[i]!;
    if (part.kind === "tag") continue;
    if (part.kind !== "text") break;
    const match = /\s+$/.exec(part.text);
    if (!match) break;
    const keep = part.text.slice(0, match.index);
    trail.unshift({ kind: "text", text: match[0] });
    if (keep) {
      body[i] = { kind: "text", text: keep };
      break;
    }
    body.splice(i, 1);
  }
  return { body, trail };
};

export const SHOWN_END: CompiledTag = { name: "" };
export const PREFIX_START: CompiledTag = { name: "$prefix_start" };
export const PREFIX_END: CompiledTag = { name: "$prefix_end" };
export const SUFFIX_START: CompiledTag = { name: "$suffix_start" };
export const SUFFIX_END: CompiledTag = { name: "$suffix_end" };

export function wrapPairRuns(
  trimmed: StoryPart[],
  prefixParts: StoryPart[],
  suffixParts: StoryPart[],
  options?: { shown?: readonly StoryPart[]; prefixShown?: boolean },
): StoryPart[] {
  if (prefixParts.length === 0 && suffixParts.length === 0) return trimmed;
  const out = [...trimmed];
  if (prefixParts.length > 0) {
    const wrapped: StoryPart[] = [
      { kind: "tag", tag: PREFIX_START },
      ...prefixParts,
      { kind: "tag", tag: PREFIX_END },
    ];
    let insertAt = 0;
    if (options?.shown && !options.prefixShown) {
      const shownEndIndex = out.findIndex(
        (part) => part.kind === "tag" && part.tag === SHOWN_END,
      );
      if (shownEndIndex >= 0) insertAt = shownEndIndex + 1;
    }
    let sawNonInlineDirective = false;
    while (insertAt < out.length) {
      const part = out[insertAt]!;
      if (part.kind === "directive" && !part.directive.inline) {
        sawNonInlineDirective = true;
        insertAt += 1;
        continue;
      }
      if (sawNonInlineDirective && part.kind === "text") {
        const match = /^[ \t\r\n]+/.exec(part.text);
        if (match) {
          if (match[0].length === part.text.length) {
            insertAt += 1;
            continue;
          }
          out.splice(
            insertAt,
            1,
            { kind: "text", text: match[0] },
            { kind: "text", text: part.text.slice(match[0].length) },
          );
          insertAt += 1;
        }
      }
      break;
    }
    out.splice(insertAt, 0, ...wrapped);
  }
  if (suffixParts.length > 0) {
    out.push(
      { kind: "tag", tag: SUFFIX_START },
      ...suffixParts,
      { kind: "tag", tag: SUFFIX_END },
    );
  }
  return out;
}

export const wrapInnerPair = (
  content: readonly StoryPart[],
  pair: BoxPair,
  effectNames?: EffectNameLookup,
): StoryPart[] => {
  const prefixParts = parsePairParts(pair.prefix, effectNames);
  const suffixParts = parsePairParts(pair.suffix, effectNames);
  if (prefixParts.length === 0 && suffixParts.length === 0) return [...content];
  const { body, trail } = splitTrailingSpace(content);
  return [
    ...prefixParts,
    ...body,
    ...suffixParts,
    ...unclosedLookTags(prefixParts, suffixParts, effectNames),
    ...trail,
  ];
};
