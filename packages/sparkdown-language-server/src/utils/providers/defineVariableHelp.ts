import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { type ConfigDefineValueAt, readConfigDefine } from "@impower/sparkdown/src/compiler/lower/lowerers/configDefineReading";
import { type ConfigField } from "@impower/sparkdown/src/compiler/lower/lowerers/lowerConfigDefine";
import { MORPH_LITERAL_KEYS, MORPH_LITERAL_LIST_KEYS } from "@impower/sparkdown/src/compiler/morph/morphSchema";
import { ancestorMatching } from "@impower/sparkdown/src/compiler/utils/ancestorMatching";
import { getLocalScope, insideConstScope } from "@impower/sparkdown/src/compiler/utils/localScopes";
import { VARIABLE_DEFINITION_NAMES } from "@impower/sparkdown/src/compiler/utils/variableDefinitionNames";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";
import { type AnnotatedScript } from "../annotations/getDeclarationScopes";
import { valueSpacing } from "./configCursor";

interface DefineVariable {
  name: string;
  keyword: string;
  declaration: string;
}

const defineVariables = (scripts: Map<string, AnnotatedScript>): Map<string, DefineVariable> => {
  const variables = new Map<string, DefineVariable>();
  for (const { annotations, tree, read } of scripts.values()) {
    if (!tree) continue;
    const cur = annotations.declarations?.iter();
    while (cur?.value) {
      const type = cur.value.type;
      if (type === "const" || type === "var") {
        const name = read(cur.from, cur.to);
        if (!variables.has(name) && getLocalScope(tree, cur.from, read, false, "var") === undefined) {
          const definition: SyntaxNode | null = ancestorMatching(tree.resolveInner(cur.from, 1), VARIABLE_DEFINITION_NAMES);
          const modifier = definition ? getDescendent("LuauScopeModifier", definition) : null;
          if (definition && modifier && !insideConstScope(definition)) {
            variables.set(name, {
              name,
              keyword: read(modifier.from, modifier.to).trim(),
              declaration: read(definition.from, definition.to).trim(),
            });
          }
        }
      }
      cur.next();
    }
  }
  return variables;
};

const STRING_NODES = new Set([
  "LuauString",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
]);

const NAME_BEFORE = /[\p{L}\p{N}_]*$/u;

const NAME_AFTER = /^[\p{L}\p{N}_]*/u;

const readsLiteral = (kind: string, field: ConfigField, containerKey: string) =>
  kind === "morph" && (field.kind === "item" ? MORPH_LITERAL_LIST_KEYS.has(containerKey) : field.kind === "field" && MORPH_LITERAL_KEYS.has(field.key));

const scalarAt = (
  kind: string,
  fields: ConfigField[],
  offset: number,
  containerKey: string,
): { from: number; to: number; literal: boolean } | null => {
  for (const field of fields) {
    if (field.kind === "pending") continue;
    const value = field.value;
    if (value.kind === "table") {
      const inner = scalarAt(kind, value.fields, offset, field.kind === "field" ? field.key : "");
      if (inner) return inner;
    } else if (value.span.from <= offset && offset <= value.span.to) {
      return { from: value.span.from, to: value.span.to, literal: readsLiteral(kind, field, containerKey) };
    }
  }
  return null;
};

export const addDefineVariableCompletions = (
  completions: Map<string, CompletionItem>,
  scripts: Map<string, AnnotatedScript>,
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  kind: string,
  key: string,
  value: ConfigDefineValueAt,
) => {
  if (kind === "morph" && MORPH_LITERAL_KEYS.has(key)) return;
  if (getStack<SparkdownNodeName>(tree, offset, -1).some((node) => STRING_NODES.has(node.name))) return;
  const position = document.positionAt(offset);
  const line = document.getLineText(position.line);
  const from = offset - NAME_BEFORE.exec(line.slice(0, position.character))![0].length;
  if (line[position.character - (offset - from) - 1] === ".") return;
  const to = offset + NAME_AFTER.exec(line.slice(position.character))![0].length;
  const range = document.range(from, to);
  const spacing = valueSpacing(value, from, (start, end) => document.read(start, end));
  for (const { name, keyword } of defineVariables(scripts).values()) {
    completions.set(`${keyword} ${name}`, {
      label: name,
      filterText: name,
      textEdit: { range, newText: `${spacing}${name}` },
      labelDetails: { description: keyword },
      kind: CompletionItemKind.Variable,
    });
  }
};

const variableNameAt = (stack: SyntaxNode[]): SyntaxNode | null => {
  const name = stack[0];
  if (name?.name !== "LuauVariableName") return null;
  const part = name.parent?.parent?.parent;
  const path = part?.parent?.parent;
  if (part?.name !== "LuauAccessPart" || path?.name !== "LuauAccessPath" || part.prevSibling) return null;
  for (const node of stack) {
    if (node.name === "LuauDefine") return name;
    if (node.name.startsWith("LuauFunction") || node.name === "LuauVariableAssignment_begin") return null;
  }
  return null;
};

export const getDefineVariableHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  scripts: () => Map<string, AnnotatedScript>,
): Hover | null => {
  const offset = document.offsetAt(position);
  for (const side of [1, -1] as const) {
    const stack = getStack<SparkdownNodeName>(tree, offset, side);
    const name = variableNameAt(stack);
    if (!name || !stack.some((node) => node.name === "LuauAssignmentOperation")) continue;
    const text = document.read(name.from, name.to);
    const define = stack.find((node) => node.name === "LuauDefine");
    const reading = define ? readConfigDefine(define, (from, to) => document.read(from, to)) : null;
    if (reading) {
      const scalar = scalarAt(reading.kind, reading.fields, name.from, "");
      if (!scalar || scalar.literal || document.read(scalar.from, scalar.to).trim() !== text) return null;
    }
    const variable = defineVariables(scripts()).get(text);
    if (!variable) return null;
    return {
      contents: { kind: MarkupKind.Markdown, value: "```sparkdown\n" + variable.declaration + "\n```" },
      range: document.range(name.from, name.to),
    };
  }
  return null;
};
