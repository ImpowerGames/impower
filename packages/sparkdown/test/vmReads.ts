import { plainText } from "../src/display/storyParts";
import type { ProgramVmBackend } from "../src/program/ProgramVmBackend";
import type { Beat, Choice, Host, Literal, RunResult, Value, Vm } from "../src/vm";

interface ShownBeat {
  readonly kind: "beat";
  readonly beat: Beat;
  readonly choices?: readonly Choice[];
}

type Shown =
  | ShownBeat
  | { readonly kind: "unfinished" }
  | { readonly kind: "placed" };

const NO_BEAT = { kind: "beat", beat: { parts: [], tags: [], display: [] } } as const satisfies Shown;

const shownBy = new WeakMap<Vm, Shown>();

const hostOf = new WeakMap<Vm, Host>();

const shownAfter = ({ stop }: RunResult, before: Shown): Shown => {
  switch (stop.kind) {
    case "beat":
      return { kind: "beat", beat: stop.beat };
    case "choices":
      return { ...(stop.caption ? { kind: "beat", beat: stop.caption } : NO_BEAT), choices: stop.choices };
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

const note = (vm: Vm, host: Host): void => {
  shownBy.set(vm, NO_BEAT);
  hostOf.set(vm, host);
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
  const setProgram = vm.setProgram.bind(vm);
  vm.setProgram = (update) => {
    const set = setProgram(update);
    if (set.ok) {
      shownBy.set(vm, NO_BEAT);
    }
    return set;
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
  vm.sibling = (siblingHost, options) => {
    const created = sibling(siblingHost, options);
    note(created.vm, siblingHost);
    return created;
  };
};

export const notingBeats = (backend: ProgramVmBackend): ProgramVmBackend => ({
  ...backend,
  create: (root, host, options, builtins) => {
    const created = backend.create(root, host, options, builtins);
    note(created.vm, host);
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
  toggleConsole: () => {},
  progress: () => {},
};

const quietly = (host: Host): Host => ({
  ...QUIET_HOST,
  unixTime: () => host.unixTime(),
  clock: () => host.clock(),
  localOffset: (unixTime) => host.localOffset(unixTime),
});

const failedReplay = (why: string): Error => new Error(`The story's beat cannot be replayed: ${why}.`);

const copyFrom = (vm: Vm, save: string): Vm => {
  const { vm: copy } = vm.sibling(quietly(hostOf.get(vm) ?? QUIET_HOST));
  const loaded = copy.loadSave(save);
  if (!loaded.ok) {
    throw failedReplay(loaded.failure.message);
  }
  return copy;
};

const replayedMenu = (vm: Vm): ShownBeat => {
  const began = vm.history().at(-1);
  const saved = began && vm.toSaveAt(began.snapshot, "", "history");
  if (!saved?.ok) {
    throw failedReplay("its history does not hold the point its menu began from");
  }
  const menu = shownAfter(copyFrom(vm, saved.save).run(), NO_BEAT);
  if (menu.kind !== "beat" || !menu.choices) {
    throw failedReplay("the point before its menu does not lead to it");
  }
  return menu;
};

const storyValuesOf = (vm: Vm): string => {
  const { values, frames } = vm.saveValues();
  return JSON.stringify([values, frames]);
};

const replayedBeat = (vm: Vm): ShownBeat => {
  const saved = vm.toSave("");
  if (!saved.ok) {
    throw failedReplay(saved.failure.kind);
  }
  const { at } = vm.standing();
  const values = storyValuesOf(vm);
  const copy = copyFrom(vm, saved.save);
  const standsAlike = (): boolean => copy.standing().at === at && storyValuesOf(copy) === values;
  const records = [...copy.history()];
  if (!records.at(-1)?.waited) {
    records.pop();
    const waiting = records.at(-1);
    if (!waiting?.waited || !copy.restore(waiting.snapshot).ok || !standsAlike()) {
      return NO_BEAT;
    }
  }
  const began = records.at(-2);
  if (!began) {
    const seed = seedOf(copy);
    copy.reset(typeof seed === "number" ? seed : undefined);
  } else if (!copy.restore(began.snapshot).ok) {
    throw failedReplay("the point it began from cannot be restored");
  }
  while (canRun(copy)) {
    const shown = shownAfter(copy.run(), NO_BEAT);
    if (shown.kind === "beat" && standsAlike()) {
      return shown;
    }
  }
  throw failedReplay(
    began
      ? "no beat after the point before it ends where the story stands"
      : "its history holds this beat alone, and a story run from its beginning does not reach it",
  );
};

const replayed = (vm: Vm): ShownBeat => {
  const before = steps;
  try {
    return vm.standing().status === "choosing" ? replayedMenu(vm) : replayedBeat(vm);
  } finally {
    steps = before;
  }
};

const shownIn = (vm: Vm): ShownBeat => {
  const shown = shownBy.get(vm);
  if (!shown) {
    throw new Error("This VM was not made by the VM factory, so nothing noted the beats it ran.");
  }
  if (shown.kind === "unfinished") {
    throw new Error("The story is inside a line, so it has no beat to read.");
  }
  return shown.kind === "placed" ? replayed(vm) : shown;
};

export const beatOf = (vm: Vm): Beat => shownIn(vm).beat;

export const beatText = (vm: Vm): string => plainText(beatOf(vm).parts);

export const canRun = (vm: Vm): boolean => {
  const { status } = vm.standing();
  return status === "ready" || status === "paused";
};

export const choicesOf = (vm: Vm): readonly Choice[] =>
  vm.standing().status === "choosing" ? (shownIn(vm).choices ?? replayed(vm).choices ?? []) : [];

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
