import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { STREAM_STACKS } from "@impower/sparkdown/src/compiler/lower/utils/validateStreamBody";
import {
  braceBodyOwner,
  sparkleElementKeyParts,
  type BraceBlockPath,
} from "@impower/sparkdown/src/compiler/utils/braceBlocks";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { configKindAt } from "@impower/sparkdown/src/compiler/utils/defineParts";
import { configCursorAt, configDefineKeyAt } from "./configCursor";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";

export const STREAM_ELEMENT = "stream";

export const STREAM_ELEMENT_DESCRIPTION =
  "Adds an entry for each line that goes to it, after the entries before. Each entry is a copy of one of the `template` elements written directly inside it, such as `template.bubble { dialogue { text } }`. A line goes to the stream when a template carries the line's kind as a class or holds an element named after it. The entries stay until `[[clear LAYOUT]]` or `[[close LAYOUT]]`, the newest is `@latest`, and the stream scrolls to keep it in view.";

export const CAST_ELEMENT = "cast";

export const CAST_ELEMENT_DESCRIPTION =
  "Keeps one entry for each character, copied from a `template` written directly inside it, such as `template.actor { portrait #clear { image } }`. A `template` with `#speaker=mia` makes Mia's entry, and one without `#speaker` makes every other character's. A picture goes to the entry of the character it shows (`mia@happy` goes to Mia's), and a name to its speaker's. Each entry carries `#speaker` and the `#variant` of its character's newest line, and the one whose character is speaking now is `@latest`. An entry stays while it has content, and an emptied entry stays, unseen, until another character's entry arrives or the script hides it.";

export const TEMPLATE_ELEMENT = "template";

export const TEMPLATE_ELEMENT_DESCRIPTION =
  "The pattern a `stream` or a `cast` copies for each entry, written directly inside it. In a stream, a template takes lines of every kind it carries as a class, as in `template.dialogue.bubble { text }`, and of every kind named by an element inside it, as in `template.bubble { framed { dialogue { text } } }`. `#variant=` and `#speaker=` limit it, and a line uses the template that matches both, then one that matches its `#variant`, then its `#speaker`, then one with neither. In a cast, a template with `#speaker=mia` makes Mia's entry and one without `#speaker` makes every other character's. Outside a stream or a cast, a template is ignored.";

export const AVATAR_ELEMENT = "avatar";

export const AVATAR_ELEMENT_DESCRIPTION =
  "In a stream's `template`, shows the picture the entry's speaker names with `avatar` in their `define character.NAME { … }`, such as `template.dialogue.bubble { avatar { image }; text }`. An entry whose speaker has no `avatar`, or a line with no speaker, leaves it empty.";

export const STREAM_BLOCK_DESCRIPTION = [
  "`define stream.NAME { … }` sets the streams in the layout of that name.",
  "",
  "- `advance`: `\"click\"` (the built-in value), where each line waits for a click, or `\"auto\"`, where each line follows the one before it.",
  "- `pause`: with `\"auto\"`, how long after a line finishes typing the next one starts. The built-in value is `\"0.4s\"`.",
  "- `clear`: `\"never\"` (the built-in value), where entries stay until `[[clear NAME]]`, or `\"run\"`, where the entries of earlier runs leave when a new run starts.",
  "- `carry`: how many of the newest entries stay through a clear. The built-in value is `0`.",
  "- `stack`: `\"top\"` (the built-in value), where lines fill the stream from its top, or `\"bottom\"`, where each line arrives at the bottom and the entries before it move up.",
  "",
  "A stream that advances by itself waits for a click at the last line before the story leaves it and at any line that ends with `>`. Its lines are gathered first, so it makes room for all of them before the first one shows.",
  "",
  "```sparkdown",
  "define stream.phone {",
  '  advance = "auto"',
  '  pause = "0.6s"',
  '  clear = "run"',
  "  carry = 1",
  "}",
  "```",
].join("\n");

export const STREAM_SETTING_DOCS: Readonly<Record<string, string>> = {
  advance:
    "`\"click\"` or `\"auto\"`. With `\"click\"`, the built-in value, each line waits for a click. With `\"auto\"`, each line follows the one before it, and the stream waits for a click at the last line before the story leaves it and at any line that ends with `>`.",
  pause:
    "A time, such as `\"0.6s\"` or `\"600ms\"`. With `advance = \"auto\"`, how long after a line finishes typing the next one starts. The built-in value is `\"0.4s\"`.",
  clear:
    "`\"never\"` or `\"run\"`. With `\"never\"`, the built-in value, entries stay until `[[clear NAME]]` or `[[close NAME]]`. With `\"run\"`, the entries of earlier runs leave when a new run starts, and the stream is gathered to its next clear, so each page is sized on its own. The leaving entries play their `@hide`, the carried ones move to their new place, and then the next line starts. The stream's box keeps the leaving page's size until those entries are removed, then changes size once, unless an entry's own `@hide` or `@initial` look changes its size.",
  carry:
    "A count, such as `1`. How many of the newest entries stay through a clear, with `clear = \"run\"` and with `[[clear NAME]]`. A kept entry is `@carried`. The built-in value is `0`.",
  stack:
    "`\"top\"` or `\"bottom\"`. With `\"top\"`, the built-in value, lines fill the stream from its top. With `\"bottom\"`, each line arrives at the bottom of the stream and the entries before it move up, by their `layout` transition when they have one. A gathered run keeps the room for its lines that have not started above the shown entries, and a stream taller than its entries holds them at its bottom unless its own style aligns them. At a clear, the carried entries move once, to the place just above the new run's first line, which then arrives at the bottom without moving them; a line that continues a carried entry with another speaker or variant builds it anew there.",
};

const STACK_VALUE_DOCS: Readonly<Record<string, string>> = {
  top: "Lines fill the stream from its top. The built-in value.",
  bottom: "Each line arrives at the bottom of the stream and the entries before it move up.",
};

const STREAM_SETTING_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  stack: Object.fromEntries([...STREAM_STACKS].map((value) => [value, STACK_VALUE_DOCS[value] ?? ""])),
};

export const STREAM_ENTRY_STATE_DOCS: Readonly<Record<string, string>> = {
  latest: "`@latest` is true on the newest entry of a stream, and on the entry of whoever is speaking now in a cast.",
  carried:
    "`@carried` is true on a stream entry that was kept through a clear, by the stream's `carry` setting. It is no longer `@latest` once a newer entry arrives.",
  speaker_repeated:
    "`@speaker_repeated` is true on a stream entry whose line has the same speaker as the entry just before it. An entry after a line with no speaker, or the first entry, is never `@speaker_repeated`.",
  typing:
    "`@typing` is true on a stream entry while its line types, from the moment the line starts until its last letter is typed or a click shows the whole line.",
};

const TEMPLATED_ELEMENTS: ReadonlyMap<string, string> = new Map([
  [STREAM_ELEMENT, STREAM_ELEMENT_DESCRIPTION],
  [CAST_ELEMENT, CAST_ELEMENT_DESCRIPTION],
]);

const DESCRIBED_ELEMENTS: ReadonlyMap<string, string> = new Map([
  ...TEMPLATED_ELEMENTS,
  [TEMPLATE_ELEMENT, TEMPLATE_ELEMENT_DESCRIPTION],
  [AVATAR_ELEMENT, AVATAR_ELEMENT_DESCRIPTION],
]);

const TEMPLATE_PLACEHOLDERS: Readonly<Record<string, string>> = {
  [STREAM_ELEMENT]: "dialogue",
  [CAST_ELEMENT]: "actor",
};

export const templatedOwnerOf = (
  block: BraceBlockPath | null,
  read: (from: number, to: number) => string,
): string | undefined => {
  if (block?.body.name !== "LuauSparkleElementBlock") {
    return undefined;
  }
  const name = sparkleElementKeyParts(braceBodyOwner(block.body)).name;
  const tag = name ? read(name.from, name.to).trim() : "";
  return TEMPLATED_ELEMENTS.has(tag) ? tag : undefined;
};

export const templateElementCompletion = (owner: string): CompletionItem => ({
  label: TEMPLATE_ELEMENT,
  insertText: `${TEMPLATE_ELEMENT}.\${1:${TEMPLATE_PLACEHOLDERS[owner] ?? "entry"}} {\n\t$0\n}`,
  insertTextFormat: InsertTextFormat.Snippet,
  kind: CompletionItemKind.Keyword,
  sortText: "0",
  labelDetails: { description: `${owner} entry` },
  documentation: { kind: MarkupKind.Markdown, value: TEMPLATE_ELEMENT_DESCRIPTION },
});

const LAYOUT_BODIES = new Set<string>(["LuauLayout", "LuauComponent"]);

export const templatedElementCompletions = (): CompletionItem[] => [
  ...[...TEMPLATED_ELEMENTS].map(([label, value]) => ({
    label,
    insertText: `${label} {\n\t$0\n}`,
    insertTextFormat: InsertTextFormat.Snippet,
    kind: CompletionItemKind.Keyword,
    labelDetails: { description: "element" },
    documentation: { kind: MarkupKind.Markdown, value },
  })),
  {
    label: AVATAR_ELEMENT,
    insertText: `${AVATAR_ELEMENT} {\n\timage\n}`,
    insertTextFormat: InsertTextFormat.Snippet,
    kind: CompletionItemKind.Keyword,
    labelDetails: { description: "speaker's picture" },
    documentation: { kind: MarkupKind.Markdown, value: AVATAR_ELEMENT_DESCRIPTION },
  },
];

export const getTemplatedElementHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const name = stack.find(
    (node) => node.name === "LuauSparkleElementName" || node.name === "LuauSparkleEntryElementName",
  );
  if (!name || !stack.some((node) => LAYOUT_BODIES.has(node.name))) {
    return null;
  }
  const value = DESCRIBED_ELEMENTS.get(document.getText(document.range(name.from, name.to)).trim());
  if (!value) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(name.from, name.to),
  };
};

export const streamBlockCompletion = (): CompletionItem => ({
  label: STREAM_ELEMENT,
  insertText: `define ${STREAM_ELEMENT}.\${1:layout} {\n\tadvance = "\${2|auto,click|}"\n}`,
  insertTextFormat: InsertTextFormat.Snippet,
  kind: CompletionItemKind.Keyword,
  labelDetails: { description: "settings" },
  documentation: { kind: MarkupKind.Markdown, value: STREAM_BLOCK_DESCRIPTION },
});

export const streamSettingValueCompletions = (
  setting: string,
  prefix: string,
): CompletionItem[] =>
  Object.entries(
    Object.hasOwn(STREAM_SETTING_VALUES, setting) ? STREAM_SETTING_VALUES[setting]! : {},
  ).map(([value, description], index) => ({
    label: value,
    insertText: `${prefix}${value}`,
    kind: CompletionItemKind.EnumMember,
    sortText: String(index),
    documentation: { kind: MarkupKind.Markdown, value: description },
  }));

export const getStreamEntryStateHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  if (configKindAt(stack, (from, to) => document.read(from, to)) !== "style") {
    return null;
  }
  const state = stack.find((node) => node.name === "SelectorStateName");
  if (!state) {
    return null;
  }
  const name = document.getText(document.range(state.from, state.to));
  if (
    !Object.hasOwn(STREAM_ENTRY_STATE_DOCS, name) ||
    document.getText(document.range(state.from - 1, state.from)) !== "@"
  ) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: STREAM_ENTRY_STATE_DOCS[name]! },
    range: document.range(state.from - 1, state.to),
  };
};

export const getStreamBlockHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const keyword = stack.find(
    (node) =>
      node.name === "LuauStreamKeyword" ||
      (node.name === "LuauDefineKindName" && document.read(node.from, node.to) === STREAM_ELEMENT),
  );
  if (keyword) {
    return {
      contents: { kind: MarkupKind.Markdown, value: STREAM_BLOCK_DESCRIPTION },
      range: document.range(keyword.from, keyword.to),
    };
  }
  const read = (from: number, to: number) => document.read(from, to);
  if (configKindAt(stack, read) !== "stream") {
    return null;
  }
  if (stack.some((node) => node.name === "LuauDefine")) {
    const cursor = configCursorAt(tree, offset, read);
    const key = cursor && cursor.path.length === 0 ? configDefineKeyAt(cursor, offset, read) : null;
    if (!key || !Object.hasOwn(STREAM_SETTING_DOCS, key.field.key)) {
      return null;
    }
    return {
      contents: { kind: MarkupKind.Markdown, value: STREAM_SETTING_DOCS[key.field.key]! },
      range: document.range(key.from, key.to),
    };
  }
  const line = document.getLineText(position.line);
  const isNameChar = (ch: string | undefined) => !!ch && /\w/.test(ch);
  let start = position.character;
  let end = position.character;
  while (isNameChar(line[start - 1])) start -= 1;
  while (isNameChar(line[end])) end += 1;
  const setting = line.slice(start, end);
  if (!Object.hasOwn(STREAM_SETTING_DOCS, setting) || !/^[ \t]*=/.test(line.slice(end))) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: STREAM_SETTING_DOCS[setting]! },
    range: {
      start: { line: position.line, character: start },
      end: { line: position.line, character: end },
    },
  };
};
