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
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { defineHeader, defineKindNode, defineMemberContent, propertyAssignment } from "../../syntax/defineSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./configUiScaling.diagnostics.ts";

const VALID_SCREEN_MATCH_MODES = new Set(["match", "expand", "shrink"]);

const REMOVED_ROOT_TEXT_SIZE = "root_text_size";

export const isRemovedUiSetting = (type: string, name: string, path: readonly string[], key: string): boolean =>
  type === "config" && name === "ui" && path.length === 0 && key === REMOVED_ROOT_TEXT_SIZE;

const invalidSide = (side: "width" | "height"): Reported => report(diagnostics["invalid-reference-resolution-side"], { side });

function exprRange(expr: AstExpr, docText: string, cache: LuauDocumentCache): { from: number; to: number } {
  return {
    from: luauPositionOffset(expr.location.begin, docText, cache),
    to: luauPositionOffset(expr.location.end, docText, cache),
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
    outcomes.push(validationDiagnostic(invalidSide(axis), from, to));
    return;
  }
  const literal = scalarLiteralOf(expr);
  if (!literal) return;
  if (literal.kind !== "number" || !Number.isFinite(literal.value) || literal.value <= 0) {
    const { from, to } = exprRange(expr, docText, cache);
    outcomes.push(validationDiagnostic(invalidSide(axis), from, to));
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
    outcomes.push(validationDiagnostic(report(diagnostics["removed-root-text-size"]), keySpan.from, keySpan.to));
    return;
  }
  const unwrapped = unwrapGroup(expr);
  if (key === "screen_match_mode") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match-mode"]), from, to));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "string" || !VALID_SCREEN_MATCH_MODES.has(literal.value)) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match-mode"]), from, to));
    }
    return;
  }
  if (key === "match") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match"]), from, to));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "number" || !Number.isFinite(literal.value) || literal.value < 0 || literal.value > 1) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match"]), from, to));
    }
    return;
  }
  if (key === "scale_with_screen_size") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-scale-with-screen-size"]), from, to));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "boolean") {
      const { from, to } = exprRange(expr, docText, cache);
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-scale-with-screen-size"]), from, to));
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
      outcomes.push(validationDiagnostic(report(diagnostics["invalid-reference-resolution"]), from, to));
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
  const assignment = propertyAssignment(property);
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
  for (let child = blockContent.firstChild; child; child = child.nextSibling) {
    if (child.name !== "LuauPropertyDefinition") continue;
    const nestedBlock = blockAssignmentParts(child);
    if (nestedBlock) {
      const nestedKey = read(nestedBlock.keyNode.from, nestedBlock.keyNode.to).trim();
      if (nestedKey === "width" || nestedKey === "height") {
        outcomes.push(
          validationDiagnostic(invalidSide(nestedKey), nestedBlock.block.from, nestedBlock.block.to),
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
  for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const blockParts = blockAssignmentParts(property);
    if (blockParts) {
      const key = read(blockParts.keyNode.from, blockParts.keyNode.to).trim();
      if (key === "reference_resolution") {
        validateReferenceResolutionBlock(blockParts.blockContent, read, docText, cache, outcomes);
      } else if (key === REMOVED_ROOT_TEXT_SIZE) {
        outcomes.push(
          validationDiagnostic(report(diagnostics["removed-root-text-size"]), blockParts.keyNode.from, blockParts.keyNode.to),
        );
      } else if (key === "screen_match_mode") {
        outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match-mode"]), blockParts.block.from, blockParts.block.to));
      } else if (key === "match") {
        outcomes.push(validationDiagnostic(report(diagnostics["invalid-screen-match"]), blockParts.block.from, blockParts.block.to));
      } else if (key === "scale_with_screen_size") {
        outcomes.push(
          validationDiagnostic(report(diagnostics["invalid-scale-with-screen-size"]), blockParts.block.from, blockParts.block.to),
        );
      }
      continue;
    }
    const assigned = assignmentParts(property);
    if (!assigned) continue;
    const key = read(assigned.keyNode.from, assigned.keyNode.to).trim();
    if (key === REMOVED_ROOT_TEXT_SIZE) {
      outcomes.push(
        validationDiagnostic(report(diagnostics["removed-root-text-size"]), assigned.keyNode.from, assigned.keyNode.to),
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
