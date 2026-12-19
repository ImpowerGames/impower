import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { REPO_ROOT } from "./corpusRoot";

const PACKAGE = "packages/sparkdown/";

const VM_MODULES: readonly string[] = [
  "src/runtime/",
  "src/vm",
  "src/vm/",
  "src/program/ProgramStory",
  "src/program/ProgramStoryState",
  "src/program/ProgramSave",
  "src/program/ProgramSnapshots",
  "src/program/StoryEngine",
  "src/program/StatementWatch",
  "src/program/saveValues",
  "src/program/startingValues",
  "src/program/storyVm/",
  "src/route/planRoute",
  "src/route/planRouteFaithful",
  "src/route/planRouteFallback",
  "src/route/faithfulStep",
  "src/route/runAhead",
  "src/route/searchStates",
  "src/route/searchRunner",
];

const STORY_MAKERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["src/route", ["planRoute", "planRouteFallback", "runAhead", "showsBeatAhead", "enterStart", "runSearch", "SearchStates"]],
  ["test/engineUnderTest", ["testStory", "testVm", "TestProgramStory"]],
  ["test/runtime/runtimeTestHarness", ["makeRuntimeStoryFromFile", "makeRuntimeStoryFromDirectory", "makeRuntimeStoryFromSource"]],
  ["test/program/programScopes", ["programStory", "play", "run"]],
  ["test/program/programTrace", ["traceHandWritten"]],
  ["test/program/packedProgramHarness", ["transcriptOf"]],
  ["test/program/runtimeFixtureTestsOnPackedPrograms", ["runRuntimeFixtureTestsOnPackedPrograms"]],
  ["test/luau-conformance/conformanceTestHarness", ["runConformanceSourceInternally"]],
  ["test/vm/storyVmHarness", ["vmOf"]],
]);

const EVERYTHING = "*";

interface ValueImport {
  readonly specifier: string;
  readonly names: readonly string[];
}

const importedNames = (clause: ts.ImportClause | undefined): string[] => {
  if (!clause) {
    return [EVERYTHING];
  }
  if (clause.isTypeOnly) {
    return [];
  }
  const names: string[] = clause.name ? [EVERYTHING] : [];
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamespaceImport(bindings)) {
    names.push(EVERYTHING);
  } else if (bindings) {
    for (const element of bindings.elements) {
      if (!element.isTypeOnly) {
        names.push((element.propertyName ?? element.name).text);
      }
    }
  }
  return names;
};

const reexportedNames = (declaration: ts.ExportDeclaration): string[] => {
  if (declaration.isTypeOnly) {
    return [];
  }
  const clause = declaration.exportClause;
  if (!clause || ts.isNamespaceExport(clause)) {
    return [EVERYTHING];
  }
  return clause.elements
    .filter((element) => !element.isTypeOnly)
    .map((element) => (element.propertyName ?? element.name).text);
};

const valueImportsOf = (source: string, path: string): ValueImport[] => {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const imports: ValueImport[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push({ specifier: node.moduleSpecifier.text, names: importedNames(node.importClause) });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push({ specifier: node.moduleSpecifier.text, names: reexportedNames(node) });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0]!)
    ) {
      imports.push({ specifier: node.arguments[0].text, names: [EVERYTHING] });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return imports;
};

const moduleOf = (specifier: string, path: string): string | null => {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const absolute = resolve(REPO_ROOT, dirname(path), specifier);
  const module = relative(REPO_ROOT, absolute).split(sep).join("/").replace(/\.(ts|js)$/, "").replace(/\/index$/, "");
  return module.startsWith(PACKAGE) ? module.slice(PACKAGE.length) : null;
};

export const outsidePlaysOf = (source: string, path: string): string[] => {
  const found: string[] = [];
  for (const { specifier, names } of valueImportsOf(source, path)) {
    const module = moduleOf(specifier, path);
    if (module === null || names.length === 0) {
      continue;
    }
    if (VM_MODULES.some((vm) => (vm.endsWith("/") ? module.startsWith(vm) : module === vm))) {
      found.push(`${names.join(", ")} from ${module}`);
      continue;
    }
    const makers = STORY_MAKERS.get(module);
    const used = makers ? names.filter((name) => name === EVERYTHING || makers.includes(name)) : [];
    if (used.length > 0) {
      found.push(`${used.join(", ")} from ${module}`);
    }
  }
  return found;
};

export const outsidePlaysOfFile = (path: string): string[] =>
  outsidePlaysOf(readFileSync(resolve(REPO_ROOT, path), "utf8"), path);
