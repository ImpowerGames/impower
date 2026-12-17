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
  return definitions && getContextEntry(definitions, SYNTH_TYPE, declaration.name) ? "synth" : "missing";
}

export function asSynthDeclaration(
  declaration: DefinitionDeclaration | null,
  program?: SparkProgram,
): SynthDeclaration | null {
  if (!declaration || declarationKind(declaration, program) !== "synth") return null;
  return !declaration.kind ? { ...declaration, defaultSynth: true } : declaration;
}
