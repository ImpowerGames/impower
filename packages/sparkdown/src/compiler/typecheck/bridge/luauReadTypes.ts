import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { VALUE_EXPECTED_TOKENS } from "../../syntax/luauTreeHelpers";
import {
  AstAttrType,
  AstExpr,
  AstStat,
  AstStatBlock,
  AstType,
  BinaryOp,
  type AstExprSparkdownConditionalAlternator,
  type AstExprSparkdownSequentialAlternator,
  type SparkdownAlternatorArm,
} from "../luau/Ast";
import { Position, type Location } from "../luau/Location";
import type { HotComment } from "../luau/Module";

export interface LuauSyntaxError {
  location: Location;
  message: string;
  sparkdown?: true;
  missingDo?: { loop: number; from: number; to: number };
  missingAttributedFunction?: true;
  atExpression?: true;
  pastChunkEnd?: Location;
  malformed?: MalformedConstruct;
  unread?: true;
  ofString?: true;
  opener?: Location;
  ifElse?: Location;
  awaiting?: Location;
}

export type MalformedConstruct = "type" | "annotation" | "expression" | "statement" | "declaration" | "attribute";

export interface TreeNodeRef {
  name: string;
  from: number;
  to: number;
}

export interface LuauStatementSource {
  statement: AstStat;
  from: number;
  nodes: TreeNodeRef[];
  errorsFrom: number;
}

interface AlternatorReading {
  nodes: readonly SyntaxNodeLike[];
  errors: readonly LuauSyntaxError[];
}

export interface AlternatorValue extends AlternatorReading {
  kind: "value";
  expr: AstExpr;
}

export interface AlternatorStatements extends AlternatorReading {
  kind: "statements";
  statements: readonly LuauStatementSource[];
}

export type AlternatorPart = AlternatorValue | AlternatorStatements;

export class ArmBlock extends AstStatBlock {
  constructor(
    location: Location,
    body: AstStat[],
    readonly bar: Position,
  ) {
    super(location, body);
  }
}

export class AlternatorArmBlock extends ArmBlock {}

export interface StoryArm {
  block: ArmBlock;
  errors: LuauSyntaxError[];
  statements: LuauStatementSource[];
  lines: number[];
}

export interface AlternatorArm extends SparkdownAlternatorArm {
  block: AlternatorArmBlock;
  nodes: AlternatorPart["nodes"];
  parts: readonly AlternatorPart[];
}

export type AstExprAlternator = (AstExprSparkdownConditionalAlternator | AstExprSparkdownSequentialAlternator) & {
  condition?: AlternatorValue;
  arms: readonly AlternatorArm[];
};

export interface LuauAstUnit {
  kind: "file" | "prelude" | "flow" | "definition" | "definitionFunction" | "block";
  root: AstStatBlock;
  errors: LuauSyntaxError[];
  hotcomments: HotComment[];
  statements: LuauStatementSource[];
  unreadStatements?: readonly { from: number; to: number }[];
  header?: TreeNodeRef;
  lines?: number[];
  key?: string;
  tokenRanges?: Location[];
  markRanges?: Location[];
  reportedIn?: readonly Location[];
  unreadTypes?: readonly Location[];
  withArms?: LuauAstUnit;
}

export type ArmReading = "children" | "beside" | "besideInFunctions";

export interface ReadOptions {
  unitLines?: boolean;
  arms?: ArmReading;
  eofOnNextLine?: boolean;
  targetName?: string;
  isArm?: boolean;
  lines?: number[];
}

export interface LuauAstUnits {
  prelude: LuauAstUnit;
  flows: LuauAstUnit[];
  emptyFlows: LuauAstUnit[];
  definitions: LuauAstUnit[];
  definitionFunctions: LuauAstUnit[];
  flowRanges: readonly { from: number; to: number }[];
}

export interface LuauTrivia {
  tokens: { from: number; to: number; text: string }[];
  comments: { from: number; to: number; line: boolean }[];
}

export function statementAt(unit: LuauAstUnit, node: TreeNodeRef): AstStat | undefined {
  for (const source of unit.statements) {
    const first = source.nodes[0];
    if (first && first.from === node.from && first.name === node.name) return source.statement;
  }
  return undefined;
}

export interface DocumentEdit {
  readonly text: string;
  readonly from: number;
  readonly suffix: number;
}

export type TokenKind =
  | "eof"
  | "unfinishedComment"
  | "name"
  | "keyword"
  | "symbol"
  | "attribute"
  | "attributeOpen"
  | "number"
  | "string"
  | "rawstring"
  | "interp"
  | "sparkdown"
  | "new"
  | "mark"
  | "store"
  | "choose"
  | "chooseThen"
  | "chooseEnd"
  | "choice"
  | "statement"
  | "flowArgument"
  | "unknown"
  | "break";

export interface Token {
  kind: TokenKind;
  text: string;
  from: number;
  to: number;
  location: Location;
  node?: SyntaxNodeLike;
  source: number;
  story?: true;
  authoredEnd?: true;
  storyStatementEnd?: true;
  unclosedEnd?: true;
  loopHeaderEnd?: true;
  loopHeader?: true;
  methodColon?: true;
  authoredIsland?: number;
  unread?: true;
  strayInTable?: true;
  lexemesOf?: { token: Token; count: number };
  broken?: true;
  malformedName?: { to: number; text: string; location: Location };
  section?: true;
  openInterpolations?: number[];
  written?: true;
  method?: string;
  luauCodeStore?: true;
  arm?: true;
}

interface BinaryOpPriority {
  left: number;
  right: number;
}

export interface Name {
  name: string;
  location: Location;
}

export interface Binding {
  name: Name;
  annotation: AstType | undefined;
  isConst: boolean;
}

export interface ScopeListener {
  opened(): void;
  closed(at: Token): void;
  declared(name: Name, visibleFrom: Position): void;
  chooseOpened(): void;
  chooseThen(at: Token): void;
  held(token: Token): void;
  readonly depth: number;
  unwind(depth: number, at: Token): void;
}

export interface FunctionState {
  vararg: boolean;
  loopDepth: number;
  isArm?: boolean;
  luau?: boolean;
}

export class LineIndex {
  readonly starts: number[];

  constructor(
    public text: string,
    starts?: number[],
  ) {
    this.starts = starts ?? [0];
    if (!starts) for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) this.starts.push(i + 1);
  }

  lineAt(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  lineEnd(line: number): number {
    const next = this.starts[line + 1];
    return next === undefined ? this.text.length : next - 1;
  }

  position(offset: number): Position {
    const line = this.lineAt(offset);
    return new Position(line, offset - this.starts[line]!);
  }
}

export class UnitLineIndex extends LineIndex {
  constructor(
    index: LineIndex,
    readonly lines: number[],
  ) {
    super(index.text, index.starts);
  }

  unitPosition(position: Position): Position {
    let lo = 0;
    let hi = this.lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lines[mid]! <= position.line) lo = mid;
      else hi = mid - 1;
    }
    return new Position(lo, position.column);
  }

  override position(offset: number): Position {
    return this.unitPosition(super.position(offset));
  }
}

export interface ReadContext {
  text: string;
  index: LineIndex;
}

export interface OpenBlock {
  begin: Token | undefined;
  ended: boolean;
}

export interface StatementSpan {
  tokens: Token[];
  first: number;
  end: number;
  errorsFrom: number;
  errorsTo: number;
}

export interface ContinuedString {
  strings: string[];
  expressions: AstExpr[];
  end?: number;
}

export class FatalReadError extends Error {
  constructor(
    readonly location: Location,
    message: string,
  ) {
    super(message);
  }
}

export const SPARKDOWN_TOKENS: ReadonlySet<TokenKind> = new Set([
  "mark",
  "store",
  "choose",
  "chooseThen",
  "chooseEnd",
  "break",
  "sparkdown",
  "new",
]);

export const BLOCK_DELIMITERS: ReadonlySet<string> = new Set(["end", "else", "then", "do"]);
export const OPENERS: ReadonlySet<string> = new Set(["(", "[", "{"]);
export const CLOSERS: ReadonlySet<string> = new Set([")", "]", "}"]);
export const BLOCK_CLOSERS = new Set(["end", "else", "elseif", "until"]);
export const BRACKET_CLOSERS = new Set([")", "]", "}", ">"]);
export const LUAU_LOOPS = new Set(["LuauWhileLoop", "LuauForLoop"]);
export const METHOD_COLON_RULES = new Set([
  "LuauLoopHeaderMethodColon",
  "LuauIfHeaderMethodColon",
  "LuauExpressionKeywordMethodAccessor",
]);
export const TYPE_KEYWORDS = new Set(["nil", "true", "false"]);
export const AWAITS_VALUE: ReadonlySet<string> = new Set([...VALUE_EXPECTED_TOKENS].filter((text) => text !== "in"));

export const KEYWORDS = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
]);

export const OWN_CLOSERS: Readonly<Record<string, ReadonlySet<string>>> = (() => {
  const end = new Set(["end"]);
  const branches = new Set(["end", "else", "elseif"]);
  const none = new Set<string>();
  return {
    LuauIfBlock: branches,
    LuauElseifBlock: branches,
    LuauElseBlock: end,
    LuauRepeatLoop: new Set(["until"]),
    LuauForLoop: end,
    LuauWhileLoop: end,
    LuauDoBlock: end,
    LuauFunctionBody: end,
    LuauFunctionDefinition: end,
    LuauFunctionTypeDeclaration: end,
    LuauMethodDefinition: end,
    LuauAlternatorArms: end,
    LuauFunctionCallParameters: none,
    LuauFunctionParameters: none,
    LuauParenthetical: none,
    LuauPropertyIndexer: none,
    LuauTable: none,
    LuauDefineBody: none,
    LuauDefineBlock: none,
    LuauTableIndexDeclaration: none,
    LuauTypeofFunctionParameters: none,
    LuauSparkleHandlerClosure: none,
    LuauTypeFunctionParameters: none,
    LuauTypeTableStruct: none,
    LuauTypeTableIndexer: none,
    LuauNamedTypeArguments: none,
    LuauTypeGenerics: none,
    LuauGenericsDeclaration: none,
    LuauGenericsInstantiation: none,
  };
})();

export const SYMBOLS = [
  "...",
  "..=",
  "//=",
  "..",
  "::",
  "==",
  "~=",
  "<=",
  ">=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "^=",
  "\\=",
  "->",
  "//",
  "&&",
  "||",
  "!=",
  "+",
  "-",
  "*",
  "/",
  "\\",
  "%",
  "^",
  "#",
  "<",
  ">",
  "=",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ":",
  ",",
  ".",
  "|",
  "&",
  "?",
  "@",
  "!",
];

export const BINARY_PRIORITY: readonly BinaryOpPriority[] = [
  { left: 6, right: 6 },
  { left: 6, right: 6 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 10, right: 9 },
  { left: 5, right: 4 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 2, right: 2 },
  { left: 1, right: 1 },
];

export const UNARY_PRIORITY = 8;

export const BINARY_OPS = new Map<string, BinaryOp>([
  ["+", BinaryOp.Add],
  ["-", BinaryOp.Sub],
  ["*", BinaryOp.Mul],
  ["/", BinaryOp.Div],
  ["//", BinaryOp.FloorDiv],
  ["\\", BinaryOp.FloorDiv],
  ["%", BinaryOp.Mod],
  ["^", BinaryOp.Pow],
  ["..", BinaryOp.Concat],
  ["~=", BinaryOp.CompareNe],
  ["==", BinaryOp.CompareEq],
  ["<", BinaryOp.CompareLt],
  ["<=", BinaryOp.CompareLe],
  [">", BinaryOp.CompareGt],
  [">=", BinaryOp.CompareGe],
]);

export const COMPOUND_OPS = new Map<string, BinaryOp>([
  ["+=", BinaryOp.Add],
  ["-=", BinaryOp.Sub],
  ["*=", BinaryOp.Mul],
  ["/=", BinaryOp.Div],
  ["//=", BinaryOp.FloorDiv],
  ["\\=", BinaryOp.FloorDiv],
  ["%=", BinaryOp.Mod],
  ["^=", BinaryOp.Pow],
  ["..=", BinaryOp.Concat],
]);

export const CONFUSABLE_BINARY_OPS = new Map<string, [BinaryOp, string]>([
  ["&&", [BinaryOp.And, "and"]],
  ["||", [BinaryOp.Or, "or"]],
  ["!=", [BinaryOp.CompareNe, "~="]],
]);

export const ERROR_NAME = "%error-id%";
export const RECURSION_LIMIT = 1000;
export const TYPE_LENGTH_LIMIT = 1000;
export const ERROR_LIMIT = 100;
export const AT_NAME_RULE = "a name may hold an '@' only between two letters, digits or '_'";
export const NAME_RUN_KINDS = new Set<TokenKind>(["attribute", "name", "keyword", "number"]);

export const ATTRIBUTES = new Map<string, AstAttrType>([
  ["checked", AstAttrType.Checked],
  ["native", AstAttrType.Native],
  ["deprecated", AstAttrType.Deprecated],
]);

export const RAW_STRING = "LuauMultilineString";
export const INTERPOLATED_STRING = "LuauInterpolatedString";
export const DOUBLE_QUOTED_INTERPOLATION = "LuauDoubleQuotedStringInterpolation";
export const STORY_TEXT_LITERAL = "LuauStoryTextLiteral";
export const STORY_TEXT_INTERPOLATION = "LuauStoryTextInterpolation";
export const MISWRITTEN_STORY_TEXT = /^[ \t]*[`"']/;
export const BACKTICK_INTERPOLATION = "LuauBacktickStringInterpolation";
export const CALL_SHORTHANDS = new Set(["LuauDoubleQuotedFunctionCallShorthand", "LuauBacktickFunctionCallShorthand"]);
export const LINE_COMMENT = /^Luau(Doc)?LineComment$/;
