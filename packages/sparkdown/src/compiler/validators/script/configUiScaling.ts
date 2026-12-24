import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  type AstExpr,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGroup,
  AstExprTable,
  AstExprUnary,
  TableItemKind,
  UnaryOp,
} from "../../typecheck/luau/Ast";
import { LuauDocumentCache, luauPositionOffset, readLuauExpressionAfter } from "../../typecheck/bridge/readLuauAst";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { defineHeader, defineKindNode, defineMemberContent, nextBlockItem } from "../../syntax/defineSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import type { NodeView, Outcome, ScriptRule } from "../contracts";

export const INVALID_UI_SCALE_CONFIG_CODE = "InvalidUIScaleConfig";

const VALID_SCREEN_MATCH_MODES = new Set(["match", "expand", "shrink"]);

const REMOVED_ROOT_TEXT_SIZE = "root_text_size";

export const isRemovedUiSetting = (type: string, name: string, path: readonly string[], key: string): boolean =>
  type === "config" && name === "ui" && path.length === 0 && key === REMOVED_ROOT_TEXT_SIZE;

const REMOVED_ROOT_TEXT_SIZE_MESSAGE =
  "config.ui.root_text_size was removed; use reference_resolution, scale_with_screen_size, screen_match_mode, and match instead";

const SCREEN_MATCH_MODE_MESSAGE =
  'config.ui.screen_match_mode must be "match", "expand", or "shrink"';

const MATCH_RANGE_MESSAGE = "config.ui.match must be a number between 0 and 1";

const SCALE_WITH_SCREEN_SIZE_MESSAGE = "config.ui.scale_with_screen_size must be a boolean";

const REFERENCE_RESOLUTION_MESSAGE =
  "config.ui.reference_resolution must be a table with positive width and height";

const dimensionMessage = (axis: "width" | "height") =>
  `config.ui.reference_resolution.${axis} must be a positive number`;

function exprRange(expr: AstExpr, docText: string, cache: LuauDocumentCache): { from: number; to: number } {
  return {
    from: luauPositionOffset(expr.location.begin, docText, cache),
    to: luauPositionOffset(expr.location.end, docText, cache),
  };
}

function warning(from: number, to: number, message: string): Outcome {
  return {
    kind: "diagnostic",
    from,
    to,
    code: INVALID_UI_SCALE_CONFIG_CODE,
    severity: DiagnosticSeverity.Warning,
    message,
  };
}

function unwrapGroup(expr: AstExpr): AstExpr {
  let current = expr;
  while (current instanceof AstExprGroup) {
    current = current.expr;
  }
  return current;
}

type ScalarLiteral =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "nil" };

function scalarLiteralOf(expr: AstExpr): ScalarLiteral | undefined {
  const unwrapped = unwrapGroup(expr);
  if (unwrapped instanceof AstExprConstantString) {
    return { kind: "string", value: unwrapped.value };
  }
  if (unwrapped instanceof AstExprConstantNumber) {
    return { kind: "number", value: unwrapped.value };
  }
  if (unwrapped instanceof AstExprConstantBool) {
    return { kind: "boolean", value: unwrapped.value };
  }
  if (unwrapped instanceof AstExprConstantNil) {
    return { kind: "nil" };
  }
  if (unwrapped instanceof AstExprUnary && unwrapped.op === UnaryOp.Minus) {
    const inner = scalarLiteralOf(unwrapped.expr);
    if (inner?.kind === "number") {
      return { kind: "number", value: -inner.value };
    }
  }
  return undefined;
}

function validateDimensionExpr(
  axis: "width" | "height",
  expr: AstExpr,
  docText: string,
  cache: LuauDocumentCache,
  outcomes: Outcome[],
): void {
  const unwrapped = unwrapGroup(expr);
  if (unwrapped instanceof AstExprTable) {
    const { from, to } = exprRange(expr, docText, cache);
    outcomes.push(warning(from, to, dimensionMessage(axis)));
    return;
  }
  const literal = scalarLiteralOf(expr);
  if (!literal) return;
  if (literal.kind !== "number" || !Number.isFinite(literal.value) || literal.value <= 0) {
    const { from, to } = exprRange(expr, docText, cache);
    outcomes.push(warning(from, to, dimensionMessage(axis)));
  }
}

function tableItemKey(
  item: AstExprTable["items"][number],
): AstExprConstantString | undefined {
  if (
    (item.kind === TableItemKind.Record || item.kind === TableItemKind.General) &&
    item.key instanceof AstExprConstantString
  ) {
    return item.key;
  }
  return undefined;
}

function validatePropertyExpr(
  key: string,
  keySpan: { from: number; to: number },
  expr: AstExpr,
  docText: string,
  cache: LuauDocumentCache,
  outcomes: Outcome[],
): void {
  if (key === REMOVED_ROOT_TEXT_SIZE) {
    outcomes.push(warning(keySpan.from, keySpan.to, REMOVED_ROOT_TEXT_SIZE_MESSAGE));
    return;
  }
  const unwrapped = unwrapGroup(expr);
  if (key === "screen_match_mode") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, SCREEN_MATCH_MODE_MESSAGE));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "string" || !VALID_SCREEN_MATCH_MODES.has(literal.value)) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, SCREEN_MATCH_MODE_MESSAGE));
    }
    return;
  }
  if (key === "match") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, MATCH_RANGE_MESSAGE));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "number" || !Number.isFinite(literal.value) || literal.value < 0 || literal.value > 1) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, MATCH_RANGE_MESSAGE));
    }
    return;
  }
  if (key === "scale_with_screen_size") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, SCALE_WITH_SCREEN_SIZE_MESSAGE));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "boolean") {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, SCALE_WITH_SCREEN_SIZE_MESSAGE));
    }
    return;
  }
  if (key === "reference_resolution") {
    if (unwrapped instanceof AstExprTable) {
      for (const item of unwrapped.items) {
        const keyExpr = tableItemKey(item);
        if (!keyExpr) continue;
        const axis = keyExpr.value;
        if (axis === "width" || axis === "height") {
          validateDimensionExpr(axis, item.value, docText, cache, outcomes);
        }
      }
      return;
    }
    if (scalarLiteralOf(expr)) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(warning(from, to, REFERENCE_RESOLUTION_MESSAGE));
    }
  }
}

function validateUiTable(
  table: AstExprTable,
  docText: string,
  cache: LuauDocumentCache,
  outcomes: Outcome[],
): void {
  for (const item of table.items) {
    const keyExpr = tableItemKey(item);
    if (!keyExpr) continue;
    const keySpan = exprRange(keyExpr, docText, cache);
    validatePropertyExpr(keyExpr.value, keySpan, item.value, docText, cache, outcomes);
  }
}

function blockAssignmentParts(property: SyntaxNodeLike): {
  keyNode: SyntaxNodeLike;
  block: SyntaxNodeLike;
  blockContent: SyntaxNodeLike;
} | null {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  const blockAssignment = content ? findChildByName(content, "LuauDefineBlockAssignment") : null;
  if (!blockAssignment) return null;
  const begin = findChildByName(blockAssignment, "LuauDefineBlockAssignment_begin");
  const keyNode = begin ? getDescendent("LuauVariableName", begin) : null;
  const assigned = findChildByName(blockAssignment, "LuauDefineBlockAssignment_content");
  const block = assigned ? findChildByName(assigned, "LuauDefineBlock") : null;
  const blockContent = block ? findChildByName(block, "LuauDefineBlock_content") : null;
  if (!keyNode || !block || !blockContent) return null;
  return { keyNode, block, blockContent };
}

function assignmentParts(property: SyntaxNodeLike): {
  keyNode: SyntaxNodeLike;
  valueFrom: number;
  valueTo: number;
} | null {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (!content) return null;
  const variable = getDescendent("LuauVariableName", content);
  const assignment = getDescendent("LuauAssignmentOperation", content);
  if (!variable || !assignment) return null;
  const operator = getDescendent("LuauAssignmentOperator", assignment);
  return {
    keyNode: variable,
    valueFrom: operator ? operator.to : assignment.from,
    valueTo: assignment.to,
  };
}

function validateReferenceResolutionBlock(
  blockContent: SyntaxNodeLike,
  read: (from: number, to: number) => string,
  docText: string,
  cache: LuauDocumentCache,
  outcomes: Outcome[],
): void {
  for (let child = blockContent.firstChild; child; child = nextBlockItem(child)) {
    if (child.name !== "LuauPropertyDefinition") continue;
    const nestedBlock = blockAssignmentParts(child);
    if (nestedBlock) {
      const nestedKey = read(nestedBlock.keyNode.from, nestedBlock.keyNode.to).trim();
      if (nestedKey === "width" || nestedKey === "height") {
        outcomes.push(
          warning(nestedBlock.block.from, nestedBlock.block.to, dimensionMessage(nestedKey)),
        );
      }
      continue;
    }
    const assigned = assignmentParts(child);
    if (!assigned) continue;
    const key = read(assigned.keyNode.from, assigned.keyNode.to).trim();
    if (key !== "width" && key !== "height") continue;
    const { expr, errors } = readLuauExpressionAfter(assigned.valueFrom, docText, assigned.valueTo, cache);
    if (errors.length === 0) {
      validateDimensionExpr(key, expr, docText, cache, outcomes);
    }
  }
}

function validateUiMembers(
  members: SyntaxNodeLike | null | undefined,
  read: (from: number, to: number) => string,
  docText: string,
  cache: LuauDocumentCache,
  outcomes: Outcome[],
): void {
  for (let property = members?.firstChild ?? null; property; property = nextBlockItem(property)) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const blockParts = blockAssignmentParts(property);
    if (blockParts) {
      const key = read(blockParts.keyNode.from, blockParts.keyNode.to).trim();
      if (key === "reference_resolution") {
        validateReferenceResolutionBlock(blockParts.blockContent, read, docText, cache, outcomes);
      } else if (key === REMOVED_ROOT_TEXT_SIZE) {
        outcomes.push(
          warning(blockParts.keyNode.from, blockParts.keyNode.to, REMOVED_ROOT_TEXT_SIZE_MESSAGE),
        );
      } else if (key === "screen_match_mode") {
        outcomes.push(warning(blockParts.block.from, blockParts.block.to, SCREEN_MATCH_MODE_MESSAGE));
      } else if (key === "match") {
        outcomes.push(warning(blockParts.block.from, blockParts.block.to, MATCH_RANGE_MESSAGE));
      } else if (key === "scale_with_screen_size") {
        outcomes.push(
          warning(blockParts.block.from, blockParts.block.to, SCALE_WITH_SCREEN_SIZE_MESSAGE),
        );
      }
      continue;
    }
    const assigned = assignmentParts(property);
    if (!assigned) continue;
    const key = read(assigned.keyNode.from, assigned.keyNode.to).trim();
    if (key === REMOVED_ROOT_TEXT_SIZE) {
      outcomes.push(
        warning(assigned.keyNode.from, assigned.keyNode.to, REMOVED_ROOT_TEXT_SIZE_MESSAGE),
      );
      continue;
    }
    if (
      key !== "screen_match_mode" &&
      key !== "match" &&
      key !== "scale_with_screen_size" &&
      key !== "reference_resolution"
    ) {
      continue;
    }
    const { expr, errors } = readLuauExpressionAfter(assigned.valueFrom, docText, assigned.valueTo, cache);
    if (errors.length === 0) {
      validatePropertyExpr(
        key,
        { from: assigned.keyNode.from, to: assigned.keyNode.to },
        expr,
        docText,
        cache,
        outcomes,
      );
    }
  }
}

function checkConfigDefine(
  node: NodeView,
  read: (from: number, to: number) => string,
  documentText: () => string,
  cache: LuauDocumentCache,
): Outcome[] {
  const header = defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  if (!nameNode) return [];
  const kindNode = defineKindNode(node);
  const name = read(nameNode.from, nameNode.to).trim();
  const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : "";
  const outcomes: Outcome[] = [];
  if (kind === "config" && name === "ui") {
    validateUiMembers(defineMemberContent(node), read, documentText(), cache, outcomes);
    return outcomes;
  }
  if (!kindNode && name === "config") {
    const members = defineMemberContent(node);
    for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
      if (property.name !== "LuauPropertyDefinition") continue;
      const blockParts = blockAssignmentParts(property);
      if (blockParts) {
        if (read(blockParts.keyNode.from, blockParts.keyNode.to).trim() === "ui") {
          validateUiMembers(blockParts.blockContent, read, documentText(), cache, outcomes);
        }
        continue;
      }
      const assigned = assignmentParts(property);
      if (!assigned || read(assigned.keyNode.from, assigned.keyNode.to).trim() !== "ui") continue;
      const docText = documentText();
      const { expr, errors } = readLuauExpressionAfter(
        assigned.valueFrom,
        docText,
        assigned.valueTo,
        cache,
      );
      if (errors.length === 0) {
        const unwrapped = unwrapGroup(expr);
        if (unwrapped instanceof AstExprTable) {
          validateUiTable(unwrapped, docText, cache, outcomes);
        }
      }
    }
  }
  return outcomes;
}

export const CONFIG_UI_SCALING: ScriptRule = {
  name: "configUiScaling",
  check(statements, script, { read }) {
    let cachedDocText: string | undefined;
    const documentText = () => {
      if (cachedDocText === undefined) {
        cachedDocText = read(0, Number.MAX_SAFE_INTEGER);
      }
      return cachedDocText;
    };
    const cache = script.luauCache ?? new LuauDocumentCache();
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name !== "LuauDefine") continue;
      outcomes.push(...checkConfigDefine(node, read, documentText, cache));
    }
    return outcomes;
  },
};
