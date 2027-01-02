import { appendFileSync } from "node:fs";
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

const REPORT = process.env["PLACEMENT_ACROSS_REPORT"];

const LINES = 6;

const SCOPES_MOVE: ReadonlySet<string> = new Set(["lines put under a condition", "lines put in a loop"]);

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

const playsOnAlike = (kind: string): boolean => !SCOPES_MOVE.has(kind);

const goneOn = (create: CreateVm, program: PackedProgram, { save, instruction, statement }: Saved, kind: string) => {
  const vm = vmOf(create, program);
  const places = [instruction && vm.placeSavedInstruction(instruction), statement && vm.placeSavedStatement(statement)];
  const loaded = vm.loadSave(save);
  const history = vm.history().map(({ snapshot: _snapshot, ...record }) => record);
  const runs = Array.from({ length: playsOnAlike(kind) ? PLAYED_ON : 0 }, () => {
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
      const counts = { placed: 0, warned: 0, refused: 0 };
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
            const expected = goneOn(createVmUnderTest, now, save, kind);
            if (!expected.loaded.ok) {
              counts.refused += 1;
            } else if (expected.loaded.report.warnings.length > 0) {
              counts.warned += 1;
            } else {
              counts.placed += 1;
            }
            for (const [name, create, text] of [
              ["by TS in Rust", createRustVm, save],
              ["by Rust in TS", createVmUnderTest, other],
              ["by Rust in Rust", createRustVm, other],
            ] as const) {
              const found = goneOn(create, now, text, kind);
              if (!isDeepStrictEqual(found, expected)) {
                const failure = { id: caseIdOf(ref), kind, line, name, script: changed, was: project.get(MAIN_FILE), expected, found };
                failures.push(`${caseIdOf(ref)} ${kind} ${line} ${name}`);
                if (REPORT) {
                  appendFileSync(REPORT, `${JSON.stringify(failure)}\n`);
                }
              }
            }
          });
        }
      }
      if (REPORT) {
        appendFileSync(REPORT, `${JSON.stringify({ counts, failures: failures.length, cases: sampled.length })}\n`);
      }

      expect(failures).toEqual([]);
      expect(Object.values(counts).every((count) => count > 0)).toBe(true);
    }, 3_600_000);
  },
);
