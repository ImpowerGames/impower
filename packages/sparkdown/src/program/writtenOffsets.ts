import { codeWords, HEADER_WORDS, type ProgramChunk } from "./ProgramChunk";
import { LINE_START_CONTINUES, Op, RunKind, auxOf, flagsOf, opOf } from "./ProgramInstructions";

const writes = (chunk: ProgramChunk, offset: number): boolean => {
  const word0 = chunk[HEADER_WORDS + offset]!;
  switch (opOf(word0)) {
    case Op.Run:
      return auxOf(word0) !== RunKind.ValueOpen && auxOf(word0) !== RunKind.ValueClose;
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

export function writtenOffset(chunk: ProgramChunk, offset: number): WrittenOffset {
  let written = 0;
  let unwritten = 0;
  for (let at = 0; at < offset && at < codeWords(chunk); at += 2) {
    if (writes(chunk, at)) {
      written += writtenWords(chunk, at);
      unwritten = 0;
    } else {
      unwritten += 1;
    }
  }
  return { written, unwritten };
}

export function codeOffset(chunk: ProgramChunk, { written, unwritten }: WrittenOffset): number {
  const words = codeWords(chunk);
  let at = 0;
  for (let count = 0; count < written && at < words; at += 2) {
    if (writes(chunk, at)) count += writtenWords(chunk, at);
  }
  for (let k = 0; k < unwritten && at < words && !writes(chunk, at); k += 1) {
    at += 2;
  }
  return at;
}
