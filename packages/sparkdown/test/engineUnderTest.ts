import { SparkdownCompiler } from "../src/compiler/classes/SparkdownCompiler";
import type { SparkdownCompilerConfig } from "../src/compiler/types/SparkdownCompilerConfig";
import { STDLIB, type StdLibEntry } from "../src/runtime/StdLib";
import {
  STDLIB_SIGNATURES,
  VARIADIC_ARITY,
  type StdLibSignature,
} from "../src/runtime/StdLibSignatures";
import { loadProgram } from "../src/program/loadProgram";
import { packProgram } from "../src/program/packProgram";
import type { ProgramRoot } from "../src/program/ProgramRoot";
import { ProgramStory } from "../src/program/ProgramStory";
import { createStoryVm, type StoryVmCreated } from "../src/program/storyVm/StoryVm";
import type { Host, VmOptions } from "../src/vm";

const TEST_EXTERNAL = "__test_external";

const EXTERNAL = /^external[ \t]+([A-Za-z_]\w*)[ \t]*\(([^)]*)\)[ \t]*$/gm;

export const withExternalBodies = (text: string, bodyOf: (name: string) => string): string => {
  const functions: string[] = [];
  const rewritten = text.replace(EXTERNAL, (_line, name: string) => {
    functions.push(`function ${name}(...)\n  ${bodyOf(name)}\nend\n`);
    return "";
  });
  return functions.length === 0
    ? text
    : `${rewritten}${rewritten.endsWith("\n") ? "" : "\n"}\n${functions.join("\n")}`;
};

export const withTestExternals = (text: string): string =>
  withExternalBodies(text, (name) => `return ${TEST_EXTERNAL}("${name}", ...)`);

export type TestExternals = Map<string, (...args: any[]) => unknown>;

let externalsOfTheStep: TestExternals | null = null;

export const callingTestExternals = <T>(externals: TestExternals, work: () => T): T => {
  const outer = externalsOfTheStep;
  externalsOfTheStep = externals;
  try {
    return work();
  } finally {
    externalsOfTheStep = outer;
  }
};

export class TestProgramStory extends ProgramStory {
  externals: TestExternals = new Map();

  BindExternalFunction(name: string, fn: (...args: any[]) => unknown): void {
    this.externals.set(name, fn);
  }
}

if (!STDLIB.has(TEST_EXTERNAL)) {
  const signature: StdLibSignature = { arity: VARIADIC_ARITY };
  (STDLIB_SIGNATURES as Map<string, StdLibSignature>).set(
    TEST_EXTERNAL,
    signature,
  );
  (STDLIB as Map<string, StdLibEntry>).set(TEST_EXTERNAL, {
    ...signature,
    fn: (story: any, [name, ...args]: any[]) => {
      const external = (
        (story as Partial<TestProgramStory>).externals ?? externalsOfTheStep
      )?.get(name?.value);
      if (!external) {
        story.Error(
          `Trying to call external function '${name?.value}' which has not been bound (and ink fallbacks disabled).`,
        );
      }
      const result = external!(...args.map((arg) => arg?.valueObject ?? null));
      return result == null ? undefined : result;
    },
  });
}

class ProgramEngineCompiler extends SparkdownCompiler {
  override configure(config: SparkdownCompilerConfig) {
    return super.configure({
      ...config,
      files: config.files?.map((file) =>
        typeof file.text === "string"
          ? { ...file, text: withTestExternals(file.text) }
          : file,
      ),
    });
  }
}

export function testCompiler(): SparkdownCompiler {
  return new ProgramEngineCompiler();
}

export type TestStory = TestProgramStory;

let storiesRunPackedPrograms = false;

export function runStoriesFromPackedPrograms(): void {
  storiesRunPackedPrograms = true;
}

export function testStory(
  root: ProgramRoot | undefined,
  externals?: TestExternals,
): TestStory {
  if (!root) {
    throw new Error("The compile built no statement chunks, so there is no story to run.");
  }
  const story = new TestProgramStory(
    storiesRunPackedPrograms ? loadProgram(packProgram(root)) : root,
  );
  story.externals = externals ?? story.externals;
  return story;
}

export const fixedHost = (host: Partial<Host> = {}): Host => ({
  log: () => {},
  unixTime: () => 0,
  clock: () => 0,
  localOffset: () => 0,
  progress: () => {},
  ...host,
});

export function testVm(
  root: ProgramRoot | undefined,
  options: VmOptions = {},
  host: Host = fixedHost(),
): StoryVmCreated {
  if (!root) {
    throw new Error("The compile built no statement chunks, so there is no story to run.");
  }
  return createStoryVm(root, host, options);
}
