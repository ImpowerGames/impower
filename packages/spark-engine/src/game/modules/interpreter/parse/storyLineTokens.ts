import {
  plainText,
  type CarriedDirective,
  type CompiledTag,
  type DisplayRun,
} from "@impower/sparkdown/src/display/displayRuns";
import type { Chunk } from "../types/Chunk";

export type Cell =
  | { kind: "char"; char: string; raw: boolean; value: boolean }
  | { kind: "tag"; tag: CompiledTag }
  | { kind: "directive"; directive: CarriedDirective }
  | { kind: "valueOpen" }
  | { kind: "valueClose" };

export const SCANNED_MARKS: readonly string[] = ["^", "*", "_", "~~", "::"];

export const CHAR_REGEX =
  /\p{RI}\p{RI}|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?(\u{200D}\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?)+|\p{EPres}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})|./gsu;

export const PARENTHETICAL_REGEX =
  /^([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)([ \t]*)([(][^()]*?[)])([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)$/;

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

export const parentheticalText = (line: readonly DisplayRun[]): string | undefined => {
  if (line.some((run) => run.kind === "directive")) return undefined;
  return PARENTHETICAL_REGEX.exec(plainText(line))?.[4];
};

export const cellsOf = (line: readonly DisplayRun[]): Cell[] => {
  const cells: Cell[] = [];
  const chars = (text: string, raw: boolean, value: boolean) => {
    for (const char of text.match(CHAR_REGEX) ?? []) {
      cells.push({ kind: "char", char, raw, value });
    }
  };
  for (const run of line) {
    if (run.kind === "tag") {
      cells.push({ kind: "tag", tag: run.tag });
    } else if (run.kind === "directive") {
      cells.push({ kind: "directive", directive: run.directive });
    } else if (run.kind === "value") {
      cells.push({ kind: "valueOpen" });
      chars(run.text, false, true);
      cells.push({ kind: "valueClose" });
    } else {
      chars(run.text, run.kind === "raw", false);
    }
  }
  return cells;
};

export const valueText = (cells: readonly Cell[], from: number): string => {
  let text = "";
  for (let at = from; at < cells.length; at += 1) {
    const cell = cells[at]!;
    if (cell.kind !== "char" || !cell.value) break;
    text += cell.char;
  }
  return text;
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
