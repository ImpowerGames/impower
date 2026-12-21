import { TEXT_COMMAND_CONTENT } from "../../language/sparkdown.text-command";

export const DELIVERY_TAGS: readonly string[] = [
  "speed",
  "pitch",
  "p",
  "wait",
  "w",
  "!",
  "/!",
];

export const EFFECT_TAGS: readonly string[] = ["wavy", "shaky"];

const STRESS_TAGS: readonly string[] = ["b", "i", "u"];

export const LOOK_TAGS: readonly string[] = [
  "b",
  "i",
  "u",
  "s",
  "uppercase",
  "allcaps",
  "lowercase",
  "smallcaps",
  "nobr",
  "color",
  "mark",
  "size",
  "align",
  "alpha",
  "font-weight",
  "line-height",
  "cspace",
  "voffset",
  "indent",
  "sub",
  "sup",
  "br",
];

const TAG_CONTENT = new RegExp(TEXT_COMMAND_CONTENT);

export interface StoryTag {
  name: string;
  known: boolean;
  closes: boolean;
  argument?: string;
  effect?: boolean;
}

export interface ParsedStoryTag {
  name: string;
  closes: boolean;
  argument?: string;
}

export type EffectNameLookup = Pick<ReadonlySet<string>, "has">;

export function isBuiltInTagName(name: string): boolean {
  return DELIVERY_TAGS.includes(name) || LOOK_TAGS.includes(name.toLowerCase());
}

const knownBuiltInTag = (name: string): { name: string; effect?: boolean } | undefined => {
  if (DELIVERY_TAGS.includes(name)) return { name };
  const lower = name.toLowerCase();
  if (LOOK_TAGS.includes(lower)) return { name: lower };
  if (EFFECT_TAGS.includes(lower)) return { name: lower, effect: true };
  return undefined;
};

const knownName = (
  name: string,
  effectNames?: EffectNameLookup,
  allowEffect = true,
): { name: string; effect?: boolean } | undefined =>
  knownBuiltInTag(name) ?? (allowEffect && effectNames?.has(name) ? { name, effect: true } : undefined);

export function hasColonTagSyntax(content: string): boolean {
  return /^[^=]*:/.test(content);
}

export function hasUnreadTagSyntax(content: string): boolean {
  return matchTagContent(content).hasUnread;
}

const matchTagContent = (
  content: string,
): {
  written: string;
  hasColonUnread: boolean;
  hasUnread: boolean;
  argument: { argument?: string };
} => {
  const match = TAG_CONTENT.exec(content);
  const written = match?.[2] ?? "";
  const unread = match ? (match[7] ?? "") + content.slice(match.index + match[0].length) : "";
  return {
    written,
    hasColonUnread: /^\s*:/.test(unread),
    hasUnread: unread.trim().length > 0,
    argument: match?.[4] ? { argument: (match[6] ?? "").trim() } : {},
  };
};

export function readStoryTag(content: string, effectNames?: EffectNameLookup): StoryTag {
  const { written, hasColonUnread, hasUnread, argument } = matchTagContent(content);
  if (hasColonUnread) return { name: written, known: false, closes: false };
  const allowEffect = !hasUnread;
  const open = knownName(written, effectNames, allowEffect);
  if (open) {
    return {
      name: open.name,
      known: true,
      closes: false,
      ...argument,
      ...(open.effect ? { effect: true } : {}),
    };
  }
  const closed = written.startsWith("/")
    ? knownName(written.slice(1), effectNames, allowEffect)
    : undefined;
  if (closed) {
    return {
      name: closed.name,
      known: true,
      closes: true,
      ...argument,
      ...(closed.effect ? { effect: true } : {}),
    };
  }
  return { name: written, known: false, closes: false, ...argument };
}

export function parseStoryTag(content: string): ParsedStoryTag | undefined {
  if (hasColonTagSyntax(content)) return undefined;
  const { written, hasUnread, argument } = matchTagContent(content);
  if (!written || hasUnread) return undefined;
  if (written.startsWith("/")) {
    const name = written.slice(1);
    if (!name) return undefined;
    return { name, closes: true };
  }
  return { name: written, closes: false, ...argument };
}

interface TagLevel {
  level: number;
  problem?: string;
}

const levelOf = (tag: StoryTag, fallback: number, least: number, inclusive: boolean): TagLevel => {
  const written = tag.argument?.trim() ?? "";
  if (written === "") return { level: fallback };
  const level = Number(written);
  const valid = Number.isFinite(level) && (inclusive ? level >= least : level > least);
  if (valid) return { level };
  const bound = inclusive ? `a number of at least ${least}` : `a number greater than ${least}`;
  return {
    level: fallback,
    problem: `\`<${tag.name}>\` takes ${bound}, not \`${written}\`; the player uses ${fallback}`,
  };
};

export function storyTagLevel(tag: StoryTag): TagLevel | undefined {
  if (tag.closes) return undefined;
  if (STRESS_TAGS.includes(tag.name)) return levelOf(tag, 0, 0, true);
  if (tag.name === "s") return levelOf(tag, 1, 0, true);
  if (EFFECT_TAGS.includes(tag.name)) return levelOf(tag, 1, 0, false);
  return undefined;
}
