import { DivertTarget } from "../Divert/DivertTarget";
import { CallValueExpression } from "../Expression/CallValueExpression";
import { ClosureExpression } from "../Expression/ClosureExpression";
import { NumberExpression } from "../Expression/NumberExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FunctionCall } from "../FunctionCall";
import type { ParsedObject } from "../Object";
import type { VariableAssignment } from "./VariableAssignment";
import { VariableReference } from "./VariableReference";

type Declared = readonly [key: string, declaration: VariableAssignment];

interface InitialReads {
  readonly names: ReadonlySet<string>;
  readonly calledLibraries: ReadonlySet<string>;
  readonly runsStoryCode: boolean;
}

const DEFINING_CALLS: ReadonlySet<string> = new Set(["__def", "__defs", "__amend"]);

const readsByDeclaration = new WeakMap<VariableAssignment, InitialReads>();

function readInitially(declaration: VariableAssignment): InitialReads {
  const names = new Set<string>();
  const calledLibraries = new Set<string>();
  let runsStoryCode = false;
  const visit = (object: ParsedObject, isDefined: boolean): void => {
    if (object instanceof ClosureExpression || object instanceof DivertTarget) {
      runsStoryCode ||= !isDefined;
      return;
    }
    if (object instanceof FunctionCall) {
      const defines = DEFINING_CALLS.has(object.name);
      runsStoryCode ||= !defines && !FunctionCall.IsBuiltIn(object.name);
      const library = object.builtinPath?.[0];
      if (library !== undefined) calledLibraries.add(library);
      for (const argument of object.args) visit(argument, defines);
      return;
    }
    if (object instanceof CallValueExpression) runsStoryCode = true;
    if (object instanceof VariableReference) names.add(object.path[0] ?? object.name);
    if ((object instanceof NumberExpression || object instanceof StringExpression) && object.library) {
      names.add(object.library.library);
    }
    for (const child of object.content) visit(child, isDefined);
  };
  for (const { expression, discarded } of [declaration, ...declaration.statementGlobals]) {
    if (expression) visit(expression, false);
    for (const value of discarded) visit(value, false);
  }
  return { names, calledLibraries, runsStoryCode };
}

function initialReads(declaration: VariableAssignment): InitialReads {
  const reads = readsByDeclaration.get(declaration) ?? readInitially(declaration);
  readsByDeclaration.set(declaration, reads);
  return reads;
}

const isStore = (declaration: VariableAssignment): boolean =>
  !declaration.isDefineDeclaration &&
  !declaration.isPropertyDeclaration &&
  !declaration.isPreludeDeclaration &&
  !declaration.structDefinition;

function storesReadBy(
  definitions: readonly VariableAssignment[],
  stores: ReadonlyMap<string, VariableAssignment>,
  isScriptName: (name: string) => boolean,
): ReadonlySet<VariableAssignment> {
  const read = new Set<VariableAssignment>();
  const readers = [...definitions];
  for (let reader = readers.pop(); reader; reader = readers.pop()) {
    const { names, calledLibraries, runsStoryCode } = initialReads(reader);
    if (runsStoryCode || [...calledLibraries].some(isScriptName)) return new Set(stores.values());
    for (const name of names) {
      const store = stores.get(name);
      if (!store || read.has(store)) continue;
      read.add(store);
      for (const global of store.statementGlobals) read.add(global);
      readers.push(store);
    }
  }
  return read;
}

export function withAmendments(
  declarations: Iterable<Declared>,
  amendments: readonly VariableAssignment[],
  isScriptName: (name: string) => boolean,
): Iterable<Declared> {
  if (amendments.length === 0) return declarations;
  const declared = [...declarations];
  const stores = new Map(declared.filter(([, declaration]) => isStore(declaration)));
  const definitions = declared.flatMap(([, declaration]) => (isStore(declaration) ? [] : [declaration]));
  const early = storesReadBy([...definitions, ...amendments], stores, isScriptName);
  const isLate = ([, declaration]: Declared): boolean => isStore(declaration) && !early.has(declaration);
  return [
    ...declared.filter((entry) => !isLate(entry)),
    ...amendments.map((amendment): Declared => [amendment.variableName, amendment]),
    ...declared.filter(isLate),
  ];
}
