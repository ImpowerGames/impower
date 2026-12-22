import { plainText } from "../src/display/storyParts";
import type { ProgramVmBackend } from "../src/program/ProgramVmBackend";
import type { Beat, Choice, Host, Literal, RunResult, Value, Vm } from "../src/vm";

type Shown =
  | { readonly kind: "beat"; readonly beat: Beat }
  | { readonly kind: "unfinished" }
  | { readonly kind: "placed" };

const NO_BEAT = { kind: "beat", beat: { parts: [], tags: [], display: [] } } as const satisfies Shown;

const shownBy = new WeakMap<Vm, Shown>();

const shownAfter = ({ stop }: RunResult, before: Shown): Shown => {
  switch (stop.kind) {
    case "beat":
      return { kind: "beat", beat: stop.beat };
    case "choices":
    case "chose":
      return stop.caption ? { kind: "beat", beat: stop.caption } : NO_BEAT;
    case "ended":
      if (stop.ending === null) {
        return before;
      }
      return stop.last ? { kind: "beat", beat: stop.last } : NO_BEAT;
    default:
      return { kind: "unfinished" };
  }
};

let steps = 0;

const note = (vm: Vm): void => {
  shownBy.set(vm, NO_BEAT);
  const run = vm.run.bind(vm);
  vm.run = (options) => {
    const result = run(options);
    steps += result.steps;
    shownBy.set(vm, shownAfter(result, shownBy.get(vm)!));
    return result;
  };
  const start = vm.start.bind(vm);
  vm.start = (target, preset) => {
    const started = start(target, preset);
    if (started.ok) {
      shownBy.set(vm, NO_BEAT);
    }
    return started;
  };
  const reset = vm.reset.bind(vm);
  vm.reset = (seed) => {
    const declared = reset(seed);
    shownBy.set(vm, NO_BEAT);
    return declared;
  };
  const end = vm.end.bind(vm);
  vm.end = () => {
    end();
    shownBy.set(vm, NO_BEAT);
  };
  const loadSaveValues = vm.loadSaveValues.bind(vm);
  vm.loadSaveValues = (save) => {
    const loaded = loadSaveValues(save);
    if (loaded.ok) {
      shownBy.set(vm, NO_BEAT);
    }
    return loaded;
  };
  const restore = vm.restore.bind(vm);
  vm.restore = (snapshot, placement) => {
    const restored = restore(snapshot, placement);
    if (restored.ok) {
      shownBy.set(vm, { kind: "placed" });
    }
    return restored;
  };
  const loadSnapshot = vm.loadSnapshot.bind(vm);
  vm.loadSnapshot = (snapshot) => {
    const loaded = loadSnapshot(snapshot);
    if (loaded.ok) {
      shownBy.set(vm, { kind: "placed" });
    }
    return loaded;
  };
  const loadSave = vm.loadSave.bind(vm);
  vm.loadSave = (save, options) => {
    const loaded = loadSave(save, options);
    if (loaded.ok) {
      shownBy.set(vm, { kind: "placed" });
    }
    return loaded;
  };
  const sibling = vm.sibling.bind(vm);
  vm.sibling = (host, options) => {
    const created = sibling(host, options);
    note(created.vm);
    return created;
  };
};

export const notingBeats = (backend: ProgramVmBackend): ProgramVmBackend => ({
  create: (root, host, options) => {
    const created = backend.create(root, host, options);
    note(created.vm);
    return created;
  },
  update: (vm, root) => {
    const set = backend.update(vm, root);
    shownBy.set(vm, NO_BEAT);
    return set;
  },
});

export const stepsRunSoFar = (): number => steps;

export const madeByTheFactory = (vm: Vm): boolean => shownBy.has(vm);

export const QUIET_HOST: Host = {
  log: () => {},
  unixTime: () => 0,
  clock: () => 0,
  localOffset: () => 0,
  progress: () => {},
};

const replayedBeat = (vm: Vm): Beat => {
  const { status, at } = vm.standing();
  if (status === "choosing") {
    const { stop } = vm.run();
    return stop.kind === "choices" && stop.caption ? stop.caption : NO_BEAT.beat;
  }
  const saved = vm.toSave("");
  if (!saved.ok) {
    throw new Error(`The story's beat cannot be replayed: ${saved.failure.kind}.`);
  }
  const { vm: copy } = vm.sibling(QUIET_HOST);
  const loaded = copy.loadSave(saved.save);
  if (!loaded.ok) {
    throw new Error(`The story's beat cannot be replayed: ${loaded.failure.message}`);
  }
  const [began, ended] = [undefined, ...copy.history()].slice(-2);
  if (!ended?.waited) {
    return NO_BEAT.beat;
  }
  if (!began) {
    const seed = seedOf(copy);
    copy.reset(typeof seed === "number" ? seed : undefined);
  } else if (!copy.restore(began.snapshot).ok) {
    throw new Error("The story's beat cannot be replayed: the point it began from cannot be restored.");
  }
  const values = JSON.stringify(vm.saveValues());
  while (canRun(copy)) {
    const shown = shownAfter(copy.run(), NO_BEAT);
    if (shown.kind === "beat" && copy.standing().at === at && JSON.stringify(copy.saveValues()) === values) {
      return shown.beat;
    }
  }
  throw new Error("The story's beat cannot be replayed: no beat after the point before it ends where the story stands.");
};

export const beatOf = (vm: Vm): Beat => {
  const shown = shownBy.get(vm);
  if (!shown) {
    throw new Error("This VM was not made by the VM factory, so nothing noted the beats it ran.");
  }
  if (shown.kind === "unfinished") {
    throw new Error("The story is inside a line, so it has no beat to read.");
  }
  return shown.kind === "placed" ? replayedBeat(vm) : shown.beat;
};

export const beatText = (vm: Vm): string => plainText(beatOf(vm).parts);

export const canRun = (vm: Vm): boolean => {
  const { status } = vm.standing();
  return status === "ready" || status === "paused";
};

export const choicesOf = (vm: Vm): readonly Choice[] => {
  if (vm.standing().status !== "choosing") {
    return [];
  }
  const { stop } = vm.run();
  return stop.kind === "choices" ? stop.choices : [];
};

export const choiceTexts = (vm: Vm): string[] => choicesOf(vm).map((choice) => plainText(choice.parts));

export const runLine = (vm: Vm): string => {
  vm.run();
  return beatText(vm);
};

export const runLines = (vm: Vm): string => {
  let text = "";
  while (canRun(vm)) {
    text += runLine(vm);
  }
  return text;
};

export const globalOf = (vm: Vm, name: string): Value => {
  const read = vm.global(name);
  if (!read.ok) {
    throw new Error(`The story declares no global "${name}".`);
  }
  return read.value;
};

export const globalIfDeclared = (vm: Vm, name: string): Value | undefined => {
  const read = vm.global(name);
  return read.ok ? read.value : undefined;
};

export const setGlobal = (vm: Vm, name: string, value: Value): void => {
  const set = vm.setGlobal(name, value);
  if (!set.ok) {
    throw new Error(`The global "${name}" cannot be set: ${set.failure.kind}.`);
  }
};

export const savedValueOf = (vm: Vm, key: string): Literal | undefined =>
  vm.saveValues().values.find((value) => value.key === key)?.value;

export const seedOf = (vm: Vm): Literal | undefined => savedValueOf(vm, "seed");
