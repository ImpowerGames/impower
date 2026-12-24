import { HEADER_WORDS, codeWords, type ProgramChunk } from "./ProgramChunk";
import { Op, SET_DECLARE, SET_GLOBAL, flagsOf, opOf } from "./ProgramInstructions";

const DECLARE_GLOBAL = SET_DECLARE | SET_GLOBAL;

export const isGlobalDeclaration = (w0: number): boolean =>
  opOf(w0) === Op.SetVar && (flagsOf(w0) & DECLARE_GLOBAL) === DECLARE_GLOBAL;

const declaringChunks = new WeakMap<ProgramChunk, boolean>();

export const declaresGlobal = (chunk: ProgramChunk): boolean => {
  let declares = declaringChunks.get(chunk);
  if (declares === undefined) {
    declares = false;
    for (let at = 0; at < codeWords(chunk) && !declares; at += 2) {
      const w0 = chunk[HEADER_WORDS + at]!;
      declares = isGlobalDeclaration(w0) || opOf(w0) === Op.DeclareValue;
    }
    declaringChunks.set(chunk, declares);
  }
  return declares;
};
