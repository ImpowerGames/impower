import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { defineHeader, defineKindNode, defineMemberContent } from "../../utils/defineParts";
import type { NodeView, Outcome, ScriptRule } from "../contracts";

export const INVALID_UI_SCALE_CONFIG_CODE = "InvalidUIScaleConfig";

const VALID_SCREEN_MATCH_MODES = new Set(["match", "expand", "shrink"]);

interface TextSpan {
  text: string;
  from: number;
  to: number;
}

type ParsedLiteral =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean };

function descendant<N extends SyntaxNodeLike>(node: N, name: string): N | undefined {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) return child as N;
    const found = descendant(child as N, name);
    if (found) return found;
  }
  return undefined;
}

function trimmedSpan(read: (from: number, to: number) => string, from: number, to: number): TextSpan {
  const raw = read(from, to);
  const lead = raw.length - raw.trimStart().length;
  const text = raw.trim();
  return { text, from: from + lead, to: from + lead + text.length };
}

function parseScalarLiteral(text: string): ParsedLiteral | undefined {
  if (text === "true") return { kind: "boolean", value: true };
  if (text === "false") return { kind: "boolean", value: false };
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    const quote = text[0]!;
    const inner = text.slice(1, -1);
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === "\\") {
        i += 1;
        continue;
      }
      if (inner[i] === quote) return undefined;
    }
    return { kind: "string", value: inner };
  }
  const numMatch = /^([+-]?)\s*(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.exec(text);
  if (numMatch) {
    const value = Number(text.replace(/\s+/g, ""));
    if (Number.isFinite(value)) return { kind: "number", value };
  }
  return undefined;
}

function warning(span: TextSpan, message: string): Outcome {
  return {
    kind: "diagnostic",
    from: span.from,
    to: span.to,
    code: INVALID_UI_SCALE_CONFIG_CODE,
    severity: DiagnosticSeverity.Warning,
    message,
  };
}

function parseTableLiteralEntries(span: TextSpan): Map<string, TextSpan> | undefined {
  if (!span.text.startsWith("{") || !span.text.endsWith("}")) return undefined;
  const inner = span.text.slice(1, -1);
  const base = span.from + 1;
  const entries = new Map<string, TextSpan>();
  let index = 0;
  const len = inner.length;
  const skipSpacesAndSeparators = () => {
    while (index < len && /[\s,;]/.test(inner[index]!)) index += 1;
  };
  while (index < len) {
    skipSpacesAndSeparators();
    if (index >= len) break;
    if (inner.startsWith("--", index)) {
      const nl = inner.indexOf("\n", index);
      index = nl < 0 ? len : nl + 1;
      continue;
    }
    const keyMatch = /^([A-Za-z_]\w*)\s*=/.exec(inner.slice(index));
    if (!keyMatch) {
      let depth = 0;
      let quote = "";
      while (index < len) {
        const ch = inner[index]!;
        if (quote) {
          if (ch === "\\") index += 2;
          else {
            if (ch === quote) quote = "";
            index += 1;
          }
        } else if (ch === '"' || ch === "'") {
          quote = ch;
          index += 1;
        } else if (ch === "{" || ch === "(" || ch === "[") {
          depth += 1;
          index += 1;
        } else if (ch === "}" || ch === ")" || ch === "]") {
          depth = Math.max(0, depth - 1);
          index += 1;
        } else if (depth === 0 && (ch === "," || ch === ";" || ch === "\n")) {
          index += 1;
          break;
        } else {
          index += 1;
        }
      }
      continue;
    }
    const key = keyMatch[1]!;
    index += keyMatch[0].length;
    while (index < len && /[ \t]/.test(inner[index]!)) index += 1;
    const valStart = index;
    let depth = 0;
    let quote = "";
    while (index < len) {
      const ch = inner[index]!;
      if (quote) {
        if (ch === "\\") index += 2;
        else {
          if (ch === quote) quote = "";
          index += 1;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        index += 1;
      } else if (ch === "{" || ch === "(" || ch === "[") {
        depth += 1;
        index += 1;
      } else if (ch === "}" || ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
        index += 1;
      } else if (depth === 0 && (ch === "," || ch === ";" || ch === "\n" || inner.startsWith("--", index))) {
        break;
      } else {
        index += 1;
      }
    }
    const rawVal = inner.slice(valStart, index);
    const trimmed = rawVal.trim();
    const lead = rawVal.length - rawVal.trimStart().length;
    if (trimmed.length > 0) {
      entries.set(key, {
        text: trimmed,
        from: base + valStart + lead,
        to: base + valStart + lead + trimmed.length,
      });
    }
  }
  return entries;
}

function validateDimension(axis: "width" | "height", span: TextSpan, outcomes: Outcome[]): void {
  const literal = parseScalarLiteral(span.text);
  if (!literal) return;
  if (literal.kind !== "number" || literal.value <= 0) {
    outcomes.push(
      warning(span, `config.ui.reference_resolution.${axis} must be a positive number`),
    );
  }
}

function validateProperty(key: string, span: TextSpan, outcomes: Outcome[]): void {
  if (key === "screen_match_mode") {
    const literal = parseScalarLiteral(span.text);
    if (!literal) return;
    if (literal.kind !== "string" || !VALID_SCREEN_MATCH_MODES.has(literal.value)) {
      outcomes.push(
        warning(span, 'config.ui.screen_match_mode must be "match", "expand", or "shrink"'),
      );
    }
    return;
  }
  if (key === "match") {
    const literal = parseScalarLiteral(span.text);
    if (!literal) return;
    if (literal.kind !== "number" || literal.value < 0 || literal.value > 1) {
      outcomes.push(
        warning(span, "config.ui.match must be a number between 0 and 1"),
      );
    }
    return;
  }
  if (key === "scale_with_screen_size") {
    const literal = parseScalarLiteral(span.text);
    if (!literal) return;
    if (literal.kind !== "boolean") {
      outcomes.push(
        warning(span, "config.ui.scale_with_screen_size must be a boolean"),
      );
    }
    return;
  }
  if (key === "reference_resolution") {
    const entries = parseTableLiteralEntries(span);
    if (entries) {
      const width = entries.get("width");
      if (width) validateDimension("width", width, outcomes);
      const height = entries.get("height");
      if (height) validateDimension("height", height, outcomes);
      return;
    }
    const literal = parseScalarLiteral(span.text);
    if (literal) {
      outcomes.push(
        warning(span, "config.ui.reference_resolution must be a table with positive width and height"),
      );
    }
  }
}

function checkBlockProperties(block: SyntaxNodeLike, read: (from: number, to: number) => string, outcomes: Outcome[]): void {
  for (let child = block.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauPropertyDefinition") {
      const variable = descendant(child, "LuauVariableName");
      const assignment = descendant(child, "LuauAssignmentOperation");
      if (!variable || !assignment) continue;
      const key = read(variable.from, variable.to).trim();
      if (key !== "width" && key !== "height") continue;
      const operator = descendant(assignment, "LuauAssignmentOperator");
      const span = trimmedSpan(read, operator ? operator.to : assignment.from, assignment.to);
      validateDimension(key, span, outcomes);
      continue;
    }
    checkBlockProperties(child, read, outcomes);
  }
}

function checkConfigUi(node: NodeView, read: (from: number, to: number) => string): Outcome[] {
  const header = defineHeader(node);
  const name = header ? descendant(header, "LuauDefineName") : undefined;
  const kind = defineKindNode(node);
  if (!name || !kind || read(kind.from, kind.to).trim() !== "config" || read(name.from, name.to).trim() !== "ui") {
    return [];
  }
  const outcomes: Outcome[] = [];
  const members = defineMemberContent(node);
  for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const blockAssignment = descendant(property, "LuauDefineBlockAssignment");
    if (blockAssignment) {
      const keyNode = descendant(blockAssignment, "LuauVariableName");
      if (keyNode && read(keyNode.from, keyNode.to).trim() === "reference_resolution") {
        const block = descendant(blockAssignment, "LuauDefineBlock");
        if (block) checkBlockProperties(block, read, outcomes);
      }
      continue;
    }
    const variable = descendant(property, "LuauVariableName");
    const assignment = descendant(property, "LuauAssignmentOperation");
    if (!variable || !assignment) continue;
    const key = read(variable.from, variable.to).trim();
    const operator = descendant(assignment, "LuauAssignmentOperator");
    const span = trimmedSpan(read, operator ? operator.to : assignment.from, assignment.to);
    validateProperty(key, span, outcomes);
  }
  return outcomes;
}

export const CONFIG_UI_SCALING: ScriptRule = {
  name: "configUiScaling",
  check(statements, _script, { read }) {
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name !== "LuauDefine") continue;
      outcomes.push(...checkConfigUi(node, read));
    }
    return outcomes;
  },
};
