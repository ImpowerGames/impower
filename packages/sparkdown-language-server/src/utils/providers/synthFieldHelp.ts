import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types/SparkdownCompilerConfig";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { type DefinitionDeclaration } from "@impower/sparkdown/src/compiler/utils/definitionDeclarationAt";
import { defineTypeNode } from "@impower/sparkdown/src/compiler/utils/defineParts";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { declarationKind, SYNTH_TYPE } from "@impower/sparkdown/src/compiler/utils/synthDeclarationAt";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  Command,
  CompletionItemKind,
  InsertTextFormat,
  InsertTextMode,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";

const LIST_ITEM = "[]";

const LUAU_COMMENT = /--\[(=*)\[[\s\S]*?(?:\]\1\]|$)|--[^\n]*/g;

const LUAU_STRINGS = new Set([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
]);

const ENTRY_BOUNDARIES =new Set(["LuauTable_content", "LuauAssignmentOperation", "LuauPropertyDefinition", "LuauDefine"]);

type FieldShape = "table" | "list" | "value";

interface SynthField {
  path: string[];
  shape: FieldShape;
  defaults: unknown;
  schema: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value) && !("$type" in value) && !("$name" in value);

const isRecordList = (value: unknown) => Array.isArray(value) && isRecord(value[0]);

const fieldNames = (value: unknown) =>
  isRecord(value) ? Object.keys(value).filter((key) => !key.startsWith("$") && Number.isNaN(Number(key))) : [];

const descend = (value: unknown, key: string): unknown => {
  if (key === LIST_ITEM) return Array.isArray(value) ? value[0] : undefined;
  return value != null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
};

const vocabularies = (program: SparkProgram | undefined, config: SparkdownCompilerConfig | undefined) => ({
  defaults: getContextEntry(program?.context, SYNTH_TYPE, "$default"),
  schema: config?.definitions?.schemas?.[SYNTH_TYPE]?.["$schema"],
});

const fieldAt = (
  path: string[],
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
): SynthField | null => {
  let { defaults, schema } = vocabularies(program, config);
  for (const key of path) {
    defaults = descend(defaults, key);
    schema = descend(schema, key);
  }
  if (defaults === undefined && schema === undefined) return null;
  const shape: FieldShape =
    isRecordList(defaults) || isRecordList(schema)
      ? "list"
      : isRecord(defaults) || isRecord(schema)
        ? "table"
        : "value";
  return { path, shape, defaults, schema };
};

const childNames = (field: SynthField) => {
  const item = field.shape === "list" ? LIST_ITEM : null;
  const defaults = item ? descend(field.defaults, item) : field.defaults;
  const schema = item ? descend(field.schema, item) : field.schema;
  return [...new Set([...fieldNames(defaults), ...fieldNames(schema)])];
};

const displayPath = (path: string[]) => path.join(".").replaceAll(`.${LIST_ITEM}`, LIST_ITEM);

const codeList = (words: readonly string[]) => words.map((word) => `\`${word}\``).join(", ");

const valueSummary = (field: SynthField): string[] => {
  const lines: string[] = [];
  const insideListItem = field.path.includes(LIST_ITEM);
  const { defaults, schema } = field;
  if (Array.isArray(schema) && schema.length && schema.every((option) => typeof option === "string")) {
    lines.push(`One of ${codeList(schema as string[])}.`);
  } else if (Array.isArray(schema) && schema.length === 3 && schema.every((n) => typeof n === "number")) {
    const [step, min, max] = schema as number[];
    lines.push(`From \`${min}\` to \`${max}\` in steps of \`${step}\`.`);
  }
  if (!insideListItem && defaults !== undefined && (typeof defaults !== "object" || defaults === null)) {
    lines.push(`Default \`${JSON.stringify(defaults)}\`.`);
  }
  return lines;
};

const valueKind = (field: SynthField) =>
  typeof (field.defaults ?? (Array.isArray(field.schema) ? field.schema[0] : field.schema));

const synthFieldDocumentation =(field: SynthField): string => {
  const children = childNames(field);
  const kind =
    field.shape === "list"
      ? "list of records"
      : field.shape === "table"
        ? "table"
        : valueKind(field);
  const body =
    field.shape === "list"
      ? [`Each record takes ${codeList(children)}.`]
      : field.shape === "table"
        ? [`Fields: ${codeList(children)}.`]
        : valueSummary(field);
  return [`**${displayPath(field.path)}** · synth ${kind}`, ...body].join("\n\n");
};

const enclosingSynthDefine = (node: SyntaxNode | null, read: (from: number, to: number) => string, program: SparkProgram | undefined) => {
  for (let cursor = node; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauDefine") {
      const parentNode = defineTypeNode(cursor);
      const nameNode = getDescendent("LuauDefineName", cursor);
      const parent = parentNode ? read(parentNode.from, parentNode.to).trim() : undefined;
      const name = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
      const declaration = { name, ...(parent ? { parent } : {}) } as DefinitionDeclaration;
      return declarationKind(declaration, program) === "synth" ? cursor : null;
    }
  }
  return null;
};

const ancestorNamed = (node: SyntaxNode, name: string) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) {
    if (cursor.name === name) return cursor;
    if (ENTRY_BOUNDARIES.has(cursor.name) || cursor.name === "LuauTable") return null;
  }
  return null;
};

const previousSibling = (node: SyntaxNode) => {
  let sibling = node.prevSibling;
  while (sibling && (sibling.name === "ExtraWhitespace" || sibling.name === "Newline")) sibling = sibling.prevSibling;
  return sibling;
};

const nextSibling = (node: SyntaxNode) => {
  let sibling = node.nextSibling;
  while (sibling && (sibling.name === "ExtraWhitespace" || sibling.name === "Newline")) sibling = sibling.nextSibling;
  return sibling;
};

const tableEntryKey = (key: SyntaxNode, read: (from: number, to: number) => string) => {
  const name = key.name === "LuauAccessPath" ? read(key.from, key.to).trim() : "";
  return /^[A-Za-z_]\w*$/.test(name) ? name : null;
};

const tableKey = (table: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const parent = table.parent;
  if (parent?.name === "LuauTable_content") return LIST_ITEM;
  if (parent?.name !== "LuauAssignmentOperation_content") return null;
  const operation = parent.parent;
  const holder = operation?.parent;
  if (!operation || !holder) return null;
  if (holder.name === "LuauTable_content") {
    const key = previousSibling(operation);
    return key ? tableEntryKey(key, read) : null;
  }
  if (holder.name === "LuauVariableAssignment_content") {
    const assignment = holder.parent;
    const property = assignment?.parent?.parent;
    if (assignment?.name !== "LuauVariableAssignment" || property?.name !== "LuauPropertyDefinition") return null;
    const name = getDescendent("LuauVariableName", assignment);
    return name && name.from < operation.from ? read(name.from, name.to).trim() : null;
  }
  return null;
};

const tablePath = (table: SyntaxNode, read: (from: number, to: number) => string): string[] | null => {
  const path: string[] = [];
  for (let cursor: SyntaxNode | null = table; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauTable") {
      const key = tableKey(cursor, read);
      if (key == null) return null;
      path.unshift(key);
    } else if (cursor.name === "LuauPropertyDefinition") {
      return path;
    } else if (cursor.name === "LuauDefine") {
      return null;
    }
  }
  return null;
};

const innermostTable = (tree: Tree, offset: number) => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name === "LuauTable" && node.from < offset && offset <= node.to) {
      const end = node.getChild("LuauTable_end");
      if (offset < node.to || !end || end.from === end.to) return node;
    }
    if (node.name === "LuauPropertyDefinition" || node.name === "LuauDefine") return null;
  }
  return null;
};

const writtenKeys = (table: SyntaxNode, read: (from: number, to: number) => string) => {
  const keys: { name: string; from: number; to: number }[] = [];
  const content = table.getChild("LuauTable_content");
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauAccessPath" && nextSibling(child)?.name === "LuauAssignmentOperation") {
      const name = tableEntryKey(child, read);
      if (name) keys.push({ name, from: child.from, to: child.to });
    }
  }
  return keys;
};

const insideString = (tree: Tree, offset: number) => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (LUAU_STRINGS.has(node.name) && node.from < offset) {
      const end = node.getChild(`${node.name}_end`);
      return offset < node.to || !end || end.from === end.to;
    }
    if (node.name === "LuauTable") return false;
  }
  return false;
};

const typedEntry = (
  table: SyntaxNode,
  offset: number,
  read: (from: number, to: number) => string,
): { inComment: true } | { inComment: false; typed: string | null } => {
  const content = table.getChild("LuauTable_content");
  let start = content?.from ?? table.getChild("LuauTable_begin")?.to ?? table.from + 1;
  for (let child = content?.firstChild; child && child.from < offset; child = child.nextSibling) {
    if (child.name === "LuauCommaSeparator" || child.name === "LuauSemicolonSeparator") start = child.from + 1;
  }
  const raw = read(start, offset);
  const last = [...raw.matchAll(LUAU_COMMENT)].at(-1);
  const closedBlock = last?.[1] !== undefined && last[0].endsWith(`]${last[1]}]`) && last[0].length >= last[1].length * 2 + 6;
  if (last && !closedBlock && last.index + last[0].length === raw.length) return { inComment: true };
  const typed = raw.replace(LUAU_COMMENT, "");
  return { inComment: false, typed: /^\s*(?:[A-Za-z_]\w*)?$/.test(typed) ? typed.trim() : null };
};

export const getSynthFieldCompletions = (
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
): CompletionItem[] | null => {
  const table = innermostTable(tree, offset);
  if (!table || !enclosingSynthDefine(table, read, program)) return null;
  const entry = typedEntry(table, offset, read);
  if (entry.inComment || insideString(tree, offset)) return [];
  const path = entry.typed == null ? null : tablePath(table, read);
  const field = path ? fieldAt(path, program, config) : null;
  if (!path || !field || field.shape === "value") return null;
  if (field.shape === "list") return [];
  const written = new Set(
    writtenKeys(table, read)
      .filter((key) => offset < key.from || offset > key.to)
      .map((key) => key.name),
  );
  const items: CompletionItem[] = [];
  for (const name of childNames(field)) {
    if (written.has(name)) continue;
    const child = fieldAt([...path, name], program, config);
    if (!child) continue;
    const insertText =
      child.shape === "list" ? `${name} = { { $0 } }` : child.shape === "table" ? `${name} = { $0 }` : `${name} = `;
    items.push({
      label: name,
      kind: CompletionItemKind.Property,
      insertText,
      insertTextMode: InsertTextMode.asIs,
      ...(child.shape === "value"
        ? { command: Command.create("suggest", "editor.action.triggerSuggest") }
        : { insertTextFormat: InsertTextFormat.Snippet }),
      labelDetails: { description: child.shape === "value" ? valueKind(child) : child.shape },
      documentation: { kind: MarkupKind.Markdown, value: synthFieldDocumentation(child) },
    });
  }
  return items;
};

export const getSynthFieldHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const name = tree.resolveInner(offset, 1);
  if (name.name !== "LuauVariableName" || !enclosingSynthDefine(name, read, program)) return null;
  const word = read(name.from, name.to).trim();
  let path: string[] | null = null;
  const assignment = ancestorNamed(name, "LuauVariableAssignment_begin");
  const accessPath = ancestorNamed(name, "LuauAccessPath");
  if (assignment && ancestorNamed(assignment, "LuauPropertyDefinition")) {
    path = [word];
  } else if (
    accessPath?.name === "LuauAccessPath" &&
    accessPath.parent?.name === "LuauTable_content" &&
    nextSibling(accessPath)?.name === "LuauAssignmentOperation" &&
    tableEntryKey(accessPath, read) === word
  ) {
    const parentPath = tablePath(accessPath.parent.parent!, read);
    path = parentPath ? [...parentPath, word] : null;
  }
  const field = path ? fieldAt(path, program, config) : null;
  if (!field) return null;
  return {
    contents: { kind: MarkupKind.Markdown, value: synthFieldDocumentation(field) },
    range: document.range(name.from, name.to),
  };
};
