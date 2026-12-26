import STDLIB_DEFINITION from "../../../language/sparkdown.stdlib.json";

export type PureStdLibType = "number" | "string";

export const VARIADIC_ARITY = -1;

export const METHOD_PREFIX = "__method_";

export interface StdLibSignature {
  arity: number;
  minArgs?: number;
  pure?: true | PureStdLibType[];
  validatesArgs?: true;
  deprecated?: string;
  params?: string[];
}

interface StdLibSignatureSource {
  arity: number | "variadic";
  minArgs?: number;
  pure?: true | PureStdLibType[];
  validatesArgs?: true;
  deprecated?: string;
  params?: string[];
}

interface InkAliasSource {
  target: string;
  argCount?: number;
}

interface StdLibDefinition {
  functions: Record<string, StdLibSignatureSource>;
  constants: string[];
  methods: string[];
  inkAliases: Record<string, Record<string, InkAliasSource>>;
}

const DEFINITION = STDLIB_DEFINITION as StdLibDefinition;

export const STDLIB_SIGNATURES: ReadonlyMap<string, StdLibSignature> = new Map(
  Object.entries(DEFINITION.functions).map(([name, { arity, ...rest }]) => [
    name,
    { arity: arity === "variadic" ? VARIADIC_ARITY : arity, ...rest },
  ]),
);

export const STDLIB_CONSTANT_NAMES: ReadonlySet<string> = new Set(
  DEFINITION.constants,
);

export const STDLIB_METHOD_NAMES: ReadonlySet<string> = new Set(
  DEFINITION.methods,
);

export const STDLIB_ALIAS_NAMES: ReadonlySet<string> = new Set(
  Object.entries(DEFINITION.inkAliases).flatMap(([receiver, aliases]) =>
    Object.keys(aliases).map((method) => `${receiver}.${method}`),
  ),
);

export const INK_BUILTIN_NAMES: ReadonlySet<string> = new Set(
  Object.values(DEFINITION.inkAliases).flatMap((aliases) =>
    Object.values(aliases).map(({ target }) => target),
  ),
);

const STDLIB_NAMESPACES: ReadonlySet<string> = new Set(
  [...STDLIB_SIGNATURES.keys()].flatMap((name) => {
    const segments = name.split(".");
    return segments.slice(1).map((_, i) => segments.slice(0, i + 1).join("."));
  }),
);

export function lookupStdLibSignature(name: string): StdLibSignature | null {
  return STDLIB_SIGNATURES.get(name) ?? null;
}

export function isStdLibFunctionName(name: string): boolean {
  return STDLIB_SIGNATURES.has(name);
}

export function isStdLibNamespaceName(name: string): boolean {
  return STDLIB_NAMESPACES.has(name);
}

export function isStdLibConstantName(name: string): boolean {
  return STDLIB_CONSTANT_NAMES.has(name);
}

export function builtinMethodNative(name: string): string | null {
  return STDLIB_METHOD_NAMES.has(name) ? `${METHOD_PREFIX}${name}` : null;
}

export function isStateAwareStdLib(name: string): boolean {
  const signature = lookupStdLibSignature(name);
  return signature != null && !signature.pure;
}

export function lookupStdLibDeprecation(name: string): string | null {
  return lookupStdLibSignature(name)?.deprecated ?? null;
}

export function lookupStdLibBuiltin(
  receiverName: string,
  methodName: string,
  argCount: number,
): string | null {
  const aliases = Object.hasOwn(DEFINITION.inkAliases, receiverName)
    ? DEFINITION.inkAliases[receiverName]!
    : null;
  const alias =
    aliases && Object.hasOwn(aliases, methodName) ? aliases[methodName]! : null;
  if (
    alias &&
    (alias.argCount === undefined || alias.argCount === argCount)
  ) {
    return alias.target;
  }
  const fullName = `${receiverName}.${methodName}`;
  return isStdLibFunctionName(fullName) ? fullName : null;
}

export function lookupGlobalStdLibBuiltin(name: string): string | null {
  return isStdLibFunctionName(name) ? name : null;
}

export function pureStdLibTypes(
  signature: StdLibSignature,
): PureStdLibType[] | null {
  if (signature.pure === true) return ["number"];
  if (Array.isArray(signature.pure) && signature.pure.length > 0) {
    return signature.pure;
  }
  return null;
}

export function isPureNumberStdLibOp(name: string): boolean {
  const signature = lookupStdLibSignature(name);
  if (!signature) return false;
  const types = pureStdLibTypes(signature);
  return !!types && types.length === 1 && types[0] === "number";
}

export function missingStdLibArgMessage(name: string, index: number): string {
  const expected = lookupStdLibSignature(name)?.params?.[index - 1];
  if (expected === "any") return `missing argument #${index}`;
  const message = `missing argument #${index} to '${name.slice(name.lastIndexOf(".") + 1)}'`;
  return expected ? `${message} (${expected} expected)` : message;
}

export function stdLibRequiredArgs(signature: StdLibSignature): number {
  return signature.arity >= 0 ? signature.arity : (signature.minArgs ?? 0);
}
