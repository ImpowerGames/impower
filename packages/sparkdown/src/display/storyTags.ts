import {
  TEXT_COMMAND,
  TEXT_COMMAND_CONTENT,
} from "../../language/sparkdown.text-command";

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

const TEXT_COMMAND_AT = new RegExp(TEXT_COMMAND, "y");

const TAG_CONTENT = new RegExp(TEXT_COMMAND_CONTENT);

export interface StoryTag {
  name: string;
  known: boolean;
  closes: boolean;
  argument?: string;
}

const knownName = (name: string): string | undefined =>
  DELIVERY_TAGS.includes(name)
    ? name
    : LOOK_TAGS.includes(name.toLowerCase()) || EFFECT_TAGS.includes(name.toLowerCase())
      ? name.toLowerCase()
      : undefined;

export function readStoryTag(content: string): StoryTag {
  const match = TAG_CONTENT.exec(content);
  const written = match?.[2] ?? "";
  const unread = match ? (match[7] ?? "") + content.slice(match.index + match[0].length) : "";
  if (/^\s*:/.test(unread)) return { name: written, known: false, closes: false };
  const argument = match?.[4] ? { argument: (match[6] ?? "").trim() } : {};
  const name = knownName(written);
  if (name) return { name, known: true, closes: false, ...argument };
  const closed = written.startsWith("/") ? knownName(written.slice(1)) : undefined;
  if (closed) return { name: closed, known: true, closes: true, ...argument };
  return { name: written, known: false, closes: false, ...argument };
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

export function readTextCommandAt(
  text: string,
  index: number,
): { content: string; next: number } | undefined {
  TEXT_COMMAND_AT.lastIndex = index;
  const match = TEXT_COMMAND_AT.exec(text);
  if (!match) return undefined;
  return { content: match[2] ?? "", next: index + match[0].length };
}
