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
} from "../../typecheck/Ast";
import { luauPositionOffset, readLuauExpressionAfter } from "../../typecheck/readLuauAst";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { defineHeader, defineKindNode, defineMemberContent } from "../../utils/defineParts";
import { findChildByName } from "../../utils/findChildByName";
import type { NodeView, Outcome, ScriptRule } from "../contracts";

export const INVALID_UI_SCALE_CONFIG_CODE = "InvalidUIScaleConfig";

const VALID_SCREEN_MATCH_MODES = new Set(["match", "expand", "shrink"]);

const REMOVED_ROOT_TEXT_SIZE_MESSAGE =
  "config.ui.root_text_size was removed; use reference_resolution, scale_with_screen_size, screen_match_mode, and match instead";

function exprRange(expr: AstExpr, docText: string): { from: number; to: number } {
  return {
    from: luauPositionOffset(expr.location.begin, docText),
    to: luauPositionOffset(expr.location.end, docText),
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
    return Number.isFinite(unwrapped.value)
      ? { kind: "number", value: unwrapped.value }
      : undefined;
  }
  if (unwrapped instanceof AstExprConstantBool) {
    return { kind: "boolean", value: unwrapped.value };
  }
  if (unwrapped instanceof AstExprConstantNil) {
    return { kind: "nil" };
  }
  if (unwrapped instanceof AstExprUnary && unwrapped.op === UnaryOp.Minus) {
    const inner = scalarLiteralOf(unwrapped.expr);
    if (inner?.kind === "number" && Number.isFinite(-inner.value)) {
      return { kind: "number", value: -inner.value };
    }
  }
  return undefined;
}

function validateDimensionExpr(
  axis: "width" | "height",
  expr: AstExpr,
  docText: string,
  outcomes: Outcome[],
): void {
  const unwrapped = unwrapGroup(expr);
  if (unwrapped instanceof AstExprTable) {
    const { from, to } = exprRange(expr, docText);
    outcomes.push(
      warning(from, to, `config.ui.reference_resolution.${axis} must be a positive number`),
    );
    return;
  }
  const literal = scalarLiteralOf(expr);
  if (!literal) return;
  if (literal.kind !== "number" || literal.value <= 0) {
    const { from, to } = exprRange(expr, docText);
    outcomes.push(
      warning(from, to, `config.ui.reference_resolution.${axis} must be a positive number`),
    );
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
  outcomes: Outcome[],
): void {
  if (key === "root_text_size") {
    outcomes.push(warning(keySpan.from, keySpan.to, REMOVED_ROOT_TEXT_SIZE_MESSAGE));
    return;
  }
  const unwrapped = unwrapGroup(expr);
  if (key === "screen_match_mode") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(
        warning(from, to, 'config.ui.screen_match_mode must be "match", "expand", or "shrink"'),
      );
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "string" || !VALID_SCREEN_MATCH_MODES.has(literal.value)) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(
        warning(from, to, 'config.ui.screen_match_mode must be "match", "expand", or "shrink"'),
      );
    }
    return;
  }
  if (key === "match") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(warning(from, to, "config.ui.match must be a number between 0 and 1"));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "number" || literal.value < 0 || literal.value > 1) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(warning(from, to, "config.ui.match must be a number between 0 and 1"));
    }
    return;
  }
  if (key === "scale_with_screen_size") {
    if (unwrapped instanceof AstExprTable) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(warning(from, to, "config.ui.scale_with_screen_size must be a boolean"));
      return;
    }
    const literal = scalarLiteralOf(expr);
    if (!literal) return;
    if (literal.kind !== "boolean") {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(warning(from, to, "config.ui.scale_with_screen_size must be a boolean"));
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
          validateDimensionExpr(axis, item.value, docText, outcomes);
        }
      }
      return;
    }
    if (scalarLiteralOf(expr)) {
      const { from, to } = exprRange(expr, docText);
      outcomes.push(
        warning(
          from,
          to,
          "config.ui.reference_resolution must be a table with positive width and height",
        ),
      );
    }
  }
}

function validateUiTable(table: AstExprTable, docText: string, outcomes: Outcome[]): void {
  for (const item of table.items) {
    const keyExpr = tableItemKey(item);
    if (!keyExpr) continue;
    const keySpan = exprRange(keyExpr, docText);
    validatePropertyExpr(keyExpr.value, keySpan, item.value, docText, outcomes);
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
  outcomes: Outcome[],
): void {
  for (let child = blockContent.firstChild; child; child = child.nextSibling) {
    if (child.name !== "LuauPropertyDefinition") continue;
    const nestedBlock = blockAssignmentParts(child);
    if (nestedBlock) {
      const nestedKey = read(nestedBlock.keyNode.from, nestedBlock.keyNode.to).trim();
      if (nestedKey === "width" || nestedKey === "height") {
        outcomes.push(
          warning(
            nestedBlock.block.from,
            nestedBlock.block.to,
            `config.ui.reference_resolution.${nestedKey} must be a positive number`,
          ),
        );
      }
      continue;
    }
    const assigned = assignmentParts(child);
    if (!assigned) continue;
    const key = read(assigned.keyNode.from, assigned.keyNode.to).trim();
    if (key !== "width" && key !== "height") continue;
    const { expr, errors } = readLuauExpressionAfter(assigned.valueFrom, docText, assigned.valueTo);
    if (errors.length === 0) {
      validateDimensionExpr(key, expr, docText, outcomes);
    }
  }
}

function validateUiMembers(
  members: SyntaxNodeLike | null | undefined,
  read: (from: number, to: number) => string,
  docText: string,
  outcomes: Outcome[],
): void {
  for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const blockParts = blockAssignmentParts(property);
    if (blockParts) {
      const key = read(blockParts.keyNode.from, blockParts.keyNode.to).trim();
      if (key === "reference_resolution") {
        validateReferenceResolutionBlock(blockParts.blockContent, read, docText, outcomes);
      } else if (key === "root_text_size") {
        outcomes.push(
          warning(blockParts.keyNode.from, blockParts.keyNode.to, REMOVED_ROOT_TEXT_SIZE_MESSAGE),
        );
      } else if (key === "screen_match_mode") {
        outcomes.push(
          warning(
            blockParts.block.from,
            blockParts.block.to,
            'config.ui.screen_match_mode must be "match", "expand", or "shrink"',
          ),
        );
      } else if (key === "match") {
        outcomes.push(
          warning(
            blockParts.block.from,
            blockParts.block.to,
            "config.ui.match must be a number between 0 and 1",
          ),
        );
      } else if (key === "scale_with_screen_size") {
        outcomes.push(
          warning(
            blockParts.block.from,
            blockParts.block.to,
            "config.ui.scale_with_screen_size must be a boolean",
          ),
        );
      }
      continue;
    }
    const assigned = assignmentParts(property);
    if (!assigned) continue;
    const key = read(assigned.keyNode.from, assigned.keyNode.to).trim();
    if (key === "root_text_size") {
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
    const { expr, errors } = readLuauExpressionAfter(assigned.valueFrom, docText, assigned.valueTo);
    if (errors.length === 0) {
      validatePropertyExpr(
        key,
        { from: assigned.keyNode.from, to: assigned.keyNode.to },
        expr,
        docText,
        outcomes,
      );
    }
  }
}

function checkConfigDefine(
  node: NodeView,
  read: (from: number, to: number) => string,
  documentText: () => string,
): Outcome[] {
  const header = defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  if (!nameNode) return [];
  const kindNode = defineKindNode(node);
  const name = read(nameNode.from, nameNode.to).trim();
  const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : "";
  const outcomes: Outcome[] = [];
  if (kind === "config" && name === "ui") {
    validateUiMembers(defineMemberContent(node), read, documentText(), outcomes);
    return outcomes;
  }
  if (!kindNode && name === "config") {
    const members = defineMemberContent(node);
    for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
      if (property.name !== "LuauPropertyDefinition") continue;
      const blockParts = blockAssignmentParts(property);
      if (blockParts) {
        if (read(blockParts.keyNode.from, blockParts.keyNode.to).trim() === "ui") {
          validateUiMembers(blockParts.blockContent, read, documentText(), outcomes);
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
      );
      if (errors.length === 0) {
        const unwrapped = unwrapGroup(expr);
        if (unwrapped instanceof AstExprTable) {
          validateUiTable(unwrapped, docText, outcomes);
        }
      }
    }
  }
  return outcomes;
}

export const CONFIG_UI_SCALING: ScriptRule = {
  name: "configUiScaling",
  check(statements, _script, { read }) {
    let cachedDocText: string | undefined;
    const documentText = () => {
      if (cachedDocText === undefined) {
        let top: SyntaxNodeLike = statements[0]!;
        while (top.parent) top = top.parent;
        cachedDocText = read(0, top.to);
      }
      return cachedDocText;
    };
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name !== "LuauDefine") continue;
      outcomes.push(...checkConfigDefine(node, read, documentText));
    }
    return outcomes;
  },
};
