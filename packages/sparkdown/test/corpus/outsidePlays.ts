import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { REPO_ROOT } from "./corpusRoot";

const PACKAGE = "packages/sparkdown/";

const VM_MODULES: readonly string[] = [
  "src/runtime/",
  "src/program/ProgramStory",
  "src/program/ProgramStoryState",
  "src/program/ProgramSave",
  "src/program/ProgramImages",
  "src/program/StoryEngine",
  "src/program/StatementWatch",
  "src/program/saveValues",
  "src/program/startingValues",
  "src/program/storyVm/",
  "src/compiler/utils/planRoute",
  "src/compiler/utils/planRouteFallback",
];

const STORY_MAKERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["test/engineUnderTest", ["testStory", "testVm", "TestProgramStory"]],
  ["test/runtime/runtimeTestHarness", ["makeRuntimeStoryFromFile", "makeRuntimeStoryFromDirectory", "makeRuntimeStoryFromSource"]],
  ["test/program/programScopes", ["programStory", "run"]],
  ["test/program/programTrace", ["traceHandWritten"]],
  ["test/program/packedProgramHarness", ["transcriptOf"]],
  ["test/program/runtimeFixtureTestsOnPackedPrograms", ["runRuntimeFixtureTestsOnPackedPrograms"]],
  ["test/luau-conformance/conformanceTestHarness", ["runConformanceSource"]],
  ["test/vm/storyVmHarness", ["vmOf"]],
]);

const IMPORT = /^\s*import\s+(?!type\s)([^"';]*?)\s+from\s+["']([^"']+)["']/gm;

interface ValueImport {
  readonly module: string;
  readonly names: readonly string[];
}

const valueImportsOf = (source: string, path: string): ValueImport[] => {
  const imports: ValueImport[] = [];
  for (const [, clause, specifier] of source.matchAll(IMPORT)) {
    if (!specifier!.startsWith(".")) {
      continue;
    }
    const absolute = resolve(REPO_ROOT, dirname(path), specifier!);
    const module = relative(REPO_ROOT, absolute).split(sep).join("/").replace(/\.(ts|js)$/, "").replace(/\/index$/, "");
    if (!module.startsWith(PACKAGE)) {
      continue;
    }
    const braces = /\{([^}]*)\}/.exec(clause!);
    const named = (braces?.[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !part.startsWith("type "))
      .map((part) => part.split(/\s+as\s+/)[0]!.trim());
    const whole = clause!.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    imports.push({ module: module.slice(PACKAGE.length), names: whole.length > 0 ? ["*", ...named] : named });
  }
  return imports;
};

export const outsidePlaysOf = (source: string, path: string): string[] => {
  const found: string[] = [];
  for (const { module, names } of valueImportsOf(source, path)) {
    if (names.length === 0) {
      continue;
    }
    if (VM_MODULES.some((vm) => (vm.endsWith("/") ? module.startsWith(vm) : module === vm))) {
      found.push(`${names.join(", ")} from ${module}`);
      continue;
    }
    const makers = STORY_MAKERS.get(module);
    const used = makers ? names.filter((name) => name === "*" || makers.includes(name)) : [];
    if (used.length > 0) {
      found.push(`${used.join(", ")} from ${module}`);
    }
  }
  return found;
};

export const outsidePlaysOfFile = (path: string): string[] =>
  outsidePlaysOf(readFileSync(resolve(REPO_ROOT, path), "utf8"), path);
