import type { Chunk } from "../types/Chunk";
import { FLAG_TAGS, VALUE_TAGS } from "../../ui/utils/parseRichText";

export const SCANNED_MARKS: readonly string[] = ["^", "*", "_", "~~", "::"];

export const CHAR_REGEX =
  /\p{RI}\p{RI}|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?(\u{200D}\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?)+|\p{EPres}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})|./gsu;

export const PARENTHETICAL_REGEX =
  /^([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)([ \t]*)([(][^()]*?[)])([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)$/;

export const WHITESPACE_REGEX = /[ \t\r\n]+/;

export const ASSET_LINE_REGEX = /^[ \t]*(?:(?:\[\[.*?\]\]|\(\(.*?\)\))[ \t]*)+$/;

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

export const lookStyle = (name: string, argument = ""): Record<string, string> =>
  name === "alpha"
    ? { filter: `opacity(${VALUE_TAGS["alpha"]!(argument)["opacity"]})` }
    : name === "sub" || name === "sup"
      ? { "vertical-align": name === "sub" ? "sub" : "super" }
      : (VALUE_TAGS[name]?.(argument) ?? FLAG_TAGS[name] ?? {});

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
