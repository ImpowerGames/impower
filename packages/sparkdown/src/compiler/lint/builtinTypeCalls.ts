import { AstExprCall, AstExprConstantString, AstExprIndexExpr, AstExprIndexName, AstExprSparkdownCallShorthand } from "../typecheck/luau/Ast";
import type { LuauNameFacts, LuauProgramNames, NameHolder, NameRange, ProgramNameReference } from "./luauNames";

export interface BuiltinTypeCall extends NameRange {
  uri: string;
  name: string;
}

export const builtinTypeCallMessage = (name: string): string => `\`${name}\` is a builtin type, so it cannot be called`;

const GLOBALS_TABLE = "_G";
const FUNCTION_ENVIRONMENT = "getfenv";

function memberName(holder: NameHolder | undefined): string | undefined {
  if (holder instanceof AstExprIndexName && holder.op === ".") return holder.index;
  if (holder instanceof AstExprIndexExpr && holder.index instanceof AstExprConstantString) return holder.index.value;
  return undefined;
}

const isCall = (holder: NameHolder | undefined): boolean =>
  holder instanceof AstExprCall || holder instanceof AstExprSparkdownCallShorthand;

const usedAsValue = ({ holder }: ProgramNameReference): boolean =>
  holder === undefined || (holder instanceof AstExprIndexName && holder.op === ":");

export function findBuiltinTypeCalls(
  program: LuauProgramNames,
  scripts: readonly { uri: string; names: LuauNameFacts; uncertainGlobalUses: ReadonlySet<number> }[],
  builtins: ReadonlySet<string>,
): BuiltinTypeCall[] {
  const uncertain = new Map(scripts.map(({ uri, uncertainGlobalUses }) => [uri, uncertainGlobalUses]));
  const makesCallable = scripts.some(({ names }) => names.namesCallMetamethod);
  const throughGlobals = (program.globals.get(GLOBALS_TABLE)?.reads ?? []).map(({ holder }) => memberName(holder));
  const anyGlobalWritten = program.globals.has(FUNCTION_ENVIRONMENT) || throughGlobals.includes(undefined) || throughGlobals.includes(GLOBALS_TABLE);
  if (anyGlobalWritten) return [];
  const found: BuiltinTypeCall[] = [];
  for (const [name, { definitions, reads }] of program.globals) {
    if (!builtins.has(name) || definitions.length > 0 || throughGlobals.includes(name)) continue;
    if (program.uncertainNames.has(name) || (makesCallable && reads.some(usedAsValue))) continue;
    for (const { uri, from, to, holder, inType, ignored } of reads) {
      if (inType || ignored || !isCall(holder) || uncertain.get(uri)?.has(from)) continue;
      found.push({ uri, name, from, to });
    }
  }
  return found;
}
