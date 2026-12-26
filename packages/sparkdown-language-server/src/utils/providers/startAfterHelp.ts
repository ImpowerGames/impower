import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isStartAfterValue, START_AFTER, START_AFTER_VALUES } from "@impower/sparkdown/src/compiler/syntax";

import { type Tree } from "@lezer/common";
import { type Hover, MarkupKind, type Position } from "vscode-languageserver";
import { configDefineKeyAt, plainDefineCursorAt } from "./configCursor";
import { enclosingDefineHeader } from "./defineFieldPath";

const fieldDocumentation = [
  `**\`${START_AFTER}\`** · typewriter field`,
  "What a text waits for before it starts. Its box is every element that holds it, up to and including the screen its layout is shown in.",
  Object.entries(START_AFTER_VALUES)
    .map(([value, meaning]) => `- \`"${value}"\`: ${meaning}`)
    .join("\n"),
  'Without it, text that types waits as with `"resize"`, and text that shows all at once waits for nothing.',
].join("\n\n");

export const getStartAfterHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const header = enclosingDefineHeader(tree.resolveInner(offset, 1), read, undefined);
  const cursor = header && (header.kind ?? header.defineName) === "typewriter" ? plainDefineCursorAt(header.node, offset, read) : null;
  if (!cursor || cursor.path.length > 0) return null;
  const key = configDefineKeyAt(cursor, offset, read);
  if (key?.field.key === START_AFTER) {
    return { contents: { kind: MarkupKind.Markdown, value: fieldDocumentation }, range: document.range(key.from, key.to) };
  }
  const { value } = cursor;
  const quoted = value?.key === START_AFTER && value.quote !== null && value.closed && !value.compound;
  const written = quoted ? read(value.from + 1, value.to - 1) : undefined;
  return value && isStartAfterValue(written)
    ? {
        contents: { kind: MarkupKind.Markdown, value: `**\`${START_AFTER} = "${written}"\`**\n\n${START_AFTER_VALUES[written]}` },
        range: document.range(value.from, value.to),
      }
    : null;
};
