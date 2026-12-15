import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SPAN_CLOSE,
  TAG,
  readSpanOpen,
  readTagCode,
  tagCode,
} from "./displayStyle";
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
  if (EFFECT_TAGS.includes(tag.name)) return levelOf(tag, 1, 0, false);
  return undefined;
}

const LOOKS_BEFORE_TAG_CODES = [...LOOK_TAGS, ...EFFECT_TAGS, "noparse"];

export function codeWrittenTags(text: string): string {
  if (!text.includes("<")) return text;
  let out = "";
  let scans = 0;
  const spans: string[] = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    const opened = readSpanOpen(text, i);
    if (opened) {
      spans.push(opened.mark);
      out += text.slice(i, opened.next);
      i = opened.next;
      continue;
    }
    if (c === SCAN_OPEN || c === SCAN_CLOSE) {
      scans = Math.max(0, scans + (c === SCAN_OPEN ? 1 : -1));
    } else if (c === SPAN_CLOSE) {
      spans.pop();
    }
    const literal = scans > 0 || spans.some((mark) => mark.startsWith("`"));
    if (!literal && c === "\\") {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    const directive = literal ? "" : c + (text[i + 1] ?? "");
    if (directive === "[[" || directive === "((") {
      const end = text.indexOf(directive === "[[" ? "]]" : "))", i + 2);
      if (end >= 0) {
        out += text.slice(i, end + 2);
        i = end + 2;
        continue;
      }
    }
    if (!literal && c === "<" && !/^\s?$/.test(text[i + 1] ?? "")) {
      const tag = /^<([^>:=\n]*)(?:[:=]([^>\n]*))?>/.exec(text.slice(i));
      const control = tag?.[1]?.trimEnd() ?? "";
      const name = (control.split(/\s/)[0] ?? "").replace(/^\//, "");
      if (
        tag &&
        (DELIVERY_TAGS.includes(name) ||
          LOOKS_BEFORE_TAG_CODES.includes(name.toLowerCase()))
      ) {
        const argument = tag[2]?.trim();
        out += tagCode(argument === undefined ? control : `${control}=${argument}`);
        i += tag[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

const knownEqualsForm = (content: string): string | undefined => {
  const colon = /^([^:=]*):(.*)$/s.exec(content);
  const equals = colon ? `${colon[1]}=${colon[2]}` : undefined;
  return equals !== undefined && readStoryTag(equals).known ? equals : undefined;
};

export function equalsInColonTags(text: string): string {
  if (!text.includes(TAG) && !text.includes("<")) return text;
  let out = "";
  let scans = 0;
  let raw = false;
  let escaped = false;
  const spans: string[] = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    const code = readTagCode(text, i);
    if (code) {
      const equals = knownEqualsForm(code.content);
      out += equals !== undefined ? tagCode(equals) : text.slice(i, code.next);
      i = code.next;
      continue;
    }
    const opened = readSpanOpen(text, i);
    if (opened) {
      spans.push(opened.mark);
      out += text.slice(i, opened.next);
      i = opened.next;
      continue;
    }
    if (c === SCAN_OPEN || c === SCAN_CLOSE) {
      scans = Math.max(0, scans + (c === SCAN_OPEN ? 1 : -1));
      raw = false;
      escaped = false;
    } else if (c === SPAN_CLOSE) {
      spans.pop();
    }
    const scanning = scans > 0;
    const literal = raw || spans.some((mark) => mark.startsWith("`"));
    if (escaped || !scanning || c === SCAN_OPEN || c === SCAN_CLOSE) {
      escaped = false;
      out += c;
      i++;
      continue;
    }
    if (c === "`") {
      raw = !raw;
    } else if (!literal && c === "\\") {
      escaped = true;
    } else if (!literal && (text.startsWith("[[", i) || text.startsWith("((", i))) {
      const end = text.indexOf(text[i] === "[" ? "]]" : "))", i + 2);
      if (end >= 0) {
        out += text.slice(i, end + 2);
        i = end + 2;
        continue;
      }
    } else if (!literal && c === "<") {
      let valueEnd = i;
      while (valueEnd < text.length && text[valueEnd] !== SCAN_OPEN && text[valueEnd] !== SCAN_CLOSE) {
        valueEnd++;
      }
      const tag = readTextCommandAt(text.slice(i, valueEnd), 0);
      if (tag) {
        const equals = knownEqualsForm(tag.content);
        out += equals !== undefined ? `<${equals}>` : text.slice(i, i + tag.next);
        i += tag.next;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

const equalsInSavedString = (token: string): string => {
  if (!token.startsWith("^") || (!token.includes("<") && !token.includes(TAG))) return token;
  const value = equalsInColonTags(SCAN_OPEN + token.slice(1) + SCAN_CLOSE);
  return "^" + value.slice(1, -1);
};

export function equalsInColonTagsInSavedStrings(
  container: Record<string, unknown> | unknown[],
  skip: readonly string[] = [],
): void {
  for (const key of Object.keys(container)) {
    if (skip.includes(key)) continue;
    const item = (container as Record<string, unknown>)[key];
    if (typeof item === "string") {
      const migrated = equalsInSavedString(item);
      if (migrated !== item) (container as Record<string, unknown>)[key] = migrated;
    } else if (item && typeof item === "object") {
      equalsInColonTagsInSavedStrings(item as Record<string, unknown>);
    }
  }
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
