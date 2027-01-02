import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type Tree } from "@lezer/common";
import { CompletionItemKind, MarkupKind, type CompletionItem, type Hover, type Position } from "vscode-languageserver";

const LABEL_KEYWORD = "label";

const LABELS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Choices.md#labels-name-a-place-or-an-option";

export const LABEL_KEYWORD_DOCUMENTATION = [
  "`label NAME` on a line of its own names the place where it stands. `-> NAME` goes there and plays what comes after the label, and `count.visits(-> NAME)` is the number of times the story has reached it.",
  "A label names an option too, in one of two places:",
  [
    "```sparkdown",
    "choose",
    "  * label sore",
    "    \"Damn right[.\"] I'm sore.",
    "    He nods.",
    "  * [\"Fine.\"]",
    "    label fine",
    "    \"I'm fine,\" I reply.",
    "end",
    "```",
  ].join("\n"),
  [
    "- After the option's mark, with the option's text on the next line. `-> sore` plays the option's echo and then its lines, as picking it does.",
    "- Under the option. `-> fine` plays only what follows the label.",
  ].join("\n"),
  "Either label counts how often the option was picked.",
  `[Labels name a place or an option](${LABELS_GUIDE})`,
].join("\n\n");

const LABEL_AFTER_MARK = /^[ \t]*(?:(?:[*][ \t]+)+|(?:[+][ \t]+)+)([A-Za-z]*)$/;

const REST_OF_LABEL_LINE = /^[ \t]*(?:\/\/.*)?$/;

const LABEL_AT_LINE_START = /^[ \t]*([A-Za-z]*)$/;

const labelTyped = (statement: RegExp, beforeCursor: string, lineAfterCursor: string): string | undefined => {
  const typed = statement.exec(beforeCursor)?.[1];
  return typed !== undefined && LABEL_KEYWORD.startsWith(typed) && REST_OF_LABEL_LINE.test(lineAfterCursor)
    ? typed
    : undefined;
};

export const labelTypedAtOptionStart = (optionBeforeCursor: string, lineAfterCursor: string) =>
  labelTyped(LABEL_AFTER_MARK, optionBeforeCursor, lineAfterCursor);

export const startsLabelStatement = (statementBeforeCursor: string, lineAfterCursor: string) =>
  labelTyped(LABEL_AT_LINE_START, statementBeforeCursor, lineAfterCursor) !== undefined;

export const labelCompletion = (): CompletionItem => ({
  label: LABEL_KEYWORD,
  insertText: `${LABEL_KEYWORD} `,
  labelDetails: { description: "flow" },
  kind: CompletionItemKind.Keyword,
  documentation: { kind: MarkupKind.Markdown, value: LABEL_KEYWORD_DOCUMENTATION },
});

export const getLabelKeywordHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const keyword = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1).find(
    (node) => node.name === "LuauLabelKeyword",
  );
  return keyword
    ? {
        contents: { kind: MarkupKind.Markdown, value: LABEL_KEYWORD_DOCUMENTATION },
        range: document.range(keyword.from, keyword.to),
      }
    : null;
};
