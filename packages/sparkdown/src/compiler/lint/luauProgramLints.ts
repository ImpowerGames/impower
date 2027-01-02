import { STDLIB_CONSTANT_NAMES, STDLIB_SIGNATURES } from "../../program/stdlib/StdLibSignatures";
import { isLibraryFunctionName } from "../../program/stdlib/libraryFunctionNames";
import { AstExprFunction, AstExprGlobal, AstExprLocal, AstStatBlock, AstStatFunction, AstStatLocalFunction, type AstNode } from "../typecheck/luau/Ast";
import { isLuauFile } from "../syntax/parser";
import type { LuauGlobalDefinition, LuauProgramNames, NameRange, ProgramGlobalName, ProgramNameReference } from "./luauNames";
import {
  duplicateFunctionMessage,
  functionUnusedMessage,
  normalizedUri,
  type DuplicateFunctionReference,
  type GlobalShadowCandidate,
  type GlobalShadowReference,
  type LuauLint,
  type TopLevelMemberDefinition,
} from "./luauLintSupport";

const BUILTIN_GLOBALS = new Set([...STDLIB_SIGNATURES.keys(), ...STDLIB_CONSTANT_NAMES].map((name) => name.split(".")[0]!));

type NamedDefinition = Pick<LuauGlobalDefinition, "name" | "node" | "inFunction"> & { uri: string };

function refusesFunction({ uri, name, node, inFunction }: NamedDefinition, runFiles: ReadonlySet<string>): boolean {
  const isLocal = node instanceof AstStatLocalFunction && isLuauFile(uri);
  return !inFunction && !isLocal && !runFiles.has(uri) && isLibraryFunctionName(name);
}

function refusesDeclaration(definition: LuauGlobalDefinition & NamedDefinition, runFiles: ReadonlySet<string>): boolean {
  const { name, kind, node } = definition;
  if (kind === "store") return isLibraryFunctionName(name);
  return (kind === "const" || node instanceof AstStatFunction) && refusesFunction(definition, runFiles);
}

export function lintGlobalShadows(
  program: LuauProgramNames,
  scripts: { uri: string; globalShadows: GlobalShadowCandidate[]; uncertainGlobalUses: ReadonlySet<number>; outermostLocals: ReadonlySet<string> }[],
  builtins: ReadonlySet<string>,
  message: (name: string, reference: GlobalShadowReference, own: boolean) => string,
): { uri: string; lint: LuauLint }[] {
  const found: { uri: string; lint: LuauLint }[] = [];
  const uncertain = new Map(scripts.map(({ uri, uncertainGlobalUses }) => [uri, uncertainGlobalUses]));
  const firsts = new Map<string, { own: Map<string, GlobalShadowReference>; any?: GlobalShadowReference & { key: string } }>();
  const firstOf = (name: string) => {
    let first = firsts.get(name);
    if (first) return first;
    first = { own: new Map() };
    firsts.set(name, first);
    const global = program.globals.get(name);
    if (!global || BUILTIN_GLOBALS.has(name) || builtins.has(name) || program.uncertainNames.has(name)) return first;
    if (scripts.some((script) => script.outermostLocals.has(name))) return first;
    for (const reference of [...global.reads, ...global.writes]) {
      if (reference.ignored || uncertain.get(reference.uri)?.has(reference.from)) continue;
      const own = first.own.get(reference.uri);
      if (!own || reference.from < own.from) first.own.set(reference.uri, { uri: reference.uri, from: reference.from });
      const key = normalizedUri(reference.uri);
      if (!first.any || key < first.any.key || (key === first.any.key && reference.from < first.any.from)) {
        first.any = { uri: reference.uri, from: reference.from, key };
      }
    }
    return first;
  };
  for (const { uri, globalShadows } of scripts) {
    for (const candidate of globalShadows) {
      const first = firstOf(candidate.name);
      const own = first.own.get(uri);
      const reference = own ?? first.any;
      if (!reference) continue;
      found.push({ uri, lint: { code: "LocalShadow", from: candidate.from, to: candidate.to, message: message(candidate.name, reference, !!own), ...(own ? {} : { namedScript: reference.uri }) } });
    }
  }
  return found;
}

export function lintUnusedGlobalFunctions(
  program: LuauProgramNames,
  scripts: { uri: string; mentionsUnplaced: (name: string) => boolean; misreadStatements: NameRange[] }[],
  builtins: ReadonlySet<string>,
  runFiles: ReadonlySet<string>,
): { uri: string; lint: LuauLint }[] {
  const misreadIn = new Map(scripts.map(({ uri, misreadStatements }) => [uri, misreadStatements]));
  const definitions = new Map<string, LuauProgramNames["functions"][number][]>();
  const targets = new Set<AstNode>();
  for (const definition of program.functions) {
    if (definition.local || definition.receiver || definition.method || !(definition.target instanceof AstExprGlobal || definition.target instanceof AstExprLocal)) continue;
    targets.add(definition.target);
    if (definition.inType || refusesFunction(definition, runFiles)) continue;
    let list = definitions.get(definition.name);
    if (!list) definitions.set(definition.name, (list = []));
    list.push(definition);
  }
  const misread = (definition: LuauProgramNames["functions"][number]) =>
    !!misreadIn.get(definition.uri)?.some((range) => range.from <= definition.from && definition.from < range.to);
  const found: { uri: string; lint: LuauLint }[] = [];
  for (const [name, list] of definitions) {
    if (name.startsWith("_") || builtins.has(name) || program.uncertainNames.has(name)) continue;
    const global = program.globals.get(name);
    if (global && [...global.reads, ...global.writes].some((reference) => !reference.inType && !targets.has(reference.node))) continue;
    if (list.some(misread) || scripts.some((script) => script.mentionsUnplaced(name))) continue;
    const last = new Map<string, NameRange>();
    for (const { uri, from, to } of list) {
      const previous = last.get(uri);
      if (!previous || previous.from < from) last.set(uri, { from, to });
    }
    for (const [uri, range] of last) found.push({ uri, lint: { code: "FunctionUnused", ...range, message: functionUnusedMessage(name) } });
  }
  return found;
}

function sharedEnclosingFunction(references: readonly ProgramNameReference[]): AstExprFunction | undefined {
  let shared: readonly AstExprFunction[] | undefined;
  for (const { enclosingFunctions } of references) {
    if (!shared) shared = enclosingFunctions;
    else {
      let prefix = 0;
      while (prefix < shared.length && prefix < enclosingFunctions.length && shared[prefix] === enclosingFunctions[prefix]) prefix++;
      if (prefix < shared.length) shared = shared.slice(0, prefix);
    }
    if (!shared.length) break;
  }
  return shared?.[shared.length - 1];
}

function firstReference(references: readonly ProgramNameReference[]): ProgramNameReference {
  let first = references[0]!;
  for (const reference of references) {
    const a = normalizedUri(reference.uri);
    const b = normalizedUri(first.uri);
    if (a < b || (a === b && reference.from < first.from)) first = reference;
  }
  return first;
}

function isGlobalUsedOnlyLocally({ reads, writes }: Pick<ProgramGlobalName, "reads" | "writes">, top: AstExprFunction | undefined): boolean {
  if (top) return true;
  const readFirst = reads.some((reference) => !reference.enclosingFunctions.length || !reference.dominated);
  const writtenOutside = writes.some((reference) => !reference.enclosingFunctions.length);
  return !readFirst && !writtenOutside;
}

function globalUsedAsLocalMessage(
  name: string,
  top: AstExprFunction | undefined,
  first: ProgramNameReference,
  program: LuauProgramNames,
  line: (uri: string, offset: number) => number,
): string {
  if (top?.debugname) return `Global '${name}' is only used in the enclosing function '${top.debugname}'; consider changing it to local`;
  if (top) {
    const at = line(first.uri, program.scripts.get(first.uri)?.functionStarts.get(top) ?? first.from);
    return `Global '${name}' is only used in the enclosing function defined at line ${at}; consider changing it to local`;
  }
  return `Global '${name}' is never read before being written. Consider changing it to local`;
}

export function lintGlobalsUsedAsLocals(
  program: LuauProgramNames,
  scripts: { uri: string; uncertainGlobalUses: ReadonlySet<number>; outermostLocals: ReadonlySet<string>; mentionsUnplacedVariable: (name: string) => boolean; misreadStatements: NameRange[] }[],
  builtins: ReadonlySet<string>,
  line: (uri: string, offset: number) => number,
): { uri: string; lint: LuauLint }[] {
  const uncertain = new Map(scripts.map(({ uri, uncertainGlobalUses }) => [uri, uncertainGlobalUses]));
  const misreadIn = new Map(scripts.map(({ uri, misreadStatements }) => [uri, misreadStatements]));
  const hasUncertainReference = (references: readonly ProgramNameReference[]) =>
    references.some(
      (reference) =>
        uncertain.get(reference.uri)?.has(reference.from) ||
        misreadIn.get(reference.uri)?.some((range) => range.from <= reference.from && reference.from < range.to),
    );
  const found: { uri: string; lint: LuauLint }[] = [];
  for (const [name, global] of program.globals) {
    if (name === "_" || BUILTIN_GLOBALS.has(name) || builtins.has(name)) continue;
    const reads = global.reads.filter((reference) => !reference.inType);
    const writes = global.writes.filter((reference) => !reference.inType);
    if (!writes.some((reference) => reference.access === "write")) continue;
    if (global.definitions.some((definition) => definition.kind === "store" || definition.kind === "const")) continue;
    const references = [...new Set([...reads, ...writes])];
    const top = sharedEnclosingFunction(references);
    if (!isGlobalUsedOnlyLocally({ reads, writes }, top)) continue;
    if (program.uncertainNames.has(name) || scripts.some((script) => script.outermostLocals.has(name))) continue;
    if (hasUncertainReference(references) || scripts.some((script) => script.mentionsUnplacedVariable(name))) continue;
    const first = firstReference(references);
    found.push({ uri: first.uri, lint: { code: "GlobalUsedAsLocal", from: first.from, to: first.to, message: globalUsedAsLocalMessage(name, top, first, program, line) } });
  }
  return found;
}

export function lintDuplicateGlobalMembers(
  program: LuauProgramNames,
  scripts: { uri: string; topLevelMembers: readonly TopLevelMemberDefinition[] }[],
  message: (name: string, original: DuplicateFunctionReference) => string,
): { uri: string; lint: LuauLint }[] {
  const firsts = new Map<string, Map<string, TopLevelMemberDefinition>>();
  for (const { uri, topLevelMembers } of scripts) {
    for (const definition of topLevelMembers) {
      let byScript = firsts.get(definition.name);
      if (!byScript) firsts.set(definition.name, (byScript = new Map()));
      const own = byScript.get(uri);
      if (!own || definition.from < own.from) byScript.set(uri, definition);
    }
  }
  const found: { uri: string; lint: LuauLint }[] = [];
  for (const [name, byScript] of firsts) {
    if (byScript.size < 2 || program.uncertainNames.has(name.split(".")[0]!)) continue;
    const ordered = [...byScript].sort(([a, x], [b, y]) => (normalizedUri(a) < normalizedUri(b) ? -1 : normalizedUri(a) > normalizedUri(b) ? 1 : x.from - y.from));
    const [originalUri, original] = ordered[0]!;
    for (const [uri, definition] of ordered.slice(1)) {
      found.push({ uri, lint: { code: "DuplicateFunction", from: definition.from, to: definition.to, message: message(name, { uri: originalUri, from: original.from }), namedScript: originalUri } });
    }
  }
  return found;
}

export function duplicateGlobalMemberMessage(name: string, line: number, path: string): string {
  return `${duplicateFunctionMessage(name, line)} in '${path}'`;
}

export function lintBuiltinGlobalWrites(program: LuauProgramNames, runFiles: ReadonlySet<string> = new Set()): { uri: string; lint: LuauLint }[] {
  const found: { uri: string; lint: LuauLint }[] = [];
  for (const [name, global] of program.globals) {
    if (!BUILTIN_GLOBALS.has(name) || program.uncertainNames.has(name)) continue;
    const locals: { uri: string; from: number; scope?: AstStatBlock }[] = [];
    for (const [uri, names] of program.scripts) {
      for (const d of names.declarations) if (d.name === name && d.outermost) locals.push({ uri, from: d.from, scope: d.scope });
    }
    for (const definition of global.definitions) {
      const { uri, from, to, kind, scope, inType } = definition;
      if (inType || refusesDeclaration(definition, runFiles)) continue;
      const hidden = locals.some((local) => !(local.uri === uri && local.scope === scope && to <= local.from));
      if (hidden && kind !== "store" && kind !== "const") continue;
      found.push({ uri, lint: { code: "BuiltinGlobalWrite", from, to, message: `Built-in global '${name}' is overwritten here; consider using a local or changing the name` } });
    }
  }
  return found;
}
