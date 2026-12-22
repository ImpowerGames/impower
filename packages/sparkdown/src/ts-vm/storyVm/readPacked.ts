import { NativeFunctionCall } from "../NativeFunctionCall";
import { lookupStateAwareStdLib } from "../StdLib";
import type { Done, Failed, UpdateFailure } from "../../vm";
import { PackedProgramError } from "../../program/PackedProgramError";
import { HEADER_WORDS, chunkId, codeWords, type ProgramChunk } from "../../program/ProgramChunk";
import { Op, opOf } from "../../program/ProgramInstructions";
import type { ProgramRoot } from "../../program/ProgramRoot";

interface ReadPacked extends Done {
  readonly root: ProgramRoot;
}

const linkedChunks = new WeakSet<ProgramChunk>();

const unknownFunctionIn = (chunk: ProgramChunk, strings: readonly string[]): string | null => {
  for (let offset = 0; offset < codeWords(chunk); offset += 2) {
    const op = opOf(chunk[HEADER_WORDS + offset]!);
    if (op === Op.CallStd || op === Op.Native) {
      const name = strings[chunk[HEADER_WORDS + offset + 1]!];
      if (name === undefined) {
        throw new PackedProgramError(
          "out-of-range",
          `Chunk ${chunkId(chunk)} calls a library function whose name is outside the program's strings.`,
        );
      }
      const linked =
        op === Op.CallStd ? lookupStateAwareStdLib(name) : NativeFunctionCall.CallExistsWithName(name);
      if (!linked) {
        return name;
      }
    }
  }
  return null;
};

const unknownFunctionOf = (root: ProgramRoot): string | null => {
  for (const { arrays } of root.sequences()) {
    for (const chunk of arrays.chunks) {
      if (!linkedChunks.has(chunk)) {
        const name = unknownFunctionIn(chunk, root.table.strings);
        if (name !== null) {
          return name;
        }
        linkedChunks.add(chunk);
      }
    }
  }
  return null;
};

export const readPacked = (load: () => ProgramRoot): ReadPacked | Failed<UpdateFailure> => {
  let root: ProgramRoot;
  let name: string | null;
  try {
    root = load();
    name = unknownFunctionOf(root);
  } catch (error) {
    if (!(error instanceof PackedProgramError)) {
      throw error;
    }
    const kind = error.problem === "wrong-base" ? "wrongBase" : "malformed";
    return { ok: false, failure: { kind, message: error.message } };
  }
  if (name !== null) {
    const message = `The program names the library function ${name}, which this VM does not have.`;
    return { ok: false, failure: { kind: "unknownFunction", name, message } };
  }
  return { ok: true, root };
};
