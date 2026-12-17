import type { Tree } from "@lezer/common";
import type {
  DefinitionLookupResult,
  DefinitionPoint,
  DefinitionTarget,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import { DiagnosticSeverity } from "../types/SparkDiagnostic";
import type { DefineBinding, DefineSite, SparkProgram } from "../types/SparkProgram";
import { defineDeclarationAt, type DefinitionDeclaration } from "./definitionDeclarationAt";
import { invalidSynthField } from "./invalidSynthField";
import { SYNTH_TYPE, synthBindingKey, type SynthDeclaration } from "./synthDeclarationAt";

export interface SynthCadence {
  letter_pause: number;
  min_syllable_length: number;
}

export type SynthTarget = SynthDeclaration & DefinitionTarget & {
  synth?: Record<string, unknown>;
  defaults?: Record<string, unknown>;
  cadence?: SynthCadence;
};

export type InspectSynthParams = DefinitionPoint;

export type InspectSynthResult = SynthTarget | null;

export type InspectSynthResponse = InspectDefinitionResponse<SynthTarget>;

export type SynthLookupResult = DefinitionLookupResult<SynthTarget>;

export interface SynthHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "validationsWithin">;
  schema(): any;
  defaults(): Record<string, unknown> | undefined;
  scriptPath(uri: string, mainUri: string): string;
}

export function synthBinding({ uri, name, defaultSynth, range }: SynthDeclaration, program: SparkProgram): string | undefined {
  if (defaultSynth) return "$default";
  const key = synthBindingKey(name);
  const site = program.defineBindings?.get(key)?.site;
  return site?.uri === uri && site.line === range.start.line ? key : undefined;
}

export function invalidSynth(host: SynthHost, synth: Record<string, unknown>): string | undefined {
  const schema = host.schema();
  return invalidSynthField(synth, host.defaults(), {
    shapes: Array.isArray(schema?.shape) ? schema.shape : undefined,
    directions: Array.isArray(schema?.arpeggio?.direction) ? schema.arpeggio.direction : undefined,
  });
}

export function synthParentBinding(parent: string | undefined, program: SparkProgram): string | undefined {
  if (!parent) return "$default";
  const key = synthBindingKey(parent);
  return program.defineBindings?.has(key) ? key : undefined;
}

export function defineError(host: SynthHost, declaration: DefinitionDeclaration, document: SparkdownDocument, program?: SparkProgram) {
  const start = document.offsetAt(declaration.range.start);
  const end = document.offsetAt(declaration.range.end);
  const syntax = host.documents.validationsWithin(document.uri, start, end).iter(start);
  while (syntax.value && syntax.from < end) {
    if (syntax.to >= start && syntax.value.type.severity === "error") {
      return { message: syntax.value.type.message, line: document.positionAt(syntax.from).line };
    }
    syntax.next();
  }
  const error = program?.diagnostics?.[document.uri]?.find(({ range, severity }) => {
    const at = document.offsetAt(range.start);
    return severity === DiagnosticSeverity.Error && at < end &&
      Math.max(at, document.offsetAt(range.end)) >= start;
  });
  if (error) {
    const message = typeof error.message === "string" ? error.message : error.message.value;
    return { message, line: error.range.start.line };
  }
  return undefined;
}

export function inheritedSynthError(host: SynthHost, declaration: SynthDeclaration, program: SparkProgram) {
  const visited = new Set<string>();
  for (let name: string | undefined = declaration.parent ?? SYNTH_TYPE; name && !visited.has(name);) {
    visited.add(name);
    const binding: DefineBinding | undefined = name === SYNTH_TYPE ? undefined : program.defineBindings?.get(synthBindingKey(name));
    const site: DefineSite | undefined = name === SYNTH_TYPE ? program.authoredDefaultSynth : binding?.site;
    if (site) {
      const document = host.documents.get(site.uri);
      const tree: Tree | undefined = document ? host.documents.tree(site.uri) : undefined;
      const parent: DefinitionDeclaration | null = document && tree ? defineDeclarationAt(document, tree, site.line) : null;
      if (document && parent?.name === name) {
        const error = defineError(host, parent, document, program);
        if (error) {
          const source = name === SYNTH_TYPE ? "The default synth" : `Inherited synth ${name}`;
          return `${source} has an error in ${host.scriptPath(document.uri, program.uri)} on line ${error.line + 1}. ${error.message}`;
        }
      }
    }
    name = name === SYNTH_TYPE || !binding ? undefined : (binding.parent ?? SYNTH_TYPE);
  }
  return undefined;
}
