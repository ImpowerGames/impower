import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import type { ProgramAddress } from "../../src/compiler/types/programAddress";
import {
  rustVmOver,
  wireHostOver,
  type CreateRustVm,
  type RustRunOptions,
  type RustVmModule,
  type RustVmOptions,
} from "../../src/rust-vm/RustVm";
import { decodeCalled, decodeRun, encodeValues } from "../../src/rust-vm/wire";
import type {
  CreateVm,
  Failed,
  Host,
  ProgramFailure,
  RunResult,
  Standing,
  Vm,
  VmReactive,
  VmSearch,
  VmSnapshots,
  VmWriteTracking,
} from "../../src/vm";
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

const RATCHET_FOLDER = join(CORPUS_ROOT, "..", "crates", "spark-corpus", "ratchet");

const LISTED: ReadonlyMap<string, readonly string[]> = new Map(
  readdirSync(RATCHET_FOLDER).map((file) => [
    file.replace(/\.txt$/, ""),
    readFileSync(join(RATCHET_FOLDER, file), "utf8").trimEnd().split("\n"),
  ]),
);

const CALLS_UTF8 = 'store letter = utf8.char(65)\n';

const PLAYS_TO_A_PROGRESS_CALL = 128;

const SHUFFLES = 24;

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

const CONSOLE = `scene start
  & debug.console.open()
  & debug.console.close()
  Done.
end
`;

const PRINTS = [
  "function announce()",
  '  print("declared")',
  "  return 1",
  "end",
  "",
  "store announced = announce()",
  "",
  "scene start",
  '  & print("first")',
  '  & warn("mind", 2)',
  '  & print("second")',
  "  & print()",
  '  & warn("last")',
  "  Hi.",
  "end",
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

const only = <T extends object>(options: T, taken: readonly (keyof T)[]): void => {
  const other = Object.keys(options).filter((name) => !taken.includes(name as keyof T));
  if (other.length > 0) {
    throw new Error(`The Rust VM does not take ${other.join(", ")} yet.`);
  }
};

const VM_OPTIONS: readonly (keyof RustVmOptions)[] = ["processEscapes", "collapseWhitespace", "rewindBeats", "saveHistory"];

const RUN_OPTIONS: readonly (keyof RustRunOptions)[] = [
  "steps",
  "callbackSteps",
  "callDepth",
  "recordBeatAddresses",
  "tunnelAtBase",
  "history",
  "stopAtBeats",
  "decisions",
  "within",
];

const surfaceOf =
  (create: CreateRustVm): CreateVm =>
  (program, host, options = {}) => {
    only(options, VM_OPTIONS);
    const created = create(program, host, options);
    if (!created.ok) {
      return created;
    }
    const groups: VmSnapshots & VmReactive & VmSearch & VmWriteTracking = created.vm;
    type Operations = "setProgram" | "standing" | "stack" | "run" | "start" | "choose" | "end" | "reset" | "call" | "global" | "setGlobal" | "setEntry" | "variables";
    const vm: Pick<Vm, Operations> = {
      ...groups,
      setProgram: (update) => created.vm.setProgram(update),
      standing: () => created.vm.standing(),
      stack: () => created.vm.stack(),
      choose: (index) => created.vm.choose(index),
      end: () => created.vm.end(),
      reset: (seed) => created.vm.reset(seed),
      run: (runOptions = {}) => {
        only(runOptions, RUN_OPTIONS);
        return created.vm.run(runOptions);
      },
      start: (target, preset) => {
        if (preset) {
          throw new Error("The Rust VM starts a story with no preset.");
        }
        const started = created.vm.start(target);
        return started.ok ? { ok: true, diagnostics: [], conditions: [], skipped: [] } : started;
      },
      call: (name, args) => created.vm.call(name, args),
      global: (name) => created.vm.global(name),
      setGlobal: (name, value) => created.vm.setGlobal(name, value),
      setEntry: (table, key, value) => created.vm.setEntry(table, key, value),
      variables: (scope) => {
        if (scope.kind !== "globals") {
          throw new Error("The Rust VM gives the variables of no frame.");
        }
        return created.vm.variables(scope);
      },
    };
    return { ...created, vm: vm as Vm };
  };

const vmOf = <T>(created: { readonly ok: true; readonly vm: T } | Failed<ProgramFailure>): T => {
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  return created.vm;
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
    let glue: WasmGlue;
    let createRustVm: CreateRustVm;

    const onRust: PlayOn = (host) => {
      const created = createRustVm(packedProgram(PLAIN_LINE), host);
      if (!created.ok) {
        throw new Error(created.failure.message);
      }
      const { vm } = created;
      return { run: () => vm.run(), start: () => vm.start({ kind: "beginning" }), standing: () => vm.standing() };
    };

    beforeAll(async () => {
      const folder = WASM_DIR!;
      glue = (await import(/* @vite-ignore */ pathToFileURL(join(folder, "spark_vm_wasm.js")).href)) as WasmGlue;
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

    test.each([...LISTED])("plays the cases of %s that the ratchet lists name, as the corpus records", (area, names) => {
      for (const name of names) {
        const ref: CaseRef = { area, name };
        const corpusCase = readCase(CORPUS_ROOT, ref);
        const built = new BuiltProgram(buildFolder(ref), new Set(corpusCase.project.keys()));

        replayCase(corpusCase, built, surfaceOf(createRustVm));
      }
    });

    test("refuses bytes of options and arguments that are not in the wire form, and plays on", () => {
      const story = "function twice(n)\n  return n + n\nend\nscene start\n  Hi.\nend\n";
      const program = new CaseProgram(new Map([[MAIN_FILE, story]])).whole;
      const unread = "The bytes are not what this call takes, in the VM's wire form.";
      const noBytes = new Uint8Array(0);

      expect(() => glue.createVm(program, Uint8Array.of(9), wireHostOver(CORPUS_HOST))).toThrow(unread);
      const handle = glue.createVm(program, noBytes, wireHostOver(CORPUS_HOST)).vm()!;
      expect(() => handle.run(Uint8Array.of(9))).toThrow(unread);
      expect(() => handle.call("twice", Uint8Array.of(9))).toThrow(unread);
      expect(decodeCalled(handle.call("twice", encodeValues([2])))).toMatchObject({ ok: true, values: [4] });
      expect(decodeRun(handle.run(noBytes)).stop.kind).toBe("beat");

      const created = createRustVm(program, CORPUS_HOST);
      if (!created.ok) {
        throw new Error(created.failure.message);
      }
      expect(created.vm.call("twice", [2])).toMatchObject({ ok: true, values: [4] });
      expect(created.vm.call("missing", [])).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
      expect(created.vm.run().stop.kind).toBe("beat");
    });

    test("returns from each run what the TypeScript VM returns, the fields no case records among them", () => {
      const runs = (played: Played): RunResult[] => [played.run(), played.run(), played.run()];

      expect(runs(onRust(CORPUS_HOST))).toEqual(runs(onTypescript(CORPUS_HOST)));
    });

    test("takes a choice by an index of the menu alone, and says how many choices the menu has", () => {
      const story = "scene start\n  choose\n    + One\n    + Two\n  end\nend\n";
      const program = new CaseProgram(new Map([[MAIN_FILE, story]])).whole;
      const answersOf = (vm: Pick<Vm, "choose" | "run">) => {
        const before = vm.choose(0);
        vm.run();
        const refused = [-1, 0.5, 2, 2 ** 32, Number.NaN, Number.POSITIVE_INFINITY].map((index) => vm.choose(index));
        return [before, ...refused, vm.choose(1), vm.choose(1)];
      };

      const byTheRustVm = answersOf(vmOf(createRustVm(program, CORPUS_HOST)));

      const noMenu = { ok: false, failure: { kind: "noMenu" } };
      const outside = { ok: false, failure: { kind: "noSuchChoice", choices: 2 } };
      expect(byTheRustVm).toEqual([noMenu, ...new Array(6).fill(outside), { ok: true }, noMenu]);
      expect(byTheRustVm).toEqual(answersOf(vmOf(createVmUnderTest(program, CORPUS_HOST))));
    });

    test("takes the floor of a seed that is not whole, as the TypeScript VM does", () => {
      const lines = Array.from({ length: SHUFFLES }, () => '  {shuffle | "a" | "b" | "c" | "d" | "e" | "f"}');
      const program = new CaseProgram(new Map([[MAIN_FILE, ["scene start", ...lines, "end", ""].join("\n")]])).whole;
      const playedUnder = (vm: Pick<Vm, "reset" | "run">, seed: number): RunResult["stop"][] => {
        vm.reset(seed);
        return lines.map(() => vm.run().stop);
      };
      const rust = vmOf(createRustVm(program, CORPUS_HOST));
      const typescript = vmOf(createVmUnderTest(program, CORPUS_HOST));

      for (const [seed, whole] of [[5.9, 5], [-5.1, -6], [0.5, 0], [-0.5, -1]] as const) {
        expect(playedUnder(rust, seed)).toEqual(playedUnder(rust, whole));
        expect(playedUnder(rust, seed)).toEqual(playedUnder(typescript, seed));
      }
      expect(playedUnder(rust, -5.1)).not.toEqual(playedUnder(rust, -5));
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
      const program = Buffer.from(new CaseProgram(new Map([[MAIN_FILE, CALLS_UTF8]])).whole);
      program.write("utf8.lack", program.indexOf("utf8.char"), "latin1");
      const created = createRustVm(program, CORPUS_HOST);

      expect(created).toEqual({
        ok: false,
        failure: {
          kind: "unknownFunction",
          name: "utf8.lack",
          message: "The program calls the library function `utf8.lack`, which this VM does not have.",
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

    test("tells its host of each printed line with its place and the warnings before it, as the TypeScript VM does", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, PRINTS]])).whole;
      const printedOn = (create: CreateVm | CreateRustVm) => {
        const heard: unknown[] = [];
        const created = create(program, { ...CORPUS_HOST, log: (...line) => heard.push(line) });
        if (!created.ok) {
          throw new Error(created.failure.message);
        }
        const { diagnostics } = created.vm.run();
        return { heard, diagnostics };
      };

      const onTheRustVm = printedOn(createRustVm);

      const [mind, last] = onTheRustVm.diagnostics;
      expect([mind, last]).toMatchObject([{ message: "mind 2" }, { message: "last" }]);
      expect(onTheRustVm.heard).toEqual([
        ["info", "declared", expect.any(Number), []],
        ["info", "first", expect.any(Number), []],
        ["info", "second", expect.any(Number), [mind]],
        ["info", "", expect.any(Number), []],
      ]);
      expect(onTheRustVm).toEqual(printedOn(createVmUnderTest));
    });

    test("tells its host of each time the script asks for the console, as the TypeScript VM does", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, CONSOLE]])).whole;
      const askedOn = (create: CreateVm | CreateRustVm) => {
        const asked: boolean[] = [];
        const created = create(program, { ...CORPUS_HOST, toggleConsole: (open) => asked.push(open) });
        if (!created.ok) {
          throw new Error(created.failure.message);
        }
        created.vm.run();
        return asked;
      };

      expect(askedOn(createRustVm)).toEqual([true, false]);
      expect(askedOn(createVmUnderTest)).toEqual([true, false]);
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
