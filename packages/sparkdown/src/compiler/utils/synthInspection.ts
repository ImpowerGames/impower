import type {
  DefinitionLookupResult,
  DefinitionPoint,
  DefinitionTarget,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import { DiagnosticSeverity } from "../types/SparkDiagnostic";
import type { SparkProgram } from "../types/SparkProgram";
import { defineDeclarationAt, type DefinitionDeclaration } from "./definitionDeclarationAt";
import { invalidSynthField } from "./invalidSynthField";
import { SYNTH_TYPE, type SynthDeclaration } from "./synthDeclarationAt";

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

export function synthBinding({ uri, name, parent, defaultSynth, range }: SynthDeclaration, program: SparkProgram): string | undefined {
  if (defaultSynth) return "$default";
  return [name, `$${parent}_${name}`].find((key) => {
    const match = program.defineBindings?.get(key);
    return match?.parent === parent && match?.site?.uri === uri && match?.site?.line === range.start.line;
  });
}

export function invalidSynth(host: SynthHost, synth: Record<string, unknown>): string | undefined {
  const schema = host.schema();
  return invalidSynthField(synth, host.defaults(), {
    shapes: Array.isArray(schema?.shape) ? schema.shape : undefined,
    directions: Array.isArray(schema?.arpeggio?.direction) ? schema.arpeggio.direction : undefined,
  });
}

export function synthParentBinding(parent: string, program: SparkProgram): string | undefined {
  if (parent === SYNTH_TYPE) return "$default";
  const bindings = program.defineBindings;
  if (!bindings) return undefined;
  const reachesSynth = (key: string) => {
    const visited = new Set<string>();
    for (let type = bindings.get(key)?.parent; type; type = bindings.get(type)?.parent) {
      if (type === SYNTH_TYPE) return true;
      if (visited.has(type)) return false;
      visited.add(type);
    }
    return false;
  };
  const candidates = [parent, ...[...bindings.keys()].filter((key) => key.startsWith("$") && key.endsWith(`_${parent}`))];
  return candidates.find((key) => bindings.has(key) && reachesSynth(key));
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
  for (let name = declaration.parent; name;) {
    const binding = program.defineBindings?.get(name);
    const site = name === SYNTH_TYPE ? program.authoredDefaultSynth : binding?.site;
    if (site) {
      const document = host.documents.get(site.uri);
      const tree = document && host.documents.tree(site.uri);
      const parent = document && tree && defineDeclarationAt(document, tree, site.line);
      if (document && parent?.name === name) {
        const error = defineError(host, parent, document, program);
        if (error) {
          const source = name === SYNTH_TYPE ? "The default synth" : `Inherited synth ${name}`;
          return `${source} has an error in ${host.scriptPath(document.uri, program.uri)} on line ${error.line + 1}. ${error.message}`;
        }
      }
    }
    name = name === SYNTH_TYPE ? undefined : binding?.parent;
  }
  return undefined;
}
