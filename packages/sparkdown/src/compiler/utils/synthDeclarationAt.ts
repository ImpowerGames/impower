import type { SparkProgram } from "../types/SparkProgram";
import type { DefinitionDeclaration } from "./definitionDeclarationAt";
import { getContextEntry } from "./getContextEntry";

export const SYNTH_TYPE = "synth";

export const synthBindingKey = (name: string): string => `$${SYNTH_TYPE}_${name}`;

export interface SynthDeclaration extends DefinitionDeclaration {
  defaultSynth?: true;
}

export function declarationKind(
  declaration: DefinitionDeclaration,
  program?: SparkProgram,
): "synth" | "other" | "missing" {
  const { kind, parent } = declaration;
  if (!kind) return declaration.name === SYNTH_TYPE ? "synth" : "other";
  if (kind !== SYNTH_TYPE) return "other";
  if (!parent) return "synth";
  const definitions = program?.chunks?.tables?.structDefinitions ?? program?.context;
  if (!definitions || !getContextEntry(definitions, SYNTH_TYPE, declaration.name)) return "missing";
  const visited = new Set<string>([declaration.name]);
  for (let name: string | undefined = parent; name; ) {
    if (visited.has(name)) return "missing";
    visited.add(name);
    const context = program?.context ?? definitions;
    const entry = getContextEntry(context, SYNTH_TYPE, name) as { $extends?: unknown } | undefined;
    if (!entry) {
      const missing = name;
      const elsewhere = Object.keys(context).some((type) => type !== SYNTH_TYPE && !type.startsWith("$") && getContextEntry(context, type, missing));
      return elsewhere ? "other" : "missing";
    }
    name = typeof entry.$extends === "string" ? entry.$extends : undefined;
  }
  return "synth";
}

export function asSynthDeclaration(
  declaration: DefinitionDeclaration | null,
  program?: SparkProgram,
): SynthDeclaration | null {
  if (!declaration || declarationKind(declaration, program) !== "synth") return null;
  return !declaration.kind ? { ...declaration, defaultSynth: true } : declaration;
}
