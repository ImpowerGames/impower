import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { defineHeader, defineWrittenKindNode, luauKeyText } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  type CompletionItem,
  CompletionItemKind,
  type Hover,
  InsertTextMode,
  MarkupKind,
  type Position,
} from "vscode-languageserver";
import { type BuiltinSetting, builtinConfigSettings, isBuiltinConfig } from "./builtinConfigSettings";
import { configDefineKeyAt, type DefineCursor, plainDefineCursorAt, textAfterCursor } from "./configCursor";

type Read = (from: number, to: number) => string;

export interface ConfigSettingCursor extends DefineCursor {
  name: string;
}

const CONFIG = "config";

const describedAt = (described: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      value !== null && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined,
    described,
  );

const settingDocumentation = (
  config: SparkdownCompilerConfig | undefined,
  name: string,
  path: readonly string[],
  { text }: BuiltinSetting,
): string => {
  const description = describedAt(config?.definitions?.descriptions, [CONFIG, `$description:${name}`, ...path, ""]);
  return [
    `**\`${path.join(".")}\`** · \`config.${name}\` setting`,
    ...(typeof description === "string" ? [description] : []),
    `Default \`${text}\`.`,
  ].join("\n\n");
};

export const configSettingCursorAt = (tree: Tree, offset: number, read: Read): ConfigSettingCursor | null => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name !== "LuauDefine") continue;
    const kindNode = defineWrittenKindNode(node);
    const header = defineHeader(node);
    const nameNode = header ? getDescendent("LuauDefineName", header) : null;
    if (!kindNode || !nameNode || read(kindNode.from, kindNode.to).trim() !== CONFIG) return null;
    const name = read(nameNode.from, nameNode.to).trim();
    const cursor = isBuiltinConfig(name) ? plainDefineCursorAt(node, offset, read) : null;
    return cursor && { ...cursor, name };
  }
  return null;
};

export const addConfigSettingCompletions = (
  completions: Map<string, CompletionItem>,
  config: SparkdownCompilerConfig | undefined,
  cursor: ConfigSettingCursor,
  offset: number,
  read: Read,
): void => {
  const { name, path, container } = cursor;
  addConfigSettingsAt(completions, config, name, path, textAfterCursor(cursor, offset, read));
  for (const field of container.fields) {
    if (field.kind !== "item" && (offset < field.keySpan.from || offset > field.keySpan.to)) {
      completions.delete(field.key);
    }
  }
};

export const addConfigSettingsAt = (
  completions: Map<string, CompletionItem>,
  config: SparkdownCompilerConfig | undefined,
  name: string,
  path: readonly string[],
  textAfter: string,
): void => {
  const entryContinues = /^[^,;}]*/.exec(textAfter)![0].trim() !== "";
  for (const [key, setting] of builtinConfigSettings(name, path) ?? []) {
    completions.set(key, {
      label: key,
      insertText: entryContinues ? luauKeyText(key) : `${luauKeyText(key)} = ${setting.text}`,
      insertTextMode: InsertTextMode.asIs,
      kind: CompletionItemKind.Property,
      labelDetails: { description: setting.text },
      documentation: {
        kind: MarkupKind.Markdown,
        value: settingDocumentation(config, name, [...path, key], setting),
      },
    });
  }
};

export const configSettingText = (
  config: SparkdownCompilerConfig | undefined,
  name: string,
  path: readonly string[],
): string | undefined => {
  const setting = builtinConfigSettings(name, path.slice(0, -1))?.get(path.at(-1)!);
  return setting && settingDocumentation(config, name, path, setting);
};

export const getConfigSettingHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  config: SparkdownCompilerConfig | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const cursor = configSettingCursorAt(tree, offset, read);
  const key = cursor ? configDefineKeyAt(cursor, offset, read) : null;
  const value = cursor && key ? configSettingText(config, cursor.name, [...cursor.path, key.field.key]) : undefined;
  if (!key || !value) return null;
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(key.from, key.to),
  };
};
