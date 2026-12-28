import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";
import type { Position } from "@impower/sparkdown/src/compiler/types";
import { TextDocument } from "vscode-languageserver-textdocument";

export interface ReplacedText {
  start: Position;
  end: Position;
  to: Position;
  textBeforeEnds: Position;
  joinedBefore: number;
  joinedAfter: number;
}

const NEWLINE = /\r\n|\r|\n/g;
const WORD_AT_START = /^[\p{L}\p{M}\p{N}_]+/u;
const WORD_AT_END = /[\p{L}\p{M}\p{N}_]+$/u;
const STARTS_IN_WORD = /^[\p{L}\p{M}\p{N}_]/u;
const ENDS_IN_WORD = /[\p{L}\p{M}\p{N}_]$/u;

function sharedEnds<T>(from: ArrayLike<T>, to: ArrayLike<T>): { leading: number; trailing: number } {
  const shorter = Math.min(from.length, to.length);
  let leading = 0;
  while (leading < shorter && from[leading] === to[leading]) leading += 1;
  let trailing = 0;
  while (trailing < shorter - leading && from[from.length - 1 - trailing] === to[to.length - 1 - trailing]) trailing += 1;
  return { leading, trailing };
}

function positionIn(text: string, offset: number, firstLine: number): Position {
  const above = text.slice(0, offset).split("\n");
  return { line: firstLine + above.length - 1, character: above.at(-1)!.length };
}

function replacedCharacters(from: string, to: string, firstLine: number): ReplacedText[] {
  if (from === to) return [];
  const { leading, trailing } = sharedEnds(from, to);
  const start = positionIn(from, leading, firstLine);
  const inserted = to.slice(leading, to.length - trailing);
  const joinsBefore = ENDS_IN_WORD.test(from.slice(0, leading));
  const joinsAfter = STARTS_IN_WORD.test(from.slice(from.length - trailing));
  return [
    {
      start,
      end: positionIn(from, from.length - trailing, firstLine),
      to: positionIn(to, to.length - trailing, firstLine),
      textBeforeEnds: start,
      joinedBefore: joinsBefore ? (WORD_AT_START.exec(inserted)?.[0].length ?? 0) : 0,
      joinedAfter: joinsAfter ? (WORD_AT_END.exec(inserted)?.[0].length ?? 0) : 0,
    },
  ];
}

function replacedLines(from: readonly string[], to: readonly string[], firstLine: number, lineCount: number): ReplacedText[] {
  const { leading, trailing } = sharedEnds(from, to);
  const removed = from.slice(leading, from.length - trailing);
  const added = to.slice(leading, to.length - trailing);
  const line = firstLine + leading;
  if (removed.length === added.length) return removed.flatMap((text, i) => replacedCharacters(text, added[i]!, line + i));
  if (removed.length > 0 && added.length > 0) return replacedCharacters(removed.join("\n"), added.join("\n"), line);
  const start = { line, character: 0 };
  const linesLeft = lineCount - removed.length + added.length;
  return [
    {
      start,
      end: { line: line + removed.length, character: 0 },
      to: { line: line + added.length, character: 0 },
      textBeforeEnds: line < linesLeft ? start : { line: line - 1, character: to.at(-1)!.length },
      joinedBefore: 0,
      joinedAfter: 0,
    },
  ];
}

const isWhole = (change: SparkdownDocumentContentChangeEvent) => !("range" in change) || !change.range;

function replacedByRanged(change: SparkdownDocumentContentChangeEvent, before: TextDocument): ReplacedText[] {
  if (!("range" in change) || !change.range) return [];
  const from = before.offsetAt(change.range.start);
  const to = before.offsetAt(change.range.end);
  const firstLine = before.positionAt(from).line;
  const linesFrom = before.offsetAt({ line: firstLine, character: 0 });
  const linesTo = before.offsetAt({ line: before.positionAt(to).line, character: Number.MAX_SAFE_INTEGER });
  const text = before.getText().slice(linesFrom, linesTo);
  const edited = text.slice(0, from - linesFrom) + change.text + text.slice(to - linesFrom);
  return replacedLines(text.split(NEWLINE), edited.split(NEWLINE), firstLine, before.lineCount);
}

export function replacedTextOf(changes: readonly SparkdownDocumentContentChangeEvent[], before: TextDocument | undefined): ReplacedText[] {
  const document = before ?? TextDocument.create("", "", 0, "");
  const whole = changes.findLastIndex(isWhole);
  const ranged = changes.slice(whole + 1);
  if (whole < 0 && ranged.length === 1) return replacedByRanged(ranged[0]!, document);
  const wholeText = changes[whole]?.text;
  const replaced = wholeText === undefined ? [] : replacedLines(document.getText().split(NEWLINE), wholeText.split(NEWLINE), 0, document.lineCount);
  let edited = TextDocument.create(document.uri, document.languageId, document.version, wholeText ?? document.getText());
  for (const change of ranged) {
    replaced.push(...replacedByRanged(change, edited));
    edited = TextDocument.update(edited, [change], edited.version);
  }
  return replaced;
}
