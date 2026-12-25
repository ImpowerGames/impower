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
import { armParts, armsOf, conditionNodesOf, type ArmNodes, type ArmPartNodes } from "./alternatorParts";
import type { LuauParserState } from "./LuauParserState";
import type { LuauTokenizer } from "./LuauTokenizer";
import { sparkdownExpression } from "./luauLexUtils";
import type { AlternatorArm, AlternatorPart, AlternatorValue, AstExprAlternator, Token } from "./luauReadTypes";
import { parseLoneExpressionOrError } from "./readLuauExpressions";
import { parseOpenChunk } from "./readLuauStatements";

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
  else beside.set(expr, { condition, arms });
  return expr;
}

function readArm(p: LuauParserState, tokenizer: () => LuauTokenizer, { from, to, nodes }: ArmNodes): AlternatorArm {
  const localsBegin = p.saveLocals();
  const parts = armParts(nodes, true)
    .filter((part) => part.nodes.length > 0)
    .map((part) => (part.statement ? readStatements(p, tokenizer(), part) : readValue(p, tokenizer(), part.nodes)));
  p.restoreLocals(localsBegin, to);
  const body: AstStat[] = [];
  let value: AstExpr | undefined;
  parts.forEach((part, i) => {
    if (part.kind === "statements") body.push(...part.statements.map(({ statement }) => statement));
    else if (i === parts.length - 1) value = part.expr;
    else if (part.expr instanceof AstExprCall) body.push(new AstStatExpr(part.expr.location, part.expr));
  });
  return { nodes, body: new AstStatBlock(p.locationOf(from, to), body), value, parts };
}

function readValue(p: LuauParserState, tokenizer: LuauTokenizer, nodes: readonly SyntaxNodeLike[]): AlternatorValue {
  for (const node of nodes) tokenizer.read(node);
  if (tokenizer.tokens.length === 0) tokenizer.synthetic("eof", "", nodes[nodes.length - 1]!.to);
  const inner = p.within(tokenizer.tokens);
  return { kind: "value", nodes, expr: parseLoneExpressionOrError(inner), errors: inner.errors };
}

function readStatements(p: LuauParserState, tokenizer: LuauTokenizer, { nodes, ownOfLast }: ArmPartNodes): AlternatorPart {
  nodes.forEach((node, i) => {
    tokenizer.source = i;
    if (ownOfLast && i === nodes.length - 1) tokenizer.readOwn(node, ownOfLast);
    else tokenizer.read(node);
  });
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
