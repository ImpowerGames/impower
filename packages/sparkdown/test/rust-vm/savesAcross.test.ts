import { beforeAll, describe, expect, test } from "vitest";
import { hash32 } from "../../src/program/hash64";
import type { CreateVm, Failed, Host, LoadOptions, PackedProgram, ProgramUpdate, RunResult, SaveHeader, SnapshotId, Verdict, Vm, VmOptions, WatchedCapture } from "../../src/vm";
import { BuiltProgram } from "../corpus/BuiltProgram";
import { readCase, readExemptions, type CaseRef } from "../corpus/caseFiles";
import { caseIdOf, MAIN_FILE, type CorpusCase, type Step } from "../corpus/caseFormat";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CaseProgram } from "../corpus/CaseProgram";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { replayCase } from "../corpus/replayCase";
import { expectShownAsBefore, SAVED_DEFINITIONS } from "../vm/savedDefinitions";
import { createVmUnderTest } from "../vmUnderTest";
import { buildFolder, LISTED, loadRustVm, packedProgram, SKIPPED, surfaceOf, WASM_DIR } from "./rustVmUnderTest";

const SAVE_STEPS: ReadonlySet<Step["op"]> = new Set(["toSave", "toSaveAt", "canSaveAt", "loadSave"]);

const PLAYED_ON = 24;

const SAMPLE_PARTS = Number(process.env["SAVES_ACROSS_EVERY"] ?? 60);

const SAMPLE_PART = Number(process.env["SAVES_ACROSS_PART"] ?? 0);

const PLAY_DIFFERENTLY = [
  "branch-closure-capture/a-closure-after-a-choose-block-in-the-branch-reads-the-taken-ch-d0bdebdf",
  "branch-closure-capture/a-closure-after-a-choose-block-in-the-scene-reads-the-taken-cho-4235b847",
  "branch-closure-capture/a-closure-in-the-then-clause-reads-an-earlier-choice-s-local-of-4d6499b9",
];

const HOLD_A_MINUS_ZERO = ["story-output/a-number-shows-as-luau-writes-it-and-a-string-as-it-is-written"];

const CANNOT_BE_SAVED_BY_THE_TYPESCRIPT_VM = [
  "optional-parameter-arguments-3951/a-scene-passed-none",
  "story-flow/a-call-of-a-scene-from-outside-drops-them-and-returns-nothing",
  "story-flow/a-jump-through-a-variable-gives-the-arguments-it-writes-and-nil-9b359fc7",
  "story-flow/a-start-at-start-drops-them",
  "story-flow/a-start-at-start-late-drops-them",
];

const KNOWN_TO_DIFFER: ReadonlySet<string> = new Set([...PLAY_DIFFERENTLY, ...HOLD_A_MINUS_ZERO, ...CANNOT_BE_SAVED_BY_THE_TYPESCRIPT_VM]);

const LISTS_OTHER_VALUES: ReadonlySet<string> = new Set([
  "builtin-names-defined-by-script/calls-the-builtin-when-a-store-through-another-name-writes-some-7d560cb4",
  "builtin-names-defined-by-script/calls-the-new-value-a-scene-stores-through-another-name-of-the-5ce76fc8",
  "builtin-names-defined-by-script/is-read-from-a-global-stored-through-another-name-of-the-globals-table",
  "debug-info-frame-name/a-call-inside-an-if-block-of-a-closure-names-the-closure-not-the-block",
  "debug-info-frame-name/debug-traceback-inside-a-for-body-names-the-function",
  "debug-info-frame-name/debug-traceback-inside-an-if-block-names-the-function-not-the-block",
  "globals-alias-rebind/a-call-before-the-write",
  "globals-alias-rebind/a-field-write-through-a-local",
  "globals-alias-rebind/a-multiple-assignment-through-a-local",
  "globals-alias-rebind/a-rawset-through-a-local",
  "globals-alias-rebind/a-string-key-index-write-through-a-local",
  "globals-alias-rebind/a-write-of-another-name",
  "globals-alias-rebind/a-write-through-a-builtin-s-result",
  "globals-alias-rebind/a-write-through-a-conditional-s-value",
  "globals-alias-rebind/a-write-through-a-local-of-a-local",
  "globals-alias-rebind/a-write-through-a-stored-field",
  "globals-alias-rebind/a-write-through-a-table-s-field",
  "globals-alias-rebind/a-write-through-getfenv-s-result",
  "globals-alias-rebind/a-write-through-the-result-of-a-parenthesized-getfenv",
  "globals-alias-rebind/a-write-through-the-second-name-of-a-local",
  "globals-alias-rebind/a-write-through-what-pcall-of-getfenv-returns",
  "globals-alias-rebind/a-write-through-what-rawset-returns",
  "globals-alias-rebind/an-index-write-with-a-local-key-through-a-local",
  "local-time/ahead-of-utc",
  "local-time/at-utc",
  "local-time/behind-utc",
  "luau-differences/math-random-gives-whole-numbers-after-a-seed-with-a-fraction",
  "luau-differences/math-random-goes-on-drawing-after-a-seed-that-is-the-negative-o-c68f3fda",
  "luau-differences/math-random-goes-on-drawing-within-its-range-after-an-infinite-seed",
  "luau-differences/math-random-x-raises-luau-s-error",
  "luau-upstream/assert",
  "luau-upstream/attrib",
  "luau-upstream/basic",
  "luau-upstream/calls",
  "luau-upstream/constructs",
  "luau-upstream/debug",
  "luau-upstream/sort",
  "luau-upstream/tables",
  "luau-upstream/tmerror",
  "luau-upstream/utf8",
  "nil-of-held-definition-4299/is-kept-by-a-save-and-its-load-when-the-property-is-a-store",
  "nil-of-held-definition-4299/removes-an-item-for-good-in-a-table-that-a-store-keeps",
  "packed-luau-values-3220/keeps-a-define-table-s-number-string-and-byte-keys-when-it-hold-8141b3ce",
  "packed-luau-values-3220/packs-a-define-s-bracket-keys-and-its-name-lists-as-their-bytes",
  "packed-luau-values-3220/packs-a-library-constant-as-its-bytes",
  "packed-luau-values-3220/spreads-every-value-of-a-final-unkeyed-call-and-only-the-first-0df4512a",
  "partly-written-blocks-4467/is-joined-with-every-field-of-each-block-as-plain-tables-are",
  "partly-written-blocks-4467/over-a-held-definition-that-names-its-holder-is-joined-without-an-end",
  "partly-written-blocks-4467/over-a-stored-held-definition-that-names-its-holder-is-joined-w-7e051b29",
  "partly-written-blocks-4467/that-reach-themselves-through-the-kind-is-joined",
  "program-call-arguments/called-with-no-arguments-as-an-operand",
  "program-call-arguments/called-with-no-arguments-in-a-table",
  "program-call-arguments/called-with-two-arguments",
  "program-function-value-text/keeps-its-table-key-distinct-from-the-string-tostring-gives",
  "program-functions/is-a-key-of-its-own-apart-from-the-text-tostring-gives-it",
  "program-functions/marks-each-table-these-builtins-change-in-place-and-the-closed-83f7aac9",
  "program-functions/names-a-frame-inside-a-block-by-its-function-s-symbol",
  "program-functions/names-each-frame-by-its-function-s-symbol",
  "story-sequences/each-round-deals-each-arm-once-after-a-seed-with-a-fraction-who-cb474988",
]);

const LINES = 6;

const ONE_SNAPSHOT: ReadonlySet<string> = new Set([
  "canRestore",
  "restore",
  "loadSnapshot",
  "releaseSnapshot",
  "snapshotNeeds",
  "toSaveAt",
  "canSaveAt",
]);

const SAVED_BY_ROW = [
  "store named = {}",
  "store keyed = {}",
  "",
  "scene start",
  "  & named[tostring(1)] = \"text\"",
  "  & named[1] = \"number\"",
  "  & named[true] = \"yes\"",
  "  & keyed[named] = \"by table\"",
  "  First.",
  "  & seen = named[tostring(1)] .. \" \" .. named[1] .. \" \" .. named[true] .. \" \" .. (keyed[named] or \"none\")",
  "  {seen}",
  "end",
  "",
].join("\n");

const WALKS = [
  "define item { store weight = 1 }",
  "define item.axe { weight = 3 }",
  "define item.bow { weight = 2 }",
  "",
  "scene start",
  "  for name, member in instances(item) do",
  "    {name} {member.weight}.",
  "  end",
  "  for place, member in iinstances(item) do",
  "    {place} {member.weight}.",
  "  end",
  "  for place, code in utf8.codes(\"hi!\") do",
  "    {place} {code}.",
  "  end",
  "  for word in string.gmatch(\"é one two\", \"%S+\") do",
  "    Word {word}.",
  "  end",
  "  & item.axe.weight = 8",
  "  & made = new item.axe()",
  "  & made.weight = 9",
  "  Made {made.weight} {item.axe.weight}.",
  "  Then {made.weight} {item.axe.weight} {item.bow.weight}.",
  "end",
  "",
].join("\n");

const INSIDE = [
  "store same = false",
  "",
  "function make(n)",
  "  return function()",
  "    display(\"Inside \" .. n .. \".\")",
  "    same = debug.info(1, \"f\") == inside",
  "  end",
  "end",
  "",
  "store inside = make(1)",
  "",
  "scene start",
  "  Before.",
  "  & inside()",
  "  After {same}.",
  "end",
  "",
].join("\n");

const SHARED = [
  "store get = nil",
  "store got = nil",
  "store put = nil",
  "",
  "scene start",
  "  local x = 1",
  "  & get = function() return x end",
  "  <- options",
  "  Main {x}.",
  "  -> DONE",
  "  label options",
  "  & x = 2",
  "  & got = function() return x end",
  "  & put = function(value) x = value end",
  "  <- deeper",
  "  choose",
  "    + Shallow {x}",
  "      In {x} {get()} {got()}.",
  "      & x = 7",
  "      Then {x} {get()} {got()}.",
  "      -> later",
  "  end",
  "  -> DONE",
  "  label deeper",
  "  & x = 3",
  "  choose",
  "    + Deep {x}",
  "      -> DONE",
  "  end",
  "  -> DONE",
  "end",
  "",
  "scene later",
  "  Later {get()} {got()}.",
  "  & put(11)",
  "  Last {got()}.",
  "end",
  "",
].join("\n");

const SPENDS = [
  'store bag = { gold = 1 }',
  'store held = nil',
  'store nameless = nil',
  '',
  'function spare()',
  '  return 1',
  'end',
  '',
  'function pay()',
  '  bag.gold = bag.gold + 1',
  'end',
  '',
  'scene start',
  '  & held = spare',
  '  & nameless = function() return 2 end',
  '  One {bag.gold}.',
  '  & pay()',
  '  Two {bag.gold}.',
  '  & pay()',
  '  Three {bag.gold}.',
  '  Held {held ~= nil} {held == spare} {nameless ~= nil}.',
  '  & pay()',
  '  Last {bag.gold}.',
  'end',
  '',
].join("\n");

const HOLDS_BOW = [
  'define weapon { store power = 1, stats { reach = 3, deep { one = 1 } } }',
  'define weapon.axe { power = 4, wood = "oak", stats { reach = 5 }, quiver { size = 1 } }',
  'define weapon.bow { power = 2, wood = "yew", stats { reach = 9 }, quiver { size = 3 } }',
  'define soldier { store held = weapon.axe }',
  'define soldier.max { held = weapon.bow }',
  'override soldier.max { held { wood = "elm" } }',
  'store mine = weapon.bow',
  'store made = new weapon.bow()',
  'store part = weapon.bow.stats',
  'store own = new weapon.bow { quiver = { size = 4 } }',
  'store sheath = own.quiver',
  'scene start',
  '  One.',
  '  & soldier.max.held.power = 7',
  '  & mine.power = 8',
  '  & part.reach = 12',
  '  Two.',
  '  Held {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held["$type"]} {soldier.max.held["$name"]}.',
  '  Mine {mine.power} {mine["$type"]} {mine["$name"]} {mine == weapon.axe}.',
  '  Made {made.power} {made["$name"]}.',
  '  Part {part.reach} {part.deep.one} {part.extra} {sheath.size} {sheath.fresh}.',
  'end',
  '',
].join("\n");

type Operation = (...args: unknown[]) => unknown;

interface Saving {
  readonly ok: boolean;
  readonly save?: string;
  readonly watched?: readonly WatchedCapture[];
}

interface WrittenSave {
  readonly program: PackedProgram;
  readonly options: VmOptions | undefined;
  readonly updates?: readonly ProgramUpdate[];
  readonly save: string;
}

const EXEMPTED = readExemptions(CORPUS_ROOT);

const savesOf = (area: string, names: readonly string[]): CorpusCase[] =>
  names
    .filter((name) => !EXEMPTED.has(caseIdOf({ area, name })))
    .map((name) => readCase(CORPUS_ROOT, { area, name }))
    .filter((corpusCase) => corpusCase.steps.some((step) => SAVE_STEPS.has(step.op)));

const vmOf = <T>(created: { readonly ok: true; readonly vm: T } | Failed<{ readonly message: string }>): T => {
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  return created.vm;
};

const operation = (vm: Vm, name: string): Operation => {
  const held: unknown = Reflect.get(vm, name);
  if (typeof held !== "function") {
    throw new Error(`The VM has no operation ${name}.`);
  }
  return (...args) => Reflect.apply(held, vm, args);
};

const exchanging = (loads: Vm, writes: Vm, written: (save: string, updates: readonly ProgramUpdate[]) => void): Vm => {
  const updates: ProgramUpdate[] = [];
  const twins = new Map<SnapshotId, SnapshotId>();
  const lineages = new Map<number, number>();
  const ofTheText = (watched: readonly WatchedCapture[], inTheText: readonly WatchedCapture[]): WatchedCapture[] => {
    expect(inTheText.map(({ watch }) => watch)).toEqual(watched.map(({ watch }) => watch));
    return watched.map((entry, index) => {
      const { savedAs, lineage } = inTheText[index]!;
      lineages.set(entry.lineage, lineage);
      return { ...entry, savedAs };
    });
  };
  const ofTheWriter = ({ watched = [], ...rest }: LoadOptions = {}): LoadOptions => ({
    ...rest,
    watched: watched.map((entry) => ({ ...entry, lineage: lineages.get(entry.lineage) ?? entry.lineage })),
  });
  const twin = (snapshot: unknown): unknown => twins.get(snapshot as SnapshotId) ?? snapshot;
  const perform = (name: string, args: readonly unknown[]): unknown => {
    const answer = operation(loads, name)(...args);
    const [first, ...rest] = args;
    const mapped = ONE_SNAPSHOT.has(name)
      ? [twin(first), ...rest]
      : name === "snapshotsSize"
        ? [(first as SnapshotId[]).map(twin)]
        : name === "loadSave"
          ? [first, ofTheWriter(rest[0] as LoadOptions | undefined)]
          : args;
    const other = operation(writes, name)(...mapped);
    if (name === "setProgram") {
      updates.push(first as ProgramUpdate);
    } else if (name === "capture" || name === "captureBeat") {
      twins.set(answer as SnapshotId, other as SnapshotId);
    } else if (name === "history") {
      const records = other as ReturnType<Vm["history"]>;
      (answer as ReturnType<Vm["history"]>).forEach(({ snapshot }, index) => twins.set(snapshot, records[index]!.snapshot));
    } else if (name === "toSave" || name === "toSaveAt") {
      const saving = other as Saving;
      expect(saving.ok).toBe((answer as Saving).ok);
      if (saving.save !== undefined) {
        written(saving.save, [...updates]);
        const { watched = [] } = answer as Saving;
        return { ...(answer as Saving), save: saving.save, watched: ofTheText(watched, saving.watched ?? []) };
      }
    }
    return answer;
  };
  return new Proxy(loads, {
    get: (vm, name) => (typeof name === "string" && typeof Reflect.get(vm, name) === "function" ? (...args: unknown[]) => perform(name, args) : Reflect.get(vm, name)),
  });
};

const exchange =
  (loads: CreateVm, writes: CreateVm, saves: WrittenSave[]): CreateVm =>
  (program, host, options) => {
    const created = loads(program, host, options);
    if (!created.ok) {
      return created;
    }
    const silent: Host = { ...host, log: () => {} };
    const writer = vmOf(writes(program, silent, options));
    return { ...created, vm: exchanging(created.vm, writer, (save, updates) => saves.push({ program, options, updates, save })) };
  };

const playedOn = (create: CreateVm, { program, options, updates = [], save }: WrittenSave, runCount = PLAYED_ON) => {
  const vm = vmOf(create(program, CORPUS_HOST, options));
  for (const update of updates) {
    expect(vm.setProgram(update).ok).toBe(true);
  }
  const loaded = vm.loadSave(save);
  const history = vm.history().map(({ snapshot: _snapshot, ...record }) => record);
  const runs = Array.from({ length: runCount }, () => {
    const { stop, diagnostics, standing } = vm.run({ steps: 100_000 });
    if (stop.kind === "choices") {
      vm.choose(stop.choices.length - 1);
    }
    return { stop, diagnostics, standing };
  });
  return { loaded, history, runs };
};

const takeStep = (vm: Vm): RunResult["stop"] => {
  const { stop } = vm.run({ steps: 100_000 });
  if (stop.kind === "choices") {
    vm.choose(stop.choices.length - 1);
  }
  return stop;
};

const isSampled = (ref: CaseRef): boolean => (hash32(caseIdOf(ref)) >>> 0) % SAMPLE_PARTS === SAMPLE_PART;

const programNamed = (id: string): PackedProgram => {
  const [area, name] = id.split("/");
  return packedProgram({ area: area!, name: name! });
};

const saveOf = (vm: Vm): string | null => {
  const saved = vm.toSave("");
  return saved.ok ? saved.save : null;
};

const valuesOf = (vm: Vm) => {
  const { values, frames, ...held } = vm.saveValues();
  return {
    values: Object.fromEntries(values.map(({ key, value }) => [key, value])),
    frames: frames.map(({ flow, ...frame }) => ({ flow: flow || null, ...frame })),
    ...held,
  };
};

const loadedValuesOf = (create: CreateVm, { program, options, save }: WrittenSave) => {
  const vm = vmOf(create(program, CORPUS_HOST, options));
  expect(vm.loadSaveValues(save)).toEqual({ ok: true });
  return valuesOf(vm);
};

const headerOf = (vm: Vm, save: string): SaveHeader => {
  const parsed = vm.parseSave(save);
  if (!parsed.ok) {
    throw new Error(parsed.failure.message);
  }
  return parsed.header;
};

describe.skipIf(!WASM_DIR)(
  WASM_DIR ? "saves that one VM writes and the other loads" : `saves that one VM writes and the other loads ${SKIPPED}`,
  () => {
    let createRustVm: CreateVm;

    beforeAll(async () => {
      createRustVm = surfaceOf(await loadRustVm(WASM_DIR!));
    });

    const replayAcross = (corpusCase: CorpusCase, loads: CreateVm, writes: CreateVm): WrittenSave[] => {
      const ref: CaseRef = corpusCase;
      const built = new BuiltProgram(buildFolder(ref), new Set(corpusCase.project.keys()));
      const saves: WrittenSave[] = [];
      replayCase(corpusCase, built, exchange(loads, writes, saves));
      return saves;
    };

    test.each([...LISTED].filter(([area, names]) => savesOf(area, names).length > 0))(
      "in each save case of %s that the ratchet lists name, a save goes on as recorded in the other VM, and alike in both",
      (area, names) => {
        for (const corpusCase of savesOf(area, names)) {
          const byTheRustVm = replayAcross(corpusCase, createVmUnderTest, createRustVm);
          const byTheTypescriptVm = replayAcross(corpusCase, createRustVm, createVmUnderTest);

          expect(byTheRustVm.length, corpusCase.name).toBe(byTheTypescriptVm.length);
          byTheTypescriptVm.forEach((save, index) => {
            const byRust = byTheRustVm[index]!;
            const inTypescript = playedOn(createVmUnderTest, save);
            expect(playedOn(createRustVm, save), corpusCase.name).toEqual(inTypescript);
            expect(playedOn(createVmUnderTest, byRust), corpusCase.name).toEqual(inTypescript);
            expect(playedOn(createRustVm, byRust), corpusCase.name).toEqual(inTypescript);
          });
        }
      },
      600_000,
    );

    const goesOnAlike = (program: PackedProgram, lines: number, name: string, listsValuesAlike = true): number => {
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => vmOf(create(program, CORPUS_HOST)));
      const saves: [string | null, string | null][] = [];
      for (let line = 0; line < lines; line += 1) {
        saves.push([saveOf(rust!), saveOf(typescript!)]);
        if (listsValuesAlike) {
          expect(valuesOf(rust!), `${name}, line ${line}, the values`).toEqual(valuesOf(typescript!));
        }
        takeStep(rust!);
        takeStep(typescript!);
      }
      saves.forEach(([byRust, byTypescript], line) => {
        expect(byRust === null, `${name}, line ${line}`).toBe(byTypescript === null);
        if (byRust === null || byTypescript === null) {
          return;
        }
        const written = (save: string): WrittenSave => ({ program, options: undefined, save });
        if (listsValuesAlike) {
          const values = loadedValuesOf(createVmUnderTest, written(byTypescript));
          expect(loadedValuesOf(createRustVm, written(byTypescript)), `${name}, line ${line}, the loaded values`).toEqual(values);
          expect(loadedValuesOf(createRustVm, written(byRust)), `${name}, line ${line}, the loaded values of its own save`).toEqual(values);
        }
        const expected = playedOn(createVmUnderTest, written(byTypescript), 3);
        expect(playedOn(createRustVm, written(byTypescript), 3), `${name}, line ${line}, by the TypeScript VM in the Rust VM`).toEqual(expected);
        expect(playedOn(createVmUnderTest, written(byRust), 3), `${name}, line ${line}, by the Rust VM in the TypeScript VM`).toEqual(expected);
        expect(playedOn(createRustVm, written(byRust), 3), `${name}, line ${line}, by the Rust VM in the Rust VM`).toEqual(expected);
      });
      return saves.length;
    };

    test("a save written between any two lines of a program of the corpus goes on alike in both VMs, whichever wrote it", () => {
      const cases = [...LISTED].flatMap(([area, names]) => names.map((name): CaseRef => ({ area, name })));
      const listed = cases.filter((ref) => !EXEMPTED.has(caseIdOf(ref)) && !KNOWN_TO_DIFFER.has(caseIdOf(ref)));
      let saves = 0;
      for (const ref of listed.filter(isSampled)) {
        const id = caseIdOf(ref);
        saves += goesOnAlike(packedProgram(ref), LINES, id, !LISTS_OTHER_VALUES.has(id));
      }

      expect(saves).toBeGreaterThan(500);
    }, 1_800_000);

    test.each(PLAY_DIFFERENTLY)("%s plays on differently in the two VMs with no save", (id) => {
      const program = programNamed(id);
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create(program, CORPUS_HOST));
        return Array.from({ length: LINES }, () => takeStep(vm));
      });

      expect(rust).not.toEqual(typescript);
    });

    test.each(HOLD_A_MINUS_ZERO)("%s goes on alike in both VMs but for the minus zero, which a save of the TypeScript VM has as zero", (id) => {
      const program = programNamed(id);
      const [byRust, byTypescript] = [createRustVm, createVmUnderTest].map((create) => saveOf(vmOf(create(program, CORPUS_HOST)))!);
      const goneOn = (create: CreateVm, save: string) => JSON.stringify(playedOn(create, { program, options: undefined, save }, 3));
      const [withIt, without] = [goneOn(createRustVm, byRust!), goneOn(createVmUnderTest, byTypescript!)];

      expect(withIt).not.toBe(without);
      expect(withIt.replaceAll("-0", "0")).toBe(without);
    });

    test.each(CANNOT_BE_SAVED_BY_THE_TYPESCRIPT_VM)("%s is saved by the Rust VM alone", (id) => {
      const program = programNamed(id);
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => vmOf(create(program, CORPUS_HOST)));
      const thrown = Array.from({ length: LINES }, () => {
        expect(saveOf(rust!)).not.toBeNull();
        takeStep(rust!);
        try {
          saveOf(typescript!);
          return null;
        } catch (error) {
          return (error as Error).message;
        } finally {
          takeStep(typescript!);
        }
      });

      expect(thrown).toContain("Failed to convert runtime object to Json token: null");
    });

    test("a save written inside a loop over definitions or characters goes on alike in both VMs, and keeps what a definition and an instance store", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, WALKS]])).whole;
      const vm = vmOf(createRustVm(program, CORPUS_HOST));
      const shown = Array.from({ length: 12 }, () => {
        const stop = takeStep(vm);
        return stop.kind === "beat" ? stop.beat.parts.map((part) => ("text" in part ? part.text : "")).join("") : stop.kind;
      });

      expect(shown).toEqual([
        ...["axe 3.\n", "bow 2.\n", "1 3.\n", "2 2.\n", "1 104.\n", "2 105.\n", "3 33.\n"],
        ...["Word é.\n", "Word one.\n", "Word two.\n"],
        ...["Made 9 8.\n", "Then 9 8 2.\n"],
      ]);
      expect(goesOnAlike(program, 13, "the walks")).toBe(13);
    });

    test("a save goes on alike in both VMs where a definition stores a field under bytes that are no text", () => {
      const ref: CaseRef = { area: "packed-luau-values-3220", name: "packs-a-define-s-bracket-keys-and-its-name-lists-as-their-bytes" };

      expect(goesOnAlike(packedProgram(ref), 2, ref.name, false)).toBe(2);
    });

    test("a save written once a choice of a thread was taken goes on alike in both VMs where several functions captured the thread's local", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, SHARED]])).whole;
      const vm = vmOf(createRustVm(program, CORPUS_HOST));
      const shown = Array.from({ length: 7 }, () => {
        const stop = takeStep(vm);
        return stop.kind === "beat" ? stop.beat.parts.map((part) => ("text" in part ? part.text : "")).join("") : stop.kind;
      });

      expect(shown).toEqual(["Main 1.\n", "choices", "Shallow 2\n", "In 2 2 2.\n", "Then 7 7 7.\n", "Later 7 7.\n", "Last 11.\n"]);
      expect(goesOnAlike(program, 8, "the shared local")).toBe(8);
    });

    test("a load that takes a choice again takes the verdicts on the conditions it meets in both VMs, and leaves one on the menu waiting", () => {
      const program = packedProgram({ area: "choices", name: "cond-guards-filter-which-choices-appear" });
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create(program, CORPUS_HOST));
        const conditions: RunResult["conditions"][number][] = [];
        let { stop, conditions: met } = vm.run();
        for (conditions.push(...met); stop.kind !== "choices"; conditions.push(...met)) {
          ({ stop, conditions: met } = vm.run());
        }
        vm.choose(0);
        const save = saveOf(vm)!;
        const guard = conditions.find((condition) => condition.value)!.site;
        const last = stop.choices[stop.choices.length - 1]!.address;
        const verdicts: Verdict[] = [
          { kind: "condition", site: guard, value: false },
          { kind: "choice", site: stop.site!, choice: last },
        ];
        return verdicts.map((verdict) => {
          const loading = vmOf(create(program, CORPUS_HOST));
          loading.setDecisions([verdict]);
          const loaded = loading.loadSave(save);
          return { loaded, cursors: loading.decisionCursors() };
        });
      });

      expect(rust).toEqual(typescript);
      expect(rust).toMatchObject([
        { loaded: { report: { chosen: "unplaced", exact: false }, chose: null }, cursors: { taken: 1 } },
        { loaded: { report: { chosen: "taken", exact: true }, chose: { index: 0 } }, cursors: { taken: 0 } },
      ]);
    });

    test("a save that holds beats from before an update of the program goes on alike in both VMs", () => {
      const edited = SPENDS.replace("  Two {bag.gold}.", "  Two {bag.gold} then.\n  Between.")
        .replace("store held = nil", "store held = nil\nstore late = { gold = 7 }")
        .replace("function spare()\n  return 1\nend\n\n", "")
        .replace("  & held = spare\n", "")
        .replace("{held == spare}", "{late.gold}");
      const source = new CaseProgram(new Map([[MAIN_FILE, SPENDS]]), new Map([["edit", new Map([[MAIN_FILE, edited]])]]));
      const before = source.whole;
      const update = source.update(0, "edit");
      const after = source.whole;
      const saves = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create(before, CORPUS_HOST));
        vm.run();
        vm.run();
        expect(vm.setProgram(update).ok).toBe(true);
        const history = vm.history();
        expect(vm.restore(history[history.length - 1]!.snapshot).ok).toBe(true);
        vm.run();
        return saveOf(vm)!;
      });
      const written = saves.map((save): WrittenSave => ({ program: after, options: undefined, save }));
      const expected = playedOn(createVmUnderTest, written[1]!, 6);

      expect(expected.loaded).toMatchObject({ ok: true, report: { beat: 2, beats: 3, exact: true } });
      expect(playedOn(createRustVm, written[1]!, 6)).toEqual(expected);
      expect(playedOn(createVmUnderTest, written[0]!, 6)).toEqual(expected);
      expect(playedOn(createRustVm, written[0]!, 6)).toEqual(expected);
    });

    test("what a story holds of a definition goes on alike in both VMs once an edit removed the definition", () => {
      const edited = HOLDS_BOW.replace(/define weapon\.bow .*\n/, "")
        .replaceAll("weapon.bow", "weapon.axe")
        .replace("reach = 3,", "reach = 3, extra = 6,")
        .replace("size = 1", "size = 1, fresh = 5");
      const source = new CaseProgram(new Map([[MAIN_FILE, HOLDS_BOW]]), new Map([["edit", new Map([[MAIN_FILE, edited]])]]));
      const before = source.whole;
      source.update(0, "edit");
      const after = source.whole;
      const saves = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create(before, CORPUS_HOST));
        vm.run();
        vm.run();
        return saveOf(vm)!;
      });
      const written = saves.map((save): WrittenSave => ({ program: after, options: undefined, save }));
      const expected = playedOn(createVmUnderTest, written[1]!, 4);

      expect(expected.loaded).toMatchObject({ ok: true, report: { beat: 2, beats: 3, exact: true, warnings: [] } });
      expect(playedOn(createRustVm, written[1]!, 4)).toEqual(expected);
      expect(playedOn(createVmUnderTest, written[0]!, 4)).toEqual(expected);
      expect(playedOn(createRustVm, written[0]!, 4)).toEqual(expected);
    });

    test.each(SAVED_DEFINITIONS)("a story that loads a save shows $what as the story that was saved did, whichever VM wrote it", (saved) => {
      for (const writes of [createRustVm, createVmUnderTest]) {
        for (const loads of [createRustVm, createVmUnderTest]) {
          expectShownAsBefore(saved, writes, loads);
        }
      }
    });

    test("a save of the Rust VM names the same format and engine as one of the TypeScript VM", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, "scene start\n  Hi.\nend\n"]])).whole;
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => vmOf(create(program, CORPUS_HOST)));
      const [byRust, byTypescript] = [rust!, typescript!].map((vm) => vm.toSave("1.2.0"));
      if (!byRust!.ok || !byTypescript!.ok) {
        throw new Error("A story that stands at its start was not saved.");
      }

      expect(byRust!.watched).toEqual([]);
      expect(headerOf(typescript!, byRust!.save)).toEqual(headerOf(rust!, byTypescript!.save));
      expect(headerOf(rust!, byRust!.save)).toEqual({ ...headerOf(rust!, byTypescript!.save), gameVersion: "1.2.0" });
    });

    test("a save of the Rust VM keeps the kind of a table's keys in the Rust VM and loads in the TypeScript VM", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, SAVED_BY_ROW]])).whole;
      const vm = vmOf(createRustVm(program, CORPUS_HOST));
      vm.run();
      const saved = vm.toSave("");
      const next = vm.run().stop;
      if (!saved.ok) {
        throw new Error(saved.failure.kind);
      }

      const again = playedOn(createRustVm, { program, options: undefined, save: saved.save });

      expect(next).toMatchObject({ beat: { parts: [{ kind: "text", text: "text number yes by table\n" }] } });
      expect(again.runs[0]!.stop).toEqual(next);
      expect(playedOn(createVmUnderTest, { program, options: undefined, save: saved.save }).loaded.ok).toBe(true);
    });

    test("a save of the Rust VM written inside a function keeps the closure it was called through", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, INSIDE]])).whole;
      const vm = vmOf(createRustVm(program, CORPUS_HOST));
      vm.run();
      const inside = vm.run().stop;
      const save = saveOf(vm);
      const after = vm.run().stop;

      expect(inside).toMatchObject({ beat: { parts: [{ text: "Inside 1.\n" }] } });
      expect(after).toMatchObject({ beat: { parts: [{ text: "After true.\n" }] } });
      expect(playedOn(createRustVm, { program, options: undefined, save: save! }).runs[0]!.stop).toEqual(after);
    });

    test("a text that is no save, a save of a later format and a save with no place are refused as the TypeScript VM refuses them", () => {
      const program = (story: string) => new CaseProgram(new Map([[MAIN_FILE, story]])).whole;
      const other = program("store coins = 1\n");
      const written = vmOf(createVmUnderTest(program("scene start\n  Hi.\n  Bye.\nend\n"), CORPUS_HOST));
      written.run();
      const saved = written.toSave("");
      if (!saved.ok) {
        throw new Error(saved.failure.kind);
      }
      const newer = saved.save.replace(/"format":\d+/, '"format":99');
      const answersOf = (create: CreateVm) => {
        const vm = vmOf(create(other, CORPUS_HOST));
        return ["", "{}", newer, saved.save].flatMap((save) => [vm.parseSave(save).ok, vm.checkSave(save), vm.loadSave(save)]);
      };

      const byTheRustVm = answersOf(createRustVm);

      expect(newer).not.toBe(saved.save);
      expect(byTheRustVm).toMatchObject([
        ...[false, { failure: { kind: "unreadable" } }, { failure: { kind: "unreadable" } }],
        ...[false, { failure: { kind: "unreadable" } }, { failure: { kind: "unreadable" } }],
        ...[false, { failure: { kind: "newerFormat", format: 99 } }, { failure: { kind: "newerFormat", format: 99 } }],
        ...[true, { failure: { kind: "unplaced" } }, { failure: { kind: "unplaced" } }],
      ]);
      expect(byTheRustVm).toEqual(answersOf(createVmUnderTest));
    });
  },
);
