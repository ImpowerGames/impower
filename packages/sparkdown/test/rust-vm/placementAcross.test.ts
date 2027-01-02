import { isDeepStrictEqual } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { hash32 } from "../../src/program/hash64";
import type { CreateVm, Failed, PackedProgram, RunResult, Vm } from "../../src/vm";
import { readCase, readExemptions, type CaseRef } from "../corpus/caseFiles";
import { caseIdOf, MAIN_FILE } from "../corpus/caseFormat";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CaseProgram } from "../corpus/CaseProgram";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { createVmUnderTest } from "../vmUnderTest";
import { LISTED, loadRustVm, packedProgram, SKIPPED, surfaceOf, WASM_DIR } from "./rustVmUnderTest";
import { editsOf } from "./scriptEdits";

const SAMPLE_PARTS = Number(process.env["PLACEMENT_ACROSS_EVERY"] ?? 600);

const SAMPLE_PART = Number(process.env["PLACEMENT_ACROSS_PART"] ?? 0);

const LINES = 6;

const SCOPES_MOVE: ReadonlySet<string> = new Set(["lines put under a condition", "lines put in a loop", "lines taken out of a block"]);

const PLAYED_ON = 4;

const vmOf = (create: CreateVm, program: PackedProgram): Vm => {
  const created = create(program, CORPUS_HOST) as { readonly ok: true; readonly vm: Vm } | Failed<{ readonly message: string }>;
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  return created.vm;
};

const takeStep = (vm: Vm): RunResult => {
  const ran = vm.run({ steps: 100_000 });
  if (ran.stop.kind === "choices") {
    vm.choose(ran.stop.choices.length - 1);
  }
  return ran;
};

interface Saved {
  readonly save: string;
  readonly instruction: string | null;
  readonly statement: string | null;
}

const saveOf = (vm: Vm): string | null => {
  try {
    const saved = vm.toSave("");
    return saved.ok ? saved.save : null;
  } catch {
    return null;
  }
};

const savesOf = (create: CreateVm, program: PackedProgram): (Saved | null)[] => {
  const vm = vmOf(create, program);
  return Array.from({ length: LINES }, () => {
    takeStep(vm);
    const save = saveOf(vm);
    const at = vm.standing().at;
    const placed = at !== null && at >= 0;
    return save === null
      ? null
      : { save, instruction: placed ? vm.savedInstruction(at) : null, statement: placed ? vm.savedStatement(at) : null };
  });
};

const goneOn = (create: CreateVm, program: PackedProgram, { save, instruction, statement }: Saved) => {
  const vm = vmOf(create, program);
  const places = [instruction && vm.placeSavedInstruction(instruction), statement && vm.placeSavedStatement(statement)];
  const loaded = vm.loadSave(save);
  const history = vm.history().map(({ snapshot: _snapshot, ...record }) => record);
  const runs = Array.from({ length: PLAYED_ON }, () => {
    const { stop, diagnostics, standing } = takeStep(vm);
    return { stop, diagnostics: diagnostics.map(({ severity }) => severity), standing };
  });
  return { loaded, history, runs, places };
};

const edited = (text: string): PackedProgram | null => {
  try {
    return new CaseProgram(new Map([[MAIN_FILE, text]])).whole;
  } catch {
    return null;
  }
};

describe.skipIf(!WASM_DIR)(
  WASM_DIR ? "saves placed in an edited program by each VM" : `saves placed in an edited program by each VM ${SKIPPED}`,
  () => {
    let createRustVm: CreateVm;

    beforeAll(async () => {
      createRustVm = surfaceOf(await loadRustVm(WASM_DIR!));
    });

    test("a save loads alike in both VMs into a program that was edited since, whichever wrote it", () => {
      const exempted = readExemptions(CORPUS_ROOT);
      const cases = [...LISTED].flatMap(([area, names]) => names.map((name): CaseRef => ({ area, name })));
      const sampled = cases.filter((ref) => !exempted.has(caseIdOf(ref)) && (hash32(`placed ${caseIdOf(ref)}`) >>> 0) % SAMPLE_PARTS === SAMPLE_PART);
      let held = 0;
      const failures: string[] = [];
      for (const ref of sampled) {
        const project = readCase(CORPUS_ROOT, ref).project;
        const text = project.get(MAIN_FILE)!;
        if (project.size > 1) {
          continue;
        }
        const program = packedProgram(ref);
        const byRust = savesOf(createRustVm, program);
        const byTypescript = savesOf(createVmUnderTest, program);
        for (const { kind, text: changed } of editsOf(text, hash32(caseIdOf(ref)))) {
          const now = edited(changed);
          if (!now) {
            continue;
          }
          byTypescript.forEach((save, line) => {
            const other = byRust[line];
            if (!save || !other) {
              return;
            }
            const expected = goneOn(createVmUnderTest, now, save);
            const inRust = goneOn(createRustVm, now, save);
            held += 1;
            for (const [name, found, like, playsOnAlike] of [
              ["by TS in Rust", inRust, expected, !SCOPES_MOVE.has(kind)],
              ["by Rust in TS", goneOn(createVmUnderTest, now, other), expected, true],
              ["by Rust in Rust", goneOn(createRustVm, now, other), inRust, true],
            ] as const) {
              const held = ({ runs, ...told }: typeof found) => (playsOnAlike ? { runs, ...told } : told);
              if (!isDeepStrictEqual(held(found), held(like))) {
                failures.push(`${caseIdOf(ref)} ${kind} ${line} ${name}`);
              }
            }
          });
        }
      }

      expect(failures).toEqual([]);
      expect(held).toBeGreaterThan(300);
    }, 3_600_000);
  },
);
