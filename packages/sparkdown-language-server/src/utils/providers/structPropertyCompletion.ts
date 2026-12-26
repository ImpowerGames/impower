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
  const restOfEntry = /^[^;}]*/.exec(textAfterCursor)![0].trim();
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
