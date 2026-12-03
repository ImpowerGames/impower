import { BinaryProgramReader } from "./BinaryProgramReader";
import { codeWords, type ProgramChunk } from "./ProgramChunk";
import { Op, SET_DECLARE, SET_GLOBAL } from "./ProgramInstructions";

const declaringChunks = new WeakMap<ProgramChunk, boolean>();

export const declaresGlobals = (chunk: ProgramChunk): boolean => {
  let declares = declaringChunks.get(chunk);
  if (declares === undefined) {
    declares = false;
    for (let offset = 0; offset < codeWords(chunk) && !declares; offset += 2) {
      const { op, flags } = BinaryProgramReader.instructionAt(chunk, offset);
      declares = op === Op.SetVar && (flags & SET_DECLARE) !== 0 && (flags & SET_GLOBAL) !== 0;
    }
    declaringChunks.set(chunk, declares);
  }
  return declares;
};
