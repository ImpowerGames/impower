import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  braceBodyOwner,
  sparkleElementKeyParts,
  type BraceBlockPath,
} from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { configKindAt, CONTENT_TAG } from "@impower/sparkdown/src/compiler/syntax";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";
import { CONTENT_ELEMENT_DESCRIPTION } from "./contentHelp";

export const STREAM_ELEMENT = "stream";

export const STREAM_ELEMENT_DESCRIPTION =
  "Adds an entry for each line that goes to it, after the entries before. Each entry is a copy of one of the `template` elements written directly inside it, such as `template.bubble { dialogue { text } }`. A line goes to the stream when a template carries the line's kind as a class or holds an element named after it. The entries stay until `[[clear LAYOUT]]` or `[[close LAYOUT]]`, the newest is `@latest`, and the stream scrolls to keep it in view. Its props set how it behaves: `#advance` and `#pause` pace its lines, `#replace` and `#carry` say which entries stay when a new run starts, `#swap` says whether the new page waits for the old one to leave, `#stack` says where each line arrives, and `#clear` empties it when the story shows a line it has no template for.";

export const CAST_ELEMENT = "cast";

export const CAST_ELEMENT_DESCRIPTION =
  "Keeps one entry for each character, copied from a `template` written directly inside it, such as `template.actor { portrait #clear { image } }`. A `template` with `#speaker=mia` makes Mia's entry, and one without `#speaker` makes every other character's. A picture goes to the entry of the character it shows (`mia@happy` goes to Mia's), and a name to its speaker's. Each entry carries `#speaker` and the `#variant` of its character's newest line, and the one whose character is speaking now is `@latest`. An entry stays while it has content, and an emptied entry stays, unseen, until another character's entry arrives or the script hides it.";

export const TEMPLATE_ELEMENT = "template";

export const TEMPLATE_ELEMENT_DESCRIPTION =
  "The pattern a `stream` or a `cast` copies for each entry, written directly inside it. In a stream, a template takes lines of every kind it carries as a class, as in `template.dialogue.bubble { text }`, and of every kind named by an element inside it, as in `template.bubble { framed { dialogue { text } } }`. `#kind=dialogue` names its kind without a class, for it and for a `content` inside it. `#variant=` and `#speaker=` limit it, and a line uses the template that matches both, then one that matches its `#variant`, then its `#speaker`, then one with neither. In a cast, a template with `#speaker=mia` makes Mia's entry and one without `#speaker` makes every other character's. Outside a stream or a cast, a template is ignored.";

export const AVATAR_ELEMENT = "avatar";

export const AVATAR_ELEMENT_DESCRIPTION =
  "In a stream's `template`, shows the picture the entry's speaker names with `avatar` in their `define character.NAME { … }`, such as `template.dialogue.bubble { avatar { image }; text }`. An entry whose speaker has no `avatar`, or a line with no speaker, leaves it empty.";

export const STREAM_ENTRY_STATE_DOCS: Readonly<Record<string, string>> = {
  latest: "`@latest` is true on the newest entry of a stream, and on the entry of whoever is speaking now in a cast.",
  carried:
    "`@carried` is true on a stream entry that was kept through a replace or `[[clear NAME]]`, by the stream's `#carry`. It is no longer `@latest` once a newer entry arrives.",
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
  [CONTENT_TAG, CONTENT_ELEMENT_DESCRIPTION],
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
