import type { SparkProgram } from "../types/SparkProgram";
import type { DefinitionDeclaration } from "./definitionDeclarationAt";
import { getContextEntry } from "./getContextEntry";

export const SYNTH_TYPE = "synth";

export interface SynthDeclaration extends DefinitionDeclaration {
  defaultSynth?: true;
}

export function declarationKind(
  declaration: DefinitionDeclaration,
  program?: SparkProgram,
): "synth" | "other" | "missing" {
  const { parent } = declaration;
  if (!parent) return declaration.name === SYNTH_TYPE ? "synth" : "other";
  if (parent === SYNTH_TYPE) return "synth";

  const definitions = program?.chunks?.tables?.structDefinitions ?? program?.context;
  if (!definitions || !getContextEntry(definitions, parent, declaration.name)) return "missing";
  const parents = program?.defineBindings;
  const visited = new Set<string>();
  let type = parent;
  while (type !== SYNTH_TYPE) {
    if (visited.has(type) || getContextEntry(program?.context, type, "$default")) return "other";
    visited.add(type);
    const next = parents?.get(type)?.parent;
    if (!next) return "missing";
    type = next;
  }
  return "synth";
}

export function asSynthDeclaration(
  declaration: DefinitionDeclaration | null,
  program?: SparkProgram,
): SynthDeclaration | null {
  if (!declaration || declarationKind(declaration, program) !== "synth") return null;
  return !declaration.parent ? { ...declaration, defaultSynth: true } : declaration;
}
