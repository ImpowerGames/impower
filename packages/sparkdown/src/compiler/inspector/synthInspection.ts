import type { SparkProgram, DefineBinding, DefineSite } from "../types/programTypes";
import { defineDeclarationAt } from "./definitionDeclarationAt";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { getContextEntry } from "../syntax/contextEntries";
import type { Tree } from "@lezer/common";
import { topLevelNodes } from "../syntax/cstTraversal";
import type { DiagnosticDocument } from "../types/documentTypes";
import { type Range, DiagnosticSeverity } from "../types/diagnosticTypes";
import {
  SYNTH_TYPE,
  type DefinitionDeclaration,
  type SynthDeclaration,
  type SynthHost,
} from "../types/inspectionTypes";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { definitionFieldSources } from "./definitionFieldSources";
import { invalidSynthField } from "./invalidSynthField";

export const synthBindingKey = (name: string): string => `$${SYNTH_TYPE}_${name}`;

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
    if (!entry) return "missing";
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

interface SynthNumberFieldBase {
  name: string;
  line: number;
  path: string;
  range: Range;
  text: string;
  step: number;
  min: number;
  max: number;
}

export type SynthNumberField =
  | (SynthNumberFieldBase & { calculated?: undefined; value: number })
  | (SynthNumberFieldBase & { calculated: true; value?: undefined });

function schemaRange(schema: unknown, path: string): [number, number, number] | undefined {
  let entry = schema;
  for (const key of path.split(".")) {
    if (Array.isArray(entry) && /^\d+$/.test(key)) {
      entry = entry[0];
      continue;
    }
    if (entry == null || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    entry = (entry as Record<string, unknown>)[key];
  }
  if (!Array.isArray(entry) || entry.length < 3) return undefined;
  const [step, min, max] = entry;
  return typeof step === "number" && typeof min === "number" && typeof max === "number" ? [step, min, max] : undefined;
}

export function synthNumberFields(
  document: DiagnosticDocument,
  tree: Tree,
  program: SparkProgram | undefined,
  schema: unknown,
  cache?: LuauDocumentCache,
): SynthNumberField[] {
  const fields: SynthNumberField[] = [];
  const docCache = cache ?? new LuauDocumentCache();
  for (const node of topLevelNodes(tree)) {
    if (node.name !== "LuauDefine") continue;
    const line = document.positionAt(node.from).line;
    const declaration = asSynthDeclaration(defineDeclarationAt(document, tree, line), program);
    if (!declaration || declaration.range.start.line !== line) continue;
    for (const [path, source] of Object.entries(definitionFieldSources(document, node, docCache))) {
      const calculated = source.kind === "expression";
      if (!calculated && (source.kind !== "literal" || typeof source.value !== "number")) continue;
      const range = schemaRange(schema, path);
      if (!range) continue;
      const [step, min, max] = range;
      const field = { name: declaration.name, line, path, range: source.range, text: document.getText(source.range), step, min, max };
      fields.push(typeof source.value === "number" ? { ...field, value: source.value } : { ...field, calculated: true });
    }
  }
  return fields;
}

export function synthBinding({ uri, name, defaultSynth, amends, range }: SynthDeclaration, program: SparkProgram): string | undefined {
  if (defaultSynth) return "$default";
  const key = synthBindingKey(name);
  if (amends) return getContextEntry(program.context, SYNTH_TYPE, name) ? key : undefined;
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

export function defineError(host: SynthHost, declaration: DefinitionDeclaration, document: DiagnosticDocument, program?: SparkProgram) {
  const start = document.offsetAt(declaration.range.start);
  const end = document.offsetAt(declaration.range.end);
  const syntax = host.documents.validationsWithin(document.uri, start, end).iter(start);
  while (syntax.value && syntax.from < end) {
    const { report, severity, message } = syntax.value.type;
    if (syntax.to >= start && (report?.severity ?? severity) === "error") {
      return { message: report ? report.message.value : message, line: document.positionAt(syntax.from).line };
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

function siteError(host: SynthHost, { uri, line }: DefineSite, name: string, program: SparkProgram, named = "Inherited synth"): string | undefined {
  const document = host.documents.get(uri);
  const tree: Tree | undefined = document ? host.documents.tree(uri) : undefined;
  const declaration = document && tree ? defineDeclarationAt(document, tree, line) : null;
  if (!document || declaration?.name !== name) return undefined;
  const error = defineError(host, declaration, document, program);
  if (!error) return undefined;
  const source = name === SYNTH_TYPE ? "The default synth" : `${named} ${name}`;
  return `${source} has an error in ${host.scriptPath(document.uri, program.uri)} on line ${error.line + 1}. ${error.message}`;
}

function synthSites(name: string, program: SparkProgram): DefineSite[] {
  const isDefault = name === SYNTH_TYPE;
  const defined = isDefault ? program.authoredDefaultSynth : program.defineBindings?.get(synthBindingKey(name))?.site;
  const amended = (program.synthAmendments ?? []).filter((amendment) => amendment.name === (isDefault ? KIND_DEFAULTS : name));
  return [...(defined ? [defined] : []), ...amended.map(({ site }) => site)];
}

export function otherBlockError(host: SynthHost, { name, uri, range }: SynthDeclaration, program: SparkProgram): string | undefined {
  for (const site of synthSites(name, program)) {
    const isOwn = site.uri === uri && site.line === range.start.line;
    const error = isOwn ? undefined : siteError(host, site, name, program, "Synth");
    if (error) return error;
  }
  return undefined;
}

export function inheritedSynthError(host: SynthHost, declaration: SynthDeclaration, program: SparkProgram) {
  const visited = new Set<string>();
  const parent = declaration.parent ?? program.defineBindings?.get(synthBindingKey(declaration.name))?.parent;
  for (let name: string | undefined = parent ?? SYNTH_TYPE; name && !visited.has(name);) {
    visited.add(name);
    const binding: DefineBinding | undefined = name === SYNTH_TYPE ? undefined : program.defineBindings?.get(synthBindingKey(name));
    for (const site of synthSites(name, program)) {
      const error = siteError(host, site, name, program);
      if (error) return error;
    }
    name = name === SYNTH_TYPE || !binding ? undefined : (binding.parent ?? SYNTH_TYPE);
  }
  return undefined;
}
