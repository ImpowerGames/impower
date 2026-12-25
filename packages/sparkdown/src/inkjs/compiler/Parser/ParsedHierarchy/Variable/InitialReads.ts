import { CHANGED_ARGUMENT, FIRST_ARGUMENT } from "../../../../../program/stdlib/changedArguments";
import { DivertTarget } from "../Divert/DivertTarget";
import { CallValueExpression } from "../Expression/CallValueExpression";
import { ClosureExpression } from "../Expression/ClosureExpression";
import { IndexExpression } from "../Expression/IndexExpression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { StashAndRereadExpression } from "../Expression/StashAndRereadExpression";
import { StringExpression } from "../Expression/StringExpression";
import type { Changes, GivenCall, Held, Reference } from "../Flow/FunctionReads";
import { FunctionCall } from "../FunctionCall";
import type { ParsedObject } from "../Object";
import type { VariableAssignment } from "./VariableAssignment";
import { VariableReference } from "./VariableReference";

export interface Target {
  readonly kind: string;
  readonly member: string | null;
  readonly parent?: string | null;
}

export interface InitialReads {
  readonly references: readonly Reference[];
  readonly calledLibraries: ReadonlySet<string>;
  readonly flows: ReadonlySet<string>;
  readonly runsStoryCode: boolean;
  readonly makesInstances: boolean;
  readonly changes: Changes | null;
  readonly calls: readonly GivenCall[];
  readonly callsValues: boolean;
  readonly methods: readonly (readonly [name: string, flow: string])[];
  readonly defines: Target | null;
  readonly statesInit: boolean;
}

const DEFINING_CALLS: ReadonlySet<string> = new Set(["__def", "__defs", "__amend"]);

const readsByDeclaration = new WeakMap<VariableAssignment, InitialReads>();

function defined({ expression }: VariableAssignment): Pick<InitialReads, "defines" | "statesInit"> {
  if (!(expression instanceof FunctionCall) || !DEFINING_CALLS.has(expression.name)) {
    return { defines: null, statesInit: false };
  }
  const [table, name, kind, parent] = expression.args.map((argument) =>
    argument instanceof StringExpression ? argument.toString() : argument,
  );
  const written = typeof name === "string" ? name : "";
  return {
    defines:
      kind && typeof kind === "string"
        ? { kind, member: written, parent: typeof parent === "string" ? parent : null }
        : { kind: written, member: null },
    statesInit: table instanceof ObjectExpression && table.entries.some(({ key }) => key === "init"),
  };
}

const referenceOf = ({ path, name }: VariableReference): Reference => ({ name: path[0] ?? name, member: path[1] });

const holdsNamedValue = (object: ParsedObject): boolean =>
  object instanceof ObjectExpression &&
  object.entries.some(
    ({ value }) => (value instanceof VariableReference && value.path.length === 1) || holdsNamedValue(value),
  );

function heldBy(object: ParsedObject): Held {
  if (object instanceof StashAndRereadExpression) return heldBy(object.innerExpression);
  if (object instanceof IndexExpression) return heldBy(object.baseExpression);
  if (object instanceof VariableReference) return referenceOf(object);
  const isMade =
    (object instanceof ObjectExpression && !holdsNamedValue(object)) ||
    object instanceof NumberExpression ||
    object instanceof StringExpression ||
    (object instanceof FunctionCall && object.name === "__new");
  return isMade ? "own" : null;
}

function readInitially(declaration: VariableAssignment): InitialReads {
  const references: Reference[] = [];
  const calledLibraries = new Set<string>();
  const flows = new Set<string>();
  let runsStoryCode = false;
  let makesInstances = false;
  const calls: GivenCall[] = [];
  const changedTables: Reference[] = [];
  let changesTable = false;
  let changesUntraced = false;
  let callsValues = false;
  const methods: [string, string][] = [];
  const visit = (object: ParsedObject, isDefined: boolean): void => {
    if (object instanceof ClosureExpression || object instanceof DivertTarget) {
      runsStoryCode ||= !isDefined;
      const { divert } = object instanceof ClosureExpression ? object.fn : object;
      flows.add(divert.writtenTargetName);
      return;
    }
    if (object instanceof FunctionCall) {
      const defines = DEFINING_CALLS.has(object.name);
      makesInstances ||= object.name === "__new";
      const position = CHANGED_ARGUMENT.get(object.authoredName);
      if (position !== undefined) {
        const changed = object.args[position] ?? object.args[FIRST_ARGUMENT];
        changesTable = true;
        const held = changed ? heldBy(changed) : "own";
        if (held === null) changesUntraced = true;
        else if (typeof held === "object" && "name" in held) changedTables.push(held);
      }
      if (!defines && !FunctionCall.IsBuiltIn(object.name)) {
        runsStoryCode = true;
        references.push({ name: object.name });
        calls.push({ name: object.name, given: object.args.map(heldBy) });
      }
      const library = object.builtinPath?.[0];
      if (library !== undefined) {
        calledLibraries.add(library);
        references.push({ name: library });
      }
      const [made, ...given] = object.args;
      if (object.name === "__new" && made instanceof VariableReference) {
        references.push({ name: made.path[0] ?? made.name, member: made.path[1] ?? null });
        for (const child of made.content) visit(child, false);
        for (const argument of given) visit(argument, false);
        return;
      }
      for (const argument of object.args) visit(argument, defines);
      return;
    }
    if (object instanceof CallValueExpression) {
      const { methodName, args } = object;
      const [receiver, ...given] = args;
      runsStoryCode = true;
      if (methodName && receiver) calls.push({ name: methodName, receiver: heldBy(receiver), given: given.map(heldBy) });
      else callsValues = true;
    }
    if (object instanceof ObjectExpression) {
      for (const { key, value } of object.entries) {
        if (typeof key === "string" && value instanceof ClosureExpression) {
          methods.push([key, value.fn.divert.writtenTargetName]);
        }
      }
    }
    if (object instanceof VariableReference) {
      references.push(referenceOf(object));
    }
    if ((object instanceof NumberExpression || object instanceof StringExpression) && object.library) {
      references.push({ name: object.library.library });
    }
    for (const child of object.content) visit(child, isDefined);
  };
  for (const { expression, discarded } of [declaration, ...declaration.statementGlobals]) {
    if (expression) visit(expression, false);
    for (const value of discarded) visit(value, false);
  }
  const changes = changesTable
    ? {
        names: [],
        tables: changedTables,
        parameters: [],
        self: false,
        isUntraced: changesUntraced,
        anyTableReached: changesUntraced,
      }
    : null;
  return {
    references,
    calledLibraries,
    flows,
    runsStoryCode,
    makesInstances,
    changes,
    calls,
    callsValues,
    methods,
    ...defined(declaration),
  };
}

export function initialReads(declaration: VariableAssignment): InitialReads {
  const reads = readsByDeclaration.get(declaration) ?? readInitially(declaration);
  readsByDeclaration.set(declaration, reads);
  return reads;
}
