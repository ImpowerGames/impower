import type { Binding } from "@impower/sparkdown/src/compiler/types";
import { addressOf, chunkId } from "@impower/sparkdown/src/program/ProgramChunk";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { CallRecord } from "@impower/sparkdown/src/vm";

export const diagnosticsAtBinding = (
  record: CallRecord,
  root: ProgramRoot | undefined,
  binding: Binding | undefined,
): CallRecord => {
  const first = binding && root?.flowNamed(binding.exprId)?.arrays.chunks[0];
  if (!first) {
    return record;
  }
  const address = addressOf(chunkId(first), 0);
  return {
    ...record,
    diagnostics: record.diagnostics.map((diagnostic) =>
      diagnostic.address === null ? { ...diagnostic, address } : diagnostic,
    ),
  };
};
