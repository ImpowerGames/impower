import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower";
import { morphKey } from "@impower/sparkdown/src/compiler/morph";
import { type CompletionItem, CompletionItemKind } from "vscode-languageserver";
import { type ConfigBodyCursor, textAfterCursor, valueSpacing, wordAfterCursor } from "./configCursor";

type Read = (from: number, to: number) => string;

export interface DefineMorphEntry {
  entry: string;
  quoted: boolean;
  value: boolean;
  isBoolean: boolean;
  opened: boolean;
  closed: boolean;
  quoteClosed: boolean;
  mark: string;
  rest: number;
  positionRest: number;
  spacing: string;
}

export const KEYFRAME_POSITION_REST = /^[\p{L}\p{N}_.%]*/u;

const VALUE_WORD_BEFORE = /[\p{L}\p{N}_@.%-]*$/u;

const BLOCK_KEY = /^(\s*)([^\s(){}]+) \{ \$0 \}$/;

const BOOLEAN_KEY = "default";

export const morphValueEntry = (value: ConfigDefineValueAt, offset: number, read: Read): DefineMorphEntry => {
  const typed = read(value.typedFrom, offset);
  return {
    entry: value.key ? `${value.key} = ${typed}` : typed,
    quoted: !!value.quote,
    mark: value.quote ?? '"',
    quoteClosed: value.closed,
    rest: value.restTo - offset,
    value: true,
    isBoolean: value.key === BOOLEAN_KEY,
    opened: false,
    closed: false,
    positionRest: 0,
    spacing: valueSpacing(value, offset - VALUE_WORD_BEFORE.exec(typed)![0].length, read),
  };
};

export const defineMorphEntry = (cursor: ConfigBodyCursor, offset: number, read: Read): DefineMorphEntry | null => {
  const value = cursor.value;
  if (!value && cursor.entry && cursor.entry.kind !== "item" && offset > cursor.entry.keySpan.to) return null;
  if (value) return morphValueEntry(value, offset, read);
  const written = cursor.entryText;
  const opened = /^\s*\(/.test(written);
  const after = textAfterCursor(cursor, offset, read);
  const positionRest = KEYFRAME_POSITION_REST.exec(after)![0].length;
  return {
    entry: opened ? written.replace("(", "") : written,
    quoted: false,
    mark: '"',
    quoteClosed: false,
    rest: wordAfterCursor(cursor, offset, read),
    value: false,
    isBoolean: false,
    opened,
    closed: after.startsWith(")", positionRest),
    positionRest,
    spacing: "",
  };
};

const defineMorphItem = (item: CompletionItem, entry: DefineMorphEntry, table: boolean): CompletionItem => {
  const edit = item.textEdit && "range" in item.textEdit ? item.textEdit : null;
  if (!edit) return item;
  const text = edit.newText;
  if (item.labelDetails === undefined && item.detail === "keyframe position") {
    const position = String(item.label);
    if (table) {
      const opened = entry.opened ? 1 : 0;
      const closing = entry.opened && entry.closed ? 1 : 0;
      const range = {
        start: { ...edit.range.start, character: edit.range.start.character - opened },
        end: { ...edit.range.end, character: edit.range.end.character + entry.positionRest + closing },
      };
      return { ...item, filterText: position, textEdit: { range, newText: `${position} = { $0 }` } };
    }
    const newText = !entry.opened ? `(${position}) { $0 }` : entry.closed ? position : `${position}) { $0 }`;
    const range = { ...edit.range, end: { ...edit.range.end, character: edit.range.end.character + entry.positionRest } };
    return { ...item, filterText: position, textEdit: { range, newText } };
  }
  const block = table ? null : BLOCK_KEY.exec(text);
  if (block) {
    const name = block[2]!;
    const written = morphKey(name);
    if (!entry.opened && written === name) return item;
    const newText = entry.opened ? `${name}) { $0 }` : `${block[1]}${written} { $0 }`;
    const closing = entry.opened && entry.closed ? 1 : 0;
    const range = { ...edit.range, end: { ...edit.range.end, character: edit.range.end.character + entry.positionRest + closing } };
    return { ...item, textEdit: { range, newText } };
  }
  const key = text.endsWith("{ $0 }") || text.endsWith(" = ");
  if (key) return item;
  const valueItem = entry.value || item.kind === CompletionItemKind.EnumMember;
  const range = valueItem ? { ...edit.range, end: { ...edit.range.end, character: edit.range.end.character + entry.rest } } : edit.range;
  if (entry.quoted) {
    const value = text.trimStart();
    return { ...item, textEdit: { range, newText: entry.quoteClosed ? value : `${value}${entry.mark}` } };
  }
  if (!valueItem) return item;
  if (/[\p{L}\p{N}_-]\.[\p{L}\p{N}_.-]*$/u.test(entry.entry)) return { ...item, textEdit: { range, newText: text } };
  const leading = /^\s*/.exec(text)![0];
  const quote = entry.isBoolean ? "" : '"';
  return { ...item, textEdit: { range, newText: `${entry.spacing || leading}${quote}${text.slice(leading.length)}${quote}` } };
};

export const defineMorphItems = (items: CompletionItem[], entry: DefineMorphEntry, table: boolean): CompletionItem[] =>
  entry.isBoolean && entry.quoted ? [] : items.map((item) => defineMorphItem(item, entry, table));
