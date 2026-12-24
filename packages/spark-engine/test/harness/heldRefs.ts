import { vi } from "vitest";
import type { ValueRef, Vm } from "@impower/sparkdown/src/vm";

export interface HeldRefs {
  count(): number;
  refused(): number;
}

export function watchHeldRefs(vm: Vm): HeldRefs {
  const held = new Map<string, number>();
  let refused = 0;
  const keyOf = (ref: ValueRef) =>
    ref.kind === "table" ? `table:${ref.table}` : ref.kind === "function" ? `function:${ref.function}` : undefined;
  const holdRef = vm.holdRef.bind(vm);
  const releaseRef = vm.releaseRef.bind(vm);
  const callTracked = vm.callTracked.bind(vm);
  const reset = vm.reset.bind(vm);
  const loadSave = vm.loadSave.bind(vm);
  vi.spyOn(vm, "holdRef").mockImplementation((ref) => {
    const ok = holdRef(ref);
    const key = keyOf(ref);
    if (ok && key) {
      held.set(key, (held.get(key) ?? 0) + 1);
    }
    return ok;
  });
  vi.spyOn(vm, "releaseRef").mockImplementation((ref) => {
    const key = keyOf(ref);
    const count = key ? (held.get(key) ?? 0) : 0;
    if (count > 1) {
      held.set(key!, count - 1);
    } else if (key) {
      held.delete(key);
    }
    releaseRef(ref);
  });
  vi.spyOn(vm, "callTracked").mockImplementation((name, args) => {
    const called = callTracked(name, args);
    if (!called.ok && called.failure.kind === "staleArgument") {
      refused += 1;
    }
    return called;
  });
  vi.spyOn(vm, "reset").mockImplementation((...args) => {
    held.clear();
    return reset(...args);
  });
  vi.spyOn(vm, "loadSave").mockImplementation((...args) => {
    held.clear();
    return loadSave(...args);
  });
  return {
    count: () => [...held.values()].reduce((sum, n) => sum + n, 0),
    refused: () => refused,
  };
}
