import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { StoryVm } from "../../src/program/storyVm/StoryVm";
import type { DeclarationDiagnostic, Host, RunOptions, RunResult, VmOptions } from "../../src/vm";
import { fixedHost, testVm } from "../engineUnderTest";
import { compileScript } from "../program/programHarness";
import { plainText } from "../../src/display/displayRuns";

export const script = (...lines: string[]): string => `${lines.join("\n")}\n`;

export interface CompiledVm {
  readonly vm: StoryVm;
  readonly root: ProgramRoot;
  readonly diagnostics: readonly DeclarationDiagnostic[];
}

export const rootOf = (text: string): ProgramRoot => {
  const root = compileScript(text).program.chunks;
  if (!root) {
    throw new Error("The script compiled to no program.");
  }
  return root;
};

export const vmOf = (text: string, options: VmOptions = {}, host: Host = fixedHost()): CompiledVm => {
  const root = rootOf(text);
  const { vm, diagnostics } = testVm(root, options, host);
  return { vm, root, diagnostics };
};

export const runToStop = (
  vm: StoryVm,
  options: RunOptions = {},
  kinds: readonly RunResult["stop"]["kind"][] = ["choices", "ended"],
): { texts: string[]; last: RunResult } => {
  const texts: string[] = [];
  for (let guard = 0; guard < 1000; guard += 1) {
    const result = vm.run(options);
    if (result.stop.kind === "beat") {
      texts.push(plainText(result.stop.beat.runs).trim());
    }
    if (kinds.includes(result.stop.kind)) {
      return { texts, last: result };
    }
  }
  throw new Error("The story did not stop within 1000 runs.");
};
