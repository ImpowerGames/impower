import type { ProgramRoot } from "./ProgramRoot";

const overruns = new WeakMap<ProgramRoot, Map<number, number>>();

export const overrunsOf = (root: ProgramRoot): Map<number, number> => {
  let found = overruns.get(root);
  if (!found) {
    found = new Map();
    overruns.set(root, found);
  }
  return found;
};

export const carryOverruns = (from: ProgramRoot, to: ProgramRoot): void => {
  overruns.set(to, overrunsOf(from));
};
