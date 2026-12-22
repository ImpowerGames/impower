import type { Binding, ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { addressOf, chunkId } from "@impower/sparkdown/src/program/ProgramChunk";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { CallRecord } from "@impower/sparkdown/src/vm";

export const flowStart = (root: ProgramRoot | undefined, flow: string): ProgramAddress | undefined => {
  const first = root?.flowNamed(flow)?.arrays.chunks[0];
  return first && addressOf(chunkId(first), 0);
};

export const diagnosticsAtBinding = (
  record: CallRecord,
  root: ProgramRoot | undefined,
  binding: Binding | undefined,
): CallRecord => {
  const address = binding && flowStart(root, binding.exprId);
  if (address === undefined) {
    return record;
  }
  return {
    ...record,
    diagnostics: record.diagnostics.map((diagnostic) =>
      diagnostic.address === null ? { ...diagnostic, address } : diagnostic,
    ),
  };
};
