import {
  type ConfigDefineCursor,
  configDefineCursor,
  configDefineKeyAt,
  readConfigDefine,
} from "@impower/sparkdown/src/compiler/lower/lowerers/configDefineReading";
import type { SyntaxNode, Tree } from "@lezer/common";

export type { ConfigDefineCursor };
export { configDefineKeyAt };

type Read = (from: number, to: number) => string;

export const configCursorAt = (tree: Tree, offset: number, read: Read): ConfigDefineCursor | null => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name !== "LuauDefine") continue;
    const reading = readConfigDefine(node, read);
    const cursor = reading ? configDefineCursor(reading, offset, read) : null;
    return cursor ? outsideEmptyValue(cursor, offset, read) : null;
  }
  return null;
};

const EMPTY_VALUE_LINE = /^[ \t]*=[ \t]*\r?\n/;

const outsideEmptyValue = (cursor: ConfigDefineCursor, offset: number, read: Read): ConfigDefineCursor => {
  const entry = cursor.entry;
  if (!entry || entry.kind === "item" || (entry.kind === "field" && entry.value.kind !== "scalar")) return cursor;
  const before = read(entry.keySpan.to, offset);
  if (!EMPTY_VALUE_LINE.test(before)) return cursor;
  const lineStart = entry.keySpan.to + before.lastIndexOf("\n") + 1;
  const after = read(offset, Math.max(offset, cursor.container.close));
  const lineEnd = offset + (after.search(/\r?\n/) < 0 ? after.length : after.search(/\r?\n/));
  const line = read(lineStart, lineEnd);
  const entryFrom = Math.min(offset, lineStart + line.length - line.replace(/^[\s,;]*/, "").length);
  const unread = { ...cursor, entry: null, entryFrom, entryText: read(entryFrom, offset), value: null };
  const field = NEXT_FIELD.exec(read(entryFrom, lineEnd));
  if (!field) return unread;
  const keyTo = entryFrom + field[1]!.length;
  const equalsTo = keyTo + field[2]!.length;
  if (offset < equalsTo) return unread;
  const valueFrom = equalsTo + field[3]!.length;
  const pending: ConfigDefineCursor["entry"] = {
    kind: "pending",
    key: field[1]!,
    keySpan: { from: entryFrom, to: keyTo },
    line: { from: entryFrom, to: lineEnd },
  };
  const value =
    offset < valueFrom
      ? emptyValueAt(field[1]!, offset)
      : nextValueAt(field[1]!, valueFrom, lineEnd, offset, read);
  return { ...unread, entry: pending, value };
};

const NEXT_FIELD = /^([\p{L}\p{N}_-]+)([ \t]*=)([ \t]*)/u;

const QUOTED = /^(["'])(?:\\.|(?!\1)[^\\])*(\1)?/;

const emptyValueAt = (key: string, offset: number): ConfigDefineCursor["value"] => ({
  key,
  from: offset,
  to: offset,
  quote: null,
  closed: false,
  typedFrom: offset,
  restTo: offset,
});

const nextValueAt = (key: string, from: number, lineEnd: number, offset: number, read: Read): ConfigDefineCursor["value"] => {
  const line = read(from, lineEnd);
  const quoted = QUOTED.exec(line);
  const text = quoted ? quoted[0] : line.replace(/[ \t]*(--.*)?$/, "").replace(/[,;]+$/, "");
  if (!text) return emptyValueAt(key, offset);
  const to = from + text.length;
  const quote = quoted ? (quoted[1] as '"' | "'") : null;
  const closed = !!quoted?.[2];
  if (quote && (offset <= from || (closed && offset >= to))) return null;
  const end = closed ? to - 1 : to;
  const rest = offset < end ? WORD_AFTER.exec(read(offset, end))![0].length : 0;
  return { key, from, to, quote, closed, typedFrom: Math.min(offset, quote ? from + 1 : from), restTo: offset + rest };
};

const WORD_AFTER = /^[\p{L}\p{N}_@.%-]*/u;

export const textAfterCursor = (cursor: ConfigDefineCursor, offset: number, read: Read): string => {
  const end = cursor.entry ? Math.max(cursor.entry.line.to, offset) : cursor.container.close;
  const text = read(offset, Math.max(end, offset));
  const lineEnd = text.search(/\r?\n/);
  return lineEnd < 0 ? text : text.slice(0, lineEnd);
};

export const wordAfterCursor = (cursor: ConfigDefineCursor, offset: number, read: Read): number =>
  WORD_AFTER.exec(textAfterCursor(cursor, offset, read))![0].length;
