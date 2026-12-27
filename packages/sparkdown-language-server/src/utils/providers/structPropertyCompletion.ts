import { luauKeyText } from "@impower/sparkdown/src/compiler/syntax";
import {
  Command,
  type CompletionItem,
  CompletionItemKind,
  InsertTextFormat,
  InsertTextMode,
} from "vscode-languageserver";

export const getTypeDescription = (v: unknown): string | undefined => {
  if (
    v &&
    typeof v === "object" &&
    "$type" in v &&
    v.$type &&
    typeof v.$type === "string"
  ) {
    return v.$type;
  }
  if (v && typeof v === "object" && Array.isArray(v)) {
    return "[]";
  }
  if (typeof v === "object") {
    return "{}";
  }
  return "<" + typeof v + ">";
};

export const isStructContainer = (value: unknown): boolean =>
  Array.isArray(value) ||
  (value !== null && typeof value === "object" && !("$type" in value) && !("$name" in value));

const snippetText = (text: string): string => text.replace(/[\\$}]/g, "\\$&");

export const structPropertyCompletion = (
  name: string,
  container: boolean,
  textAfterCursor: string,
  separator: " = " | ": ",
): CompletionItem => {
  const restOfEntry = /^[^,;}]*/.exec(textAfterCursor)![0].trim();
  const braced = container && !restOfEntry;
  const key = separator === " = " ? luauKeyText(name) : name;
  return {
    label: name,
    insertText: (braced ? snippetText(key) : key) + (restOfEntry ? "" : braced ? " { $0 }" : separator),
    kind: CompletionItemKind.Property,
    insertTextMode: InsertTextMode.asIs,
    command: braced ? undefined : Command.create("suggest", "editor.action.triggerSuggest"),
    ...(braced ? { insertTextFormat: InsertTextFormat.Snippet } : {}),
  };
};

const BLOCK_INSERT = /^(\s*)\(?([^(){}]+?)\)?\s*\{ \$0 \}$/;

const BRACKET_KEY_INSERT = /^(\s*\[".*"\]) \{ \$0 \}$/;

const tableEntryText = (text: string): string => {
  const bracketKey = BRACKET_KEY_INSERT.exec(text);
  if (bracketKey) return `${bracketKey[1]} = { $0 }`;
  if (text.includes("=")) return text;
  const block = BLOCK_INSERT.exec(text);
  if (!block) return text;
  const key = block[2]!.trim();
  return `${block[1]}${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(key) ? key : `["${key}"]`} = { $0 }`;
};

export const asTableEntry = (item: CompletionItem): CompletionItem => {
  const edit = item.textEdit && "range" in item.textEdit ? item.textEdit : null;
  if (edit) {
    const newText = tableEntryText(edit.newText);
    return newText === edit.newText ? item : { ...item, textEdit: { ...edit, newText } };
  }
  if (typeof item.insertText === "string") {
    const insertText = tableEntryText(item.insertText);
    return insertText === item.insertText ? item : { ...item, insertText };
  }
  return item;
};
