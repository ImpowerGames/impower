import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import {
  AstExprCall,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownSequentialAlternator,
  AstStatBlock,
  AstStatExpr,
  type AstExpr,
  type AstStat,
} from "../luau/Ast";
import { alwaysRunsArm } from "../../syntax/alternators";
import { armParts, armsOf, conditionNodesOf, type ArmNodes, type ArmPartNodes } from "./alternatorParts";
import type { LuauParserState } from "./LuauParserState";
import type { LuauTokenizer } from "./LuauTokenizer";
import { sparkdownExpression } from "./luauLexUtils";
import { ArmBlock, type AlternatorArm, type AlternatorPart, type AlternatorValue, type AstExprAlternator, type Token } from "./luauReadTypes";
import { parseLoneExpressionOrError } from "./readLuauExpressions";
import { parseOpenChunk } from "./readLuauStatements";
import { readSparkdownStatements } from "./SparkdownReading";

export function isAlternatorExpr(node: unknown): node is AstExprAlternator {
  return node instanceof AstExprSparkdownConditionalAlternator || node instanceof AstExprSparkdownSequentialAlternator;
}

interface AlternatorParts {
  condition: AlternatorValue | undefined;
  arms: readonly AlternatorArm[];
}

const beside = new WeakMap<AstExprAlternator, AlternatorParts>();

export function armsBeside(expr: AstExprAlternator): AlternatorParts | undefined {
  return beside.get(expr);
}

export function readSparkdownExpression(p: LuauParserState, token: Token): AstExpr {
  const expr = sparkdownExpression(token);
  if (!p.armTokenizer || !p.readsArms() || !isAlternatorExpr(expr)) return expr;
  const candidate = token.node as SyntaxNode;
  const head = expr instanceof AstExprSparkdownConditionalAlternator ? conditionNodesOf(candidate) : [];
  const condition = head.length > 0 ? readValue(p, p.armTokenizer(), head) : undefined;
  const arms = armsOf(candidate, p.ctx.text).map((arm) => readArm(p, p.armTokenizer!, arm));
  if (p.armReading === "children") Object.assign(expr, { condition, arms });
  else {
    const blocks = arms.map(({ block }) => block);
    blocks.forEach(readSparkdownStatements);
    expr.armFlow = { blocks, alwaysRunsOne: blocks.length > 0 && alwaysRunsArm(candidate, p.ctx.text) };
    beside.set(expr, { condition, arms });
  }
  return expr;
}

function readArm(p: LuauParserState, tokenizer: () => LuauTokenizer, { bar, from, to, nodes }: ArmNodes): AlternatorArm {
  const localsBegin = p.saveLocals();
  const parts = armParts(nodes, true)
    .filter((part) => part.nodes.length > 0)
    .map((part) => (part.statement ? readStatements(p, tokenizer(), part) : readValue(p, tokenizer(), part.nodes, !!part.semicolon)));
  p.restoreLocals(localsBegin, to);
  const body: AstStat[] = [];
  let value: AstExpr | undefined;
  parts.forEach((part, i) => {
    if (part.kind === "statements") body.push(...part.statements.map(({ statement }) => statement));
    else if (i === parts.length - 1) value = part.expr;
    else if (part.expr instanceof AstExprCall) body.push(valueStatement(part));
  });
  const location = p.locationOf(from, to);
  const written = parts.flatMap((part): AstStat[] =>
    part.kind === "value" ? [valueStatement(part)] : part.statements.map(({ statement }) => statement),
  );
  const block = new ArmBlock(location, written, p.locationOf(bar, bar).begin);
  return { nodes, body: new AstStatBlock(location, body), value, parts, block };
}

function valueStatement({ expr, hasSemicolon }: AlternatorValue): AstStat {
  const statement = new AstStatExpr(expr.location, expr);
  statement.hasSemicolon = hasSemicolon;
  return statement;
}

function readValue(p: LuauParserState, tokenizer: LuauTokenizer, nodes: readonly SyntaxNodeLike[], hasSemicolon = false): AlternatorValue {
  for (const node of nodes) tokenizer.read(node);
  if (tokenizer.tokens.length === 0) tokenizer.synthetic("eof", "", nodes[nodes.length - 1]!.to);
  const inner = p.within(tokenizer.tokens);
  return { kind: "value", nodes, expr: parseLoneExpressionOrError(inner), hasSemicolon, errors: inner.errors };
}

function readStatements(p: LuauParserState, tokenizer: LuauTokenizer, { nodes, ownOfLast, semicolon }: ArmPartNodes): AlternatorPart {
  nodes.forEach((node, i) => {
    tokenizer.source = i;
    if (ownOfLast && i === nodes.length - 1) tokenizer.readOwn(node, ownOfLast);
    else tokenizer.read(node);
  });
  if (semicolon) tokenizer.read(semicolon);
  tokenizer.source = -1;
  const inner = p.within(tokenizer.tokens, tokenizer.inputEnd(p.ctx.index));
  inner.recordDepth = 1;
  try {
    parseOpenChunk(inner);
  } catch (caught) {
    inner.errors.push(inner.fatalError(caught));
    inner.statements.length = 0;
  }
  return { kind: "statements", nodes, statements: inner.statementSources(nodes), errors: inner.errors };
}
