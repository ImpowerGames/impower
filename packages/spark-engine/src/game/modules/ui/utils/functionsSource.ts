import { H_FINGERPRINT } from "@impower/sparkdown/src/program/ProgramChunk";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";

export const functionsSource = (root: ProgramRoot | undefined): string =>
  root
    ? [...root.sequences()]
        .filter((sequence) => root.inFunction(sequence))
        .flatMap(({ arrays }) => arrays.chunks.map((chunk) => `${chunk[H_FINGERPRINT]}:${chunk[H_FINGERPRINT + 1]}`))
        .sort()
        .join()
    : "";
