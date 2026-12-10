import { writesNothing } from "../display/displayStyle";
import { codeWords, HEADER_WORDS, type ProgramChunk } from "./ProgramChunk";
import { LINE_START_CONTINUES, Op, flagsOf, opOf } from "./ProgramInstructions";

const writes = (
  chunk: ProgramChunk,
  strings: readonly string[],
  offset: number,
): boolean => {
  const word0 = chunk[HEADER_WORDS + offset]!;
  switch (opOf(word0)) {
    case Op.Text:
      return !writesNothing(strings[chunk[HEADER_WORDS + offset + 1]!] ?? "");
    case Op.LineStart:
      return !(flagsOf(word0) & LINE_START_CONTINUES);
    default:
      return true;
  }
};

export const closureLayoutWords = (captures: number): number => 2 * (captures + 6);

const writtenWords = (chunk: ProgramChunk, offset: number): number =>
  opOf(chunk[HEADER_WORDS + offset]!) === Op.MakeClosure
    ? closureLayoutWords(chunk[HEADER_WORDS + offset + 1]!)
    : 2;

export interface WrittenOffset {
  written: number;
  unwritten: number;
}

export function writtenOffset(
  chunk: ProgramChunk,
  strings: readonly string[],
  offset: number,
): WrittenOffset {
  let written = 0;
  let unwritten = 0;
  for (let at = 0; at < offset && at < codeWords(chunk); at += 2) {
    if (writes(chunk, strings, at)) {
      written += writtenWords(chunk, at);
      unwritten = 0;
    } else {
      unwritten += 1;
    }
  }
  return { written, unwritten };
}

export function codeOffset(
  chunk: ProgramChunk,
  strings: readonly string[],
  { written, unwritten }: WrittenOffset,
): number {
  const words = codeWords(chunk);
  let at = 0;
  for (let count = 0; count < written && at < words; at += 2) {
    if (writes(chunk, strings, at)) count += writtenWords(chunk, at);
  }
  for (let k = 0; k < unwritten && at < words && !writes(chunk, strings, at); k += 1) {
    at += 2;
  }
  return at;
}
