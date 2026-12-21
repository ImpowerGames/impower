import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");

const PLANNER = readdirSync(join(SRC, "route"))
  .filter((name) => name.endsWith(".ts"))
  .sort()
  .map((name) => `route/${name}`);

const VM_INTERNALS = /^(program|runtime)\//;

const PROGRAM_ROOT = "program/ProgramRoot";

const typeOnly = (declaration: ts.ImportDeclaration): boolean => {
  const clause = declaration.importClause;
  if (!clause) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  const bindings = clause.namedBindings;
  return (
    !clause.name &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
};

const vmImportsOf = (file: string, text: string): string[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const note = (specifier: string, allowed: boolean) => {
    if (!specifier.startsWith(".")) {
      return;
    }
    const module = relative(SRC, normalize(join(SRC, dirname(file), specifier)))
      .split("\\")
      .join("/");
    if (VM_INTERNALS.test(module) && !allowed) {
      found.push(`${file} -> ${module}`);
    }
  };
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const specifier = statement.moduleSpecifier.text;
      const module = relative(SRC, normalize(join(SRC, dirname(file), specifier)))
        .split("\\")
        .join("/");
      note(specifier, module === PROGRAM_ROOT && typeOnly(statement));
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      note(statement.moduleSpecifier.text, false);
    }
  }
  return found;
};

describe("the route planner reaches the story VM only through its surface", () => {
  test("the planner and its fallback import nothing of the VM but the program root's types", () => {
    const found = PLANNER.flatMap((file) => vmImportsOf(file, readFileSync(join(SRC, file), "utf8")));
    expect(found).toEqual([]);
  });

  test("the scan refuses a value import of the program root and a type import of another VM module", () => {
    const file = "route/planRoute.ts";
    expect(vmImportsOf(file, 'import type { ProgramRoot } from "../program/ProgramRoot";')).toEqual([]);
    expect(vmImportsOf(file, 'import { ProgramRoot } from "../program/ProgramRoot";')).toEqual([
      `${file} -> program/ProgramRoot`,
    ]);
    expect(vmImportsOf(file, 'import type { ProgramSnapshot } from "../program/ProgramSnapshots";')).toEqual([
      `${file} -> program/ProgramSnapshots`,
    ]);
    expect(vmImportsOf(file, 'import { type Simulator } from "../runtime/Simulator";')).toEqual([
      `${file} -> runtime/Simulator`,
    ]);
    expect(vmImportsOf(file, 'import type { Vm } from "../vm";')).toEqual([]);
  });
});
