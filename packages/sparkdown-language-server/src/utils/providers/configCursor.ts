import {
  type ConfigDefineCursor,
  type ConfigDefineValueAt,
  type DefineFields,
  configDefineCursor,
  configDefineKeyAt,
  readConfigDefine,
  readDefine,
} from "@impower/sparkdown/src/compiler/lower";
import { configDefineBodyKind, type ConfigDefineKind } from "@impower/sparkdown/src/compiler/syntax";
import type { SyntaxNode, Tree } from "@lezer/common";

export { configDefineKeyAt };

type Read = (from: number, to: number) => string;

export interface ConfigBodyReading extends DefineFields {
  kind: ConfigDefineKind;
}

export type ConfigBodyCursor = ConfigDefineCursor<ConfigBodyReading>;

export type DefineCursor = ConfigDefineCursor<DefineFields>;

export const readConfigBody = (define: SyntaxNode, read: Read): ConfigBodyReading | null => {
  const kind = configDefineBodyKind(define, read);
  return kind && (readConfigDefine(define, read) ?? { ...readDefine(define, read), kind });
};

export const configCursorAt = (tree: Tree, offset: number, read: Read): ConfigBodyCursor | null => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name !== "LuauDefine") continue;
    const reading = readConfigBody(node, read);
    return reading ? configDefineCursor(reading, offset, read) : null;
  }
  return null;
};

export const plainDefineCursorAt = (define: SyntaxNode, offset: number, read: Read): DefineCursor | null =>
  configDefineCursor(readDefine(define, read), offset, read);

export const WORD_AFTER = /^[\p{L}\p{N}_@.%-]*/u;

export const textAfterCursor = (cursor: DefineCursor, offset: number, read: Read): string => {
  const end = cursor.entry ? Math.max(cursor.entry.line.to, offset) : cursor.container.close;
  const text = read(offset, Math.max(end, offset));
  const lineEnd = text.search(/\r?\n/);
  return lineEnd < 0 ? text : text.slice(0, lineEnd);
};

export const valueSpacing = (value: ConfigDefineValueAt, from: number, read: Read): string =>
  !value.quote && from === value.typedFrom && read(from - 1, from) === "=" ? " " : "";

export const wordAfterCursor = (cursor: DefineCursor, offset: number, read: Read): number =>
  WORD_AFTER.exec(textAfterCursor(cursor, offset, read))![0].length;
