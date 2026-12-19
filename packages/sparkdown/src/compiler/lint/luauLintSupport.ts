import type { Tree } from "@lezer/common";
import {
  AstExpr,
  AstExprError,
  AstExprFunction,
  AstExprLocal,
  AstStatBlock,
  AstType,
  AstTypePack,
  visitAst,
  type AstNode,
} from "../typecheck/luau/Ast";
import type { Location, Position } from "../typecheck/luau/Location";
import type { LuauAstUnit } from "../typecheck/bridge/readLuauAst";
import { LUAU_NAME_SOURCE } from "../syntax/ruleNames";
import type { LuauNameFacts, NameRange, NameRoot } from "./luauNames";

export const LUAU_LINT_CODES = [
  "LocalUnused",
  "UnreachableCode",
  "DuplicateCondition",
  "ForRange",
  "PlaceholderRead",
  "BuiltinGlobalWrite",
  "LocalShadow",
  "FunctionUnused",
  "SameLineStatement",
  "MultiLineStatement",
  "UninitializedLocal",
  "UnbalancedAssignment",
  "DuplicateFunction",
  "DuplicateLocal",
  "GlobalUsedAsLocal",
  "TableLiteral",
  "TableOperations",
  "DeprecatedApi",
  "ImplicitReturn",
  "MisleadingAndOr",
  "IntegerParsing",
  "ComparisonPrecedence",
  "FormatString",
] as const;

export type LuauLintCode = (typeof LUAU_LINT_CODES)[number];

export interface LuauLint {
  code: LuauLintCode;
  from: number;
  to: number;
  message: string;
}

export interface GlobalShadowCandidate extends NameRange {
  name: string;
}

export interface GlobalShadowReference {
  uri: string;
  from: number;
}

export interface TopLevelMemberDefinition extends NameRange {
  name: string;
}

export interface DuplicateFunctionReference {
  uri: string;
  from: number;
}

export interface LuauScriptLints {
  lints: LuauLint[];
  names: LuauNameFacts;
  roots: NameRoot[];
  globalShadows: GlobalShadowCandidate[];
  uncertainGlobalUses: ReadonlySet<number>;
  outermostLocals: ReadonlySet<string>;
  mentionsUnplaced: (name: string) => boolean;
  mentionsUnplacedVariable: (name: string) => boolean;
  misreadStatements: NameRange[];
  topLevelMembers: TopLevelMemberDefinition[];
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

export class Offsets {
  constructor(
    private readonly starts: number[],
    private readonly lines: number[] | undefined,
  ) {}

  line(position: Position): number {
    return this.lines?.[position.line] ?? position.line;
  }

  of(position: Position): number {
    return (this.starts[this.line(position)] ?? 0) + position.column;
  }

  range(location: Location): { from: number; to: number } {
    return { from: this.of(location.begin), to: this.of(location.end) };
  }
}

export const typeOnlyFunctions = new WeakSet<AstExprFunction>();

export function readToEnd(fn: AstNode): boolean {
  let complete = true;
  visitAst(fn, {
    visit(node) {
      if (node instanceof AstStatBlock && !node.hasEnd) complete = false;
      return complete;
    },
  });
  return complete;
}

export function completeFunctions(root: AstNode, functions: AstExprFunction[]): void {
  let inType = false;
  const visitor = {
    visit(node: AstNode): boolean {
      if ((node instanceof AstType || node instanceof AstTypePack) && !inType) {
        inType = true;
        visitAst(node, visitor);
        inType = false;
        return false;
      }
      if (!(node instanceof AstExprFunction)) return true;
      if (readToEnd(node)) {
        functions.push(node);
        if (inType) typeOnlyFunctions.add(node);
      }
      return false;
    },
  };
  visitAst(root, visitor);
}

export function definedFunctions(unit: LuauAstUnit): AstExprFunction[] {
  const functions: AstExprFunction[] = [];
  for (const source of unit.statements) completeFunctions(source.statement, functions);
  return functions;
}

export function isLocalWrite(target: AstExpr): boolean {
  if (target instanceof AstExprLocal) return true;
  return target instanceof AstExprError && target.expressions.length === 1 && target.expressions[0] instanceof AstExprLocal;
}

export function keywordWords(tree: Tree, text: string, from: number, to: number, names: Set<string>): { name: string; at: number }[] {
  const found: { name: string; at: number }[] = [];
  if (names.size === 0) return found;
  const word = new RegExp(LUAU_NAME_SOURCE, "g");
  for (const match of text.slice(from, to).matchAll(word)) {
    if (!names.has(match[0])) continue;
    const at = from + match.index;
    if (tree.resolveInner(at, 1).name.endsWith("Keyword")) found.push({ name: match[0], at });
  }
  return found;
}

export function normalizedUri(uri: string): string {
  try {
    return new URL(uri).href;
  } catch {
    return uri;
  }
}

export function functionUnusedMessage(name: string): string {
  return `Function '${name}' is never used; prefix with '_' to silence`;
}

export function duplicateFunctionMessage(name: string, line: number): string {
  return `Duplicate function definition: '${name}' also defined on line ${line}`;
}
