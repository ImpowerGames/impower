import { INK_BUILTIN_NAMES, STDLIB_SIGNATURES } from "../../../program/stdlib/StdLibSignatures";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { SparkProgram } from "../../types/programTypes";
import diagnostics from "./namesAsTypes.diagnostics.ts";

export interface CensusName {
  declares: string;
  name: string;
}

export const censusNames = (entries: readonly string[] = []): CensusName[] =>
  entries.map((entry) => {
    const [declares, name] = entry.slice(entry.indexOf("|") + 1).split(":", 2) as [string, string];
    return { declares, name };
  });

const LIBRARY_FUNCTIONS: ReadonlySet<string> = new Set([...[...STDLIB_SIGNATURES.keys()].filter((name) => !name.includes(".")), ...INK_BUILTIN_NAMES]);

const holdsPathTo = (locations: object | undefined, name: string): boolean =>
  Object.keys(locations ?? {}).some((path) => path.slice(path.lastIndexOf(".") + 1) === name);

export function namesAsTypes(
  { functionLocations = {}, sceneLocations = {}, branchLocations, labelLocations }: SparkProgram,
  functions: ReadonlySet<string>,
  census: readonly CensusName[],
): (name: string) => Reported | undefined {
  const isDeclaredAs = (declares: string, name: string) => census.some((entry) => entry.declares === declares && entry.name === name);
  return (name) => {
    if (functions.has(name) || Object.hasOwn(functionLocations, name) || LIBRARY_FUNCTIONS.has(name)) return report(diagnostics["function-as-type"], { name });
    if (Object.hasOwn(sceneLocations, name)) return report(diagnostics["scene-as-type"], { name });
    if (holdsPathTo(branchLocations, name)) return report(diagnostics["branch-as-type"], { name });
    if (holdsPathTo(labelLocations, name)) return report(diagnostics["label-as-type"], { name });
    if (isDeclaredAs("c", name)) return report(diagnostics["constant-as-type"], { name });
    if (isDeclaredAs("g", name)) return report(diagnostics["store-as-type"], { name });
    return undefined;
  };
}
