import { packProgram, packProgramUpdate } from "../src/program/packProgram";
import type { ProgramRoot } from "../src/program/ProgramRoot";
import type { ProgramVmBackend } from "../src/program/ProgramVmBackend";
import type { CreateVm, Vm } from "../src/vm";

export const packedVmBackend = (createVm: CreateVm): ProgramVmBackend => {
  const roots = new WeakMap<Vm, ProgramRoot>();
  return {
    create: (root, host, options) => {
      const created = createVm(packProgram(root), host, options);
      if (!created.ok) {
        throw new Error(created.failure.message);
      }
      roots.set(created.vm, root);
      return created;
    },
    update: (vm, root) => {
      const set = vm.setProgram(packProgramUpdate(root, roots.get(vm)!));
      if (!set.ok) {
        throw new Error(set.failure.message);
      }
      roots.set(vm, root);
      return set;
    },
  };
};
