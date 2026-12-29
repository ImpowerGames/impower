import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import type { ProgramAddress } from "../../src/compiler/types/programAddress";
import { rustVmOver, type CreateRustVm, type RustVmModule } from "../../src/rust-vm/RustVm";
import type { CreateVm, Host, RunResult, Standing, Vm } from "../../src/vm";
import { BuiltProgram } from "../corpus/BuiltProgram";
import { MAIN_FILE } from "../corpus/caseFormat";
import { readCase, type CaseRef } from "../corpus/caseFiles";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CaseProgram } from "../corpus/CaseProgram";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { replayCase } from "../corpus/replayCase";
import { createVmUnderTest } from "../vmUnderTest";

const WASM_DIR = process.env["SPARK_VM_WASM_DIR"];

const PLAIN_LINE: CaseRef = { area: "smoke", name: "scenes-without-explicit-done-auto-terminate-cleanly" };

const CALLS_UNJOINED: CaseRef = {
  area: "leading-glue-intent",
  name: "in-a-block-body-where-the-line-break-stays-834a73d8",
};

const PLAYS_TO_A_PROGRESS_CALL = 128;

const DECLARES = [
  "function count(n)",
  "  if n == 0 then",
  "    return 0",
  "  end",
  "  return 1 + count(n - 1)",
  "end",
  "",
  "store total = count(400)",
  "store missing = nothing.field",
  "",
].join("\n");

const NOT_REENTRANT = "A host function called the story VM that is calling it, and a VM is not re-entrant.";

interface WasmGlue extends RustVmModule {
  default(input: { module_or_path: WebAssembly.Module }): Promise<unknown>;
}

interface Played {
  run(): RunResult;
  start(): unknown;
  standing(): Standing;
}

type PlayOn = (host: Host) => Played;

const buildFolder = (ref: CaseRef): string => join(CORPUS_ROOT, "build", ref.area, ref.name);

const packedProgram = (ref: CaseRef): Uint8Array => new Uint8Array(readFileSync(join(buildFolder(ref), "program.bin")));

const declaringProgram = (): Uint8Array => new CaseProgram(new Map([[MAIN_FILE, DECLARES]])).whole;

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

const onTypescript: PlayOn = (host) => {
  const created = createVmUnderTest(packedProgram(PLAIN_LINE), host);
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  const { vm } = created;
  return { run: () => vm.run(), start: () => vm.start({ kind: "beginning" }), standing: () => vm.standing() };
};

const playUpToTheProgressCall = (played: Played): void => {
  for (let plays = 1; plays < PLAYS_TO_A_PROGRESS_CALL; plays += 1) {
    played.run();
    played.run();
    played.start();
  }
  played.run();
};

const thrownBy = (work: () => unknown): unknown => {
  try {
    work();
  } catch (thrown) {
    return thrown;
  }
  throw new Error("Nothing was thrown.");
};

const lineAfterAStart = (played: Played): RunResult["stop"] => {
  played.start();
  return played.run().stop;
};

describe.skipIf(!WASM_DIR)(
  WASM_DIR
    ? "the Rust VM through its development wasm build"
    : "the Rust VM through wasm SKIPPED: SPARK_VM_WASM_DIR names no wasm-bindgen output of spark-vm-wasm, which the Rust workflow builds",
  () => {
    let createRustVm: CreateRustVm;

    const onRust: PlayOn = (host) => {
      const created = createRustVm(packedProgram(PLAIN_LINE), host);
      if (!created.ok) {
        throw new Error(created.failure.message);
      }
      return created.vm;
    };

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
      const runs = (played: Played): RunResult[] => [played.run(), played.run(), played.run()];

      expect(runs(onRust(CORPUS_HOST))).toEqual(runs(onTypescript(CORPUS_HOST)));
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
      const heardOn = (playOn: PlayOn): (ProgramAddress | null)[] => {
        const heard: (ProgramAddress | null)[] = [];
        const played = playOn({ ...CORPUS_HOST, progress: (at) => heard.push(at) });
        playUpToTheProgressCall(played);
        expect(played.run().stop.kind).toBe("ended");
        return heard;
      };

      const onTheRustVm = heardOn(onRust);

      expect(onTheRustVm).toEqual([2 * 2 ** 21]);
      expect(onTheRustVm).toEqual(heardOn(onTypescript));
    });

    test("throws at a host function that calls the VM that is calling it, as the TypeScript VM does, and plays on", () => {
      const calledBackOn = (playOn: PlayOn) => {
        const calls: Played[] = [];
        const played = playOn({ ...CORPUS_HOST, progress: () => calls[0]?.standing() });
        calls.push(played);
        playUpToTheProgressCall(played);
        const thrown = thrownBy(() => played.run());
        const answersAfterwards = typeof played.standing().status === "string";
        return { thrown: thrown instanceof Error ? thrown.message : thrown, answersAfterwards, line: lineAfterAStart(played) };
      };

      const expected = { thrown: NOT_REENTRANT, answersAfterwards: true, line: onRust(CORPUS_HOST).run().stop };

      expect(calledBackOn(onRust)).toEqual(expected);
      expect(calledBackOn(onTypescript)).toEqual(expected);
    });

    test("runs a program's declarations as it makes the VM, and returns what they raised with the progress the host heard, as the TypeScript VM does", () => {
      const program = declaringProgram();
      const madeBy = (create: CreateVm | CreateRustVm) => {
        const heard: (ProgramAddress | null)[] = [];
        const created = create(program, { ...CORPUS_HOST, progress: (at) => heard.push(at) });
        if (!created.ok) {
          throw new Error(created.failure.message);
        }
        return { diagnostics: created.diagnostics, conditions: created.conditions, heard };
      };

      const byTheRustVm = madeBy(createRustVm);

      expect(byTheRustVm.diagnostics.map(({ message }) => message)).toEqual(["attempt to index nil with 'field'"]);
      expect(byTheRustVm.heard.length).toBeGreaterThan(1);
      expect(byTheRustVm).toEqual(madeBy(createVmUnderTest));
    });

    test("throws what a host function threw while the declarations ran, hands no VM over, and makes the next VM as ever", () => {
      const program = declaringProgram();
      const stop = new Error("The host stops the declarations here.");
      let heard = 0;

      const thrown = thrownBy(() =>
        createRustVm(program, {
          ...CORPUS_HOST,
          progress: () => {
            heard += 1;
            throw stop;
          },
        }),
      );

      expect(thrown).toBe(stop);
      expect(heard).toBe(1);
      expect(createRustVm(program, CORPUS_HOST).ok).toBe(true);
    });

    test("throws what a host function threw, from the call it was thrown in, and plays on", () => {
      const interruptedOn = (playOn: PlayOn) => {
        const stop = new Error("The host stops the story here.");
        const played = playOn({
          ...CORPUS_HOST,
          progress: () => {
            throw stop;
          },
        });
        playUpToTheProgressCall(played);
        const thrown = thrownBy(() => played.run());
        return { threwTheHostsOwn: thrown === stop, line: lineAfterAStart(played) };
      };

      const expected = { threwTheHostsOwn: true, line: onRust(CORPUS_HOST).run().stop };

      expect(interruptedOn(onRust)).toEqual(expected);
      expect(interruptedOn(onTypescript)).toEqual(expected);
    });
  },
);
