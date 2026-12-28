import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import type { ProgramAddress } from "../../src/compiler/types/programAddress";
import { rustVmOver, type CreateRustVm, type RustVmModule } from "../../src/rust-vm/RustVm";
import type { CreateVm, Host, RunResult, Vm } from "../../src/vm";
import { BuiltProgram } from "../corpus/BuiltProgram";
import { readCase, type CaseRef } from "../corpus/caseFiles";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { replayCase } from "../corpus/replayCase";
import { createVmUnderTest } from "../vmUnderTest";

const WASM_DIR = process.env["SPARK_VM_WASM_DIR"];

const PLAIN_LINE: CaseRef = { area: "smoke", name: "scenes-without-explicit-done-auto-terminate-cleanly" };

const CALLS_UNJOINED: CaseRef = {
  area: "leading-glue-intent",
  name: "in-a-block-body-where-the-line-break-stays-834a73d8",
};

interface WasmGlue extends RustVmModule {
  default(input: { module_or_path: WebAssembly.Module }): Promise<unknown>;
}

interface Played {
  run(): RunResult;
  start(): unknown;
}

const buildFolder = (ref: CaseRef): string => join(CORPUS_ROOT, "build", ref.area, ref.name);

const packedProgram = (ref: CaseRef): Uint8Array => new Uint8Array(readFileSync(join(buildFolder(ref), "program.bin")));

const surfaceOf =
  (create: CreateRustVm): CreateVm =>
  (program, host, options) => {
    if (options !== undefined) {
      throw new Error("The Rust VM takes no construction options yet.");
    }
    const created = create(program, host);
    if (!created.ok) {
      return created;
    }
    const vm: Pick<Vm, "standing" | "run"> = {
      standing: () => created.vm.standing(),
      run: (runOptions = {}) => {
        if (Object.keys(runOptions).length > 0) {
          throw new Error("The Rust VM takes no run options yet.");
        }
        return created.vm.run();
      },
    };
    return { ...created, vm: vm as Vm };
  };

describe.skipIf(!WASM_DIR)(
  WASM_DIR
    ? "the Rust VM through its development wasm build"
    : "the Rust VM through wasm SKIPPED: SPARK_VM_WASM_DIR names no wasm-bindgen output of spark-vm-wasm, which the Rust workflow builds",
  () => {
    let createRustVm: CreateRustVm;

    beforeAll(async () => {
      const folder = WASM_DIR!;
      const glue = (await import(/* @vite-ignore */ pathToFileURL(join(folder, "spark_vm_wasm.js")).href)) as WasmGlue;
      const module = await WebAssembly.compile(readFileSync(join(folder, "spark_vm_wasm_bg.wasm")));
      await glue.default({ module_or_path: module });
      createRustVm = rustVmOver(glue);
    });

    test("plays a line of plain text and then the ending, as the corpus records", () => {
      const corpusCase = readCase(CORPUS_ROOT, PLAIN_LINE);
      const built = new BuiltProgram(buildFolder(PLAIN_LINE), new Set(corpusCase.project.keys()));

      expect(corpusCase.steps.map((step) => step.op)).toEqual(["createVm", "standing", "run", "run"]);
      replayCase(corpusCase, built, surfaceOf(createRustVm));
    });

    test("returns from each run what the TypeScript VM returns, the fields no case records among them", () => {
      const program = packedProgram(PLAIN_LINE);
      const rust = createRustVm(program, CORPUS_HOST);
      const typescript = createVmUnderTest(program, CORPUS_HOST);
      if (!rust.ok || !typescript.ok) {
        throw new Error("A VM made no story of the case's program.");
      }

      const runs = (vm: { run(): RunResult }): RunResult[] => [vm.run(), vm.run(), vm.run()];

      expect(runs(rust.vm)).toEqual(runs(typescript.vm));
    });

    test("answers bytes that are no packed program with a failure, and throws nothing", () => {
      const created = createRustVm(new TextEncoder().encode("a story"), CORPUS_HOST);

      expect(created).toEqual({
        ok: false,
        failure: {
          kind: "malformed",
          message: "The bytes do not begin with the packed program's signature, SPARKPGM.",
        },
      });
    });

    test("answers a program that calls a library function it lacks with the function's name", () => {
      const created = createRustVm(packedProgram(CALLS_UNJOINED), CORPUS_HOST);

      expect(created).toEqual({
        ok: false,
        failure: {
          kind: "unknownFunction",
          name: "__unjoined",
          message: "The program calls the library function `__unjoined`, which this VM does not have.",
        },
      });
    });

    test("tells its host of its progress once in every 1,024 instructions, where the TypeScript VM does", () => {
      const heardOver = (playOn: (host: Host) => Played): (ProgramAddress | null)[] => {
        const heard: (ProgramAddress | null)[] = [];
        const played = playOn({ ...CORPUS_HOST, progress: (at) => heard.push(at) });
        for (let plays = 0; plays < 128; plays += 1) {
          played.run();
          expect(played.run().stop.kind).toBe("ended");
          played.start();
        }
        return heard;
      };
      const program = packedProgram(PLAIN_LINE);

      const overRust = heardOver((host) => {
        const created = createRustVm(program, host);
        if (!created.ok) {
          throw new Error(created.failure.message);
        }
        return created.vm;
      });
      const overTypescript = heardOver((host) => {
        const created = createVmUnderTest(program, host);
        if (!created.ok) {
          throw new Error(created.failure.message);
        }
        return { run: () => created.vm.run(), start: () => created.vm.start({ kind: "beginning" }) };
      });

      expect(overRust).toEqual([2 * 2 ** 21]);
      expect(overRust).toEqual(overTypescript);
    });
  },
);
