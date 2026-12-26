import type { Tree } from "@lezer/common";
import {
  AstExpr,
  AstExprError,
  AstExprFunction,
  AstExprLocal,
  AstStatBlock,
  AstStatLocal,
  AstType,
  AstTypePack,
  visitAst,
  type AstLocal,
  type AstNode,
  type AstVisitor,
} from "../typecheck/luau/Ast";
import type { Location, Position } from "../typecheck/luau/Location";
import { armsBeside, isAlternatorExpr, type ArmBlock, type AstExprAlternator, type LuauAstUnit } from "../typecheck/bridge/readLuauAst";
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

type AstWalk = (node: AstNode) => void;

interface WrittenArms {
  nodes: readonly AstNode[];
  errors: readonly { location: Location }[];
}

export class AlternatorArms {
  readonly localUses = new Set<number>();
  readonly locals = new Set<AstLocal>();
  private readonly known = new Map<AstExprAlternator, WrittenArms>();
  private readonly linted = new Set<AstExprAlternator>();
  private readonly lintedStarts = new Set<number>();
  private readonly storyArmStarts = new Set<number>();
  private readonly errors = new Map<Offsets, { location: Location }[]>();

  private of(alternator: AstExprAlternator, offsets: Offsets): WrittenArms {
    const known = this.known.get(alternator);
    if (known) return known;
    const { condition, arms = [] } = armsBeside(alternator) ?? {};
    const written = {
      nodes: [...(condition ? [condition.expr] : []), ...arms.map(({ block }) => block)],
      errors: [...(condition?.errors ?? []), ...arms.flatMap(({ parts }) => parts.flatMap((part) => part.errors))],
    };
    this.known.set(alternator, written);
    const visit = (node: AstNode) => {
      if (node instanceof AstExprLocal) this.localUses.add(offsets.of(node.location.begin));
      return true;
    };
    for (const node of written.nodes) visitAst(node, { visit });
    return written;
  }

  errorsAt(offsets: Offsets): readonly { location: Location }[] {
    return this.errors.get(offsets) ?? [];
  }

  isLintedAt(offset: number): boolean {
    return this.lintedStarts.has(offset);
  }

  isInStoryArm(offset: number): boolean {
    return this.storyArmStarts.has(offset);
  }

  addStoryArm(block: ArmBlock, functions: readonly AstExprFunction[], offsets: Offsets, errors: readonly { location: Location }[]): void {
    this.errors.set(offsets, [...errors]);
    const place = (node: AstNode) => {
      this.storyArmStarts.add(offsets.of(node.location.begin));
      return true;
    };
    visitAst(block, { visit: place });
    for (const fn of functions) visitAst(fn, { visit: (node) => this.addLocals(node) });
  }

  private addLocals(node: AstNode): true {
    if (node instanceof AstStatLocal) for (const local of node.vars) this.locals.add(local);
    return true;
  }

  walkFunction(fn: AstExprFunction, offsets: Offsets, enter: (node: AstNode, walk: AstWalk) => boolean): void {
    this.visit(fn, offsets, enter, (alternator) => {
      this.lint(alternator, offsets);
      return true;
    });
  }

  walkMember(expr: AstExpr, offsets: Offsets, enter: (node: AstNode, walk: AstWalk) => boolean): void {
    this.visit(expr, offsets, enter, () => true);
  }

  walk(root: AstNode, offsets: Offsets, enter: (node: AstNode, walk: AstWalk) => boolean): void {
    this.visit(root, offsets, enter, (alternator) => this.linted.has(alternator));
  }

  private visit(root: AstNode, offsets: Offsets, enter: (node: AstNode, walk: AstWalk) => boolean, opens: (alternator: AstExprAlternator) => boolean): void {
    const walk = (node: AstNode) => visitAst(node, visitor);
    const visitor: AstVisitor = {
      visit: (node) => {
        const entered = enter(node, walk);
        if (entered && isAlternatorExpr(node) && opens(node)) this.of(node, offsets).nodes.forEach(walk);
        return entered;
      },
    };
    walk(root);
  }

  private lint(alternator: AstExprAlternator, offsets: Offsets): void {
    if (this.linted.has(alternator)) return;
    this.linted.add(alternator);
    const { nodes, errors } = this.of(alternator, offsets);
    if (errors.length) this.errors.set(offsets, [...this.errorsAt(offsets), ...errors]);
    const visit = (node: AstNode) => {
      this.lintedStarts.add(offsets.of(node.location.begin));
      return this.addLocals(node);
    };
    for (const node of nodes) visitAst(node, { visit });
  }
}

export const typeOnlyFunctions = new WeakSet<AstExprFunction>();

export function isTypeNode(node: AstNode): boolean {
  return node instanceof AstType || node instanceof AstTypePack;
}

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
      if (isTypeNode(node) && !inType) {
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
