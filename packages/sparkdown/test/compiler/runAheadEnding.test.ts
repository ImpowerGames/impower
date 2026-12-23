import { describe, expect, test } from "vitest";
import { testCompiler, testVm } from "../engineUnderTest";
import {
  callDepthExceededMessage,
  runAhead,
  showsBeatAhead,
} from "../../src/route";
import type { RunOptions, Vm } from "../../src/vm";

const URI = "inmemory:///main.sd";

const vmAt = (text: string, line: number) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const root = compiler.compile({ textDocument: { uri: URI } }).program.chunks!;
  const { vm } = testVm(root);
  const address = root.addressAt(URI, line);
  expect(address).toBeDefined();
  expect(vm.start({ kind: "address", address: address! }).ok).toBe(true);
  return { vm, root };
};

const lineOf = (root: { locationOf(a: number): { startLine: number } | undefined }, at: number | null) =>
  at == null ? null : (root.locationOf(at)?.startLine ?? null);

describe("running ahead from a line answers how the run ends", () => {
  test("a run that displays a beat", () => {
    const { vm } = vmAt("scene start\n  Hello.\n  done\nend\n", 1);
    expect(runAhead(vm)).toEqual({ kind: "beat" });
  });

  test("a done with nothing left runs out at the done", () => {
    const { vm, root } = vmAt("scene start\n  Hello.\n  done\nend\n", 2);
    const ahead = runAhead(vm);
    expect(ahead.kind).toBe("out");
    expect(lineOf(root, (ahead as { at: number | null }).at)).toBe(2);
  });

  test("a fin ends with fin at the fin", () => {
    const { vm, root } = vmAt("scene start\n  Hello.\n  fin\n  Never.\nend\n", 2);
    const ahead = runAhead(vm);
    expect(ahead.kind).toBe("fin");
    expect(lineOf(root, (ahead as { at: number | null }).at)).toBe(2);
  });

  test("a line that raises a runtime error stops by the error, with its message and line", () => {
    const { vm, root } = vmAt(
      'scene start\n  Hello.\n  & error("boom")\n  Goodbye.\nend\n',
      2,
    );
    const ahead = runAhead(vm);
    expect(ahead.kind).toBe("error");
    const error = ahead as { message: string; at: number | null };
    expect(error.message).toContain("boom");
    expect(lineOf(root, error.at)).toBe(2);
    expect(showsBeatAhead(vmAt('scene start\n  & error("boom")\n  Goodbye.\nend\n', 1).vm)).toBe(false);
  });

  test("a done reached with choices on screen is not an ending", () => {
    const { vm } = vmAt(
      "scene start\n  choose\n    + [Yes]\n      Yes.\n  end\nend\n",
      1,
    );
    expect(runAhead(vm)).toEqual({ kind: "beat" });
  });

  test("a run that nests calls deeper than the given limit stops by the error, with the engine's message", () => {
    const text =
      "scene start\n  & local n = recurse(100)\n  fin\nend\n\nfunction recurse(n)\n  if n == 0 then\n    return 0\n  end\n  return 1 + recurse(n - 1)\nend\n";
    expect(runAhead(vmAt(text, 1).vm).kind).toBe("fin");
    const { vm, root } = vmAt(text, 1);
    const ahead = runAhead(vm, { callDepthLimit: 50 });
    expect(ahead).toMatchObject({ kind: "error", message: callDepthExceededMessage(50) });
    expect(lineOf(root, (ahead as { at: number | null }).at)).not.toBeNull();
  });

  test("a run of lines that show nothing is not known past the step limit", () => {
    let runs = 0;
    const vm = {
      run: (options: RunOptions) => {
        runs += 1;
        if (runs > 100) {
          throw new Error("ran on past the step limit");
        }
        return {
          stop: { kind: "beat", beat: { parts: [], tags: [], display: [] } },
          standing: { previous: null },
          steps: Math.min(10, options.steps ?? 10),
          diagnostics: [],
          breaks: [],
          conditions: [],
          executed: [],
          instructionStarts: { executed: [], diagnostics: [] },
          beatAddresses: [],
        };
      },
    } as unknown as Vm;
    expect(runAhead(vm, { maxSteps: 50 })).toEqual({ kind: "unknown" });
    expect(runs).toBe(5);
  });

  test("a run the step limit cuts off is not known", () => {
    const { vm } = vmAt(
      "scene start\n  Hello.\n  -> spin\nend\n\nscene spin\n  -> spin\nend\n",
      2,
    );
    expect(runAhead(vm, { maxSteps: 50 })).toEqual({ kind: "unknown" });
  });
});
