import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { sparkleElementParts } from "@impower/sparkdown/src/compiler/lower/utils/sparkleBlockEntries";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { notOnCastTemplate, onlyOnStreamTemplate } from "@impower/sparkdown/src/compiler/utils/entryTemplates";
import { ADD_AFTER, TEMPLATE_TAG } from "@impower/sparkdown/src/compiler/utils/layoutStreams";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";

const STREAMS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Streams.md#adding-an-entry-when-its-line-ends";

export const ADD_PROP_DOCUMENTATION = [
  "With `#add=after`, this template adds its entry when its line ends instead of when it starts. While the line is on screen the stream holds nothing for it, and the line shows wherever else an element is named for it, such as a reply strip. When the story moves on, the entry joins the stream holding the whole line as it was shown.",
  "Without `#add`, the entry is added when its line starts.",
  `[Streams](${STREAMS_GUIDE})`,
].join("\n\n");

export const ADD_VALUE_DOCUMENTATION = "The entry is added when its line ends.";

export type AddPropPlace = "stream-template" | "cast-template" | "elsewhere";

export const addPropPlace = (
  stack: readonly { name: string }[],
  read: (from: number, to: number) => string,
): AddPropPlace => {
  const [own, owner] = stack
    .filter((node) => node.name === "LuauSparkleElement")
    .map((node) => {
      const name = sparkleElementParts(node as SyntaxNode).name;
      return name ? read(name.from, name.to).trim() : "";
    });
  if (own !== TEMPLATE_TAG) {
    return "elsewhere";
  }
  return owner === "stream" ? "stream-template" : owner === "cast" ? "cast-template" : "elsewhere";
};

const VALUE_AFTER_PROP = /#add=([A-Za-z]*)$/;

const VALUE_AFTER_CURSOR = /^[A-Za-z]*/;

export const getAddValueCompletions = (
  place: AddPropPlace,
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
  range: (from: number, to: number) => Range,
): CompletionItem[] => {
  const typed = VALUE_AFTER_PROP.exec(lineBeforeCursor)?.[1];
  if (typed == null || place !== "stream-template" || !ADD_AFTER.startsWith(typed)) {
    return [];
  }
  const rest = VALUE_AFTER_CURSOR.exec(lineAfterCursor)![0];
  return [
    {
      label: ADD_AFTER,
      kind: CompletionItemKind.EnumMember,
      labelDetails: { description: "#add" },
      documentation: { kind: MarkupKind.Markdown, value: ADD_VALUE_DOCUMENTATION },
      textEdit: { newText: ADD_AFTER, range: range(cursor - typed.length, cursor + rest.length) },
    },
  ];
};

export const getAddPropHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const name = stack.find((node) => node.name === "StyleAttributeName");
  const attribute = stack.find((node) => node.name === "LuauSparklePropAttribute");
  if (
    !name ||
    !attribute ||
    !stack.some((node) => node.name === "LuauLayout") ||
    document.read(name.from, name.to) !== "add"
  ) {
    return null;
  }
  const place = addPropPlace(stack, (from, to) => document.read(from, to));
  const value =
    place === "stream-template"
      ? ADD_PROP_DOCUMENTATION
      : place === "cast-template"
        ? notOnCastTemplate("add")
        : onlyOnStreamTemplate("add");
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(attribute.from, attribute.to),
  };
};
