import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  blockIsClosed,
  braceBodyHolds,
  findChildByName,
  keywordBraceBody,
  layoutListsOf,
  layoutPathsTo,
  MANAGED_LAYOUTS,
  openDirective,
  type LayoutLists,
} from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, MarkupKind, type CompletionItem, type Hover, type Position } from "vscode-languageserver";
import { kindLayoutText } from "./kindLayoutHelp";

const LISTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Layouts.md#63-layouts-inside-a-layout";

const TRIVIA: ReadonlySet<string> = new Set(["Whitespace", "Newline", "LuauLineComment", "LuauDocLineComment", "LuauBlockComment"]);

type Read = (from: number, to: number) => string;

interface SlotList {
  list: SyntaxNode;
  layout: SyntaxNode;
  name: string;
}

const ancestorNamed = (node: SyntaxNode | null, names: readonly string[]): SyntaxNode | null => {
  let at = node;
  while (at && !names.includes(at.name)) at = at.parent;
  return at;
};

const slotListAround = (node: SyntaxNode | null): SyntaxNode | null => ancestorNamed(node, ["LuauSparkleSlotList"]);

const inLayout = (list: SyntaxNode, read: Read): SlotList | undefined => {
  const block = ancestorNamed(list, ["LuauLayout", "LuauComponent", "LuauScreen"]);
  const declared = block?.name === "LuauLayout" ? getDescendent("LuauDefineName", block) : undefined;
  return block && declared ? { list, layout: block, name: read(declared.from, declared.to).trim() } : undefined;
};

const namesIn = (list: SyntaxNode): SyntaxNode[] => getDescendents("LuauSparkleSlotLayoutName", list);

export const getSlotListCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  program: SparkProgram | undefined,
): CompletionItem[] | undefined => {
  const list = slotListAround(tree.resolveInner(offset, -1));
  if (!list || !braceBodyHolds(list, offset)) return undefined;
  const read = (from: number, to: number) => document.read(from, to);
  const around = inLayout(list, read);
  if (!around || MANAGED_LAYOUTS.has(around.name)) return [];
  let before: SyntaxNode | undefined;
  let typed: SyntaxNode | undefined;
  for (let child = findChildByName(list, "LuauSparkleSlotList_content")?.firstChild; child; child = child.nextSibling) {
    const isEntry = child.name === "LuauSparkleSlotListEntry";
    if (child.from > offset || (child.from === offset && !isEntry)) break;
    if (isEntry && offset <= child.to) typed = child;
    else if (!TRIVIA.has(child.name)) before = child;
  }
  if (before && before.name !== "LuauSparkleSlotListBar") return [];
  const listed = new Set(
    namesIn(list)
      .filter(({ from, to }) => offset <= from || to < offset)
      .map(({ from, to }) => read(from, to)),
  );
  const { order, reachedFrom } = layoutListsOf(program);
  const range = document.range(typed?.from ?? offset, typed?.to ?? offset);
  return order
    .filter(
      (name) =>
        name !== around.name &&
        !listed.has(name) &&
        !MANAGED_LAYOUTS.has(name) &&
        !reachedFrom(name).includes(around.name),
    )
    .map((name) => ({
      label: name,
      labelDetails: { description: "layout" },
      kind: CompletionItemKind.Constructor,
      textEdit: { range, newText: name },
    }));
};

export const holdsSlot = (kind: string, name: string): boolean =>
  kind === "screen" || (kind === "layout" && !MANAGED_LAYOUTS.has(name));

export const slotCompletion = (): CompletionItem => ({
  label: "slot",
  kind: CompletionItemKind.Keyword,
  labelDetails: { description: "where the open layout goes" },
});

const joinedTo = (screen: string, { order, screenOf }: LayoutLists): string[] =>
  order.filter((layout) => screenOf(layout) === screen);

export const holdsLayouts = (program: SparkProgram | undefined, outer: string): boolean => {
  const lists = layoutListsOf(program);
  return lists.listOf(outer).length > 0 || joinedTo(outer, lists).length > 0;
};

export const opensByPath = (program: SparkProgram | undefined, layout: string): boolean => {
  const lists = layoutListsOf(program);
  return lists.listing(layout).length > 0 && layoutPathsTo(layout, lists).length > 0;
};

export const pathStepCompletions = (program: SparkProgram | undefined, outer: string): CompletionItem[] => {
  const lists = layoutListsOf(program);
  const listed = lists.listOf(outer);
  return [...new Set([...listed, ...joinedTo(outer, lists)])].map((name, index) => {
    const isDefault = name === listed[0];
    return {
      label: name,
      labelDetails: { description: isDefault ? "layout, default" : "layout" },
      kind: CompletionItemKind.Constructor,
      sortText: String(index).padStart(4, "0"),
      ...(isDefault ? { preselect: true } : {}),
    };
  });
};

const parses = ({ list, layout }: SlotList): boolean => {
  const body = keywordBraceBody(layout);
  return (
    !!body && blockIsClosed(body) && blockIsClosed(list) && !getDescendent(["LuauSparkleSlotListStraySeparator", "LuauSparkleSlotListUnknown"], list)
  );
};

const listOfElement = (element: SyntaxNode): SyntaxNode | null => {
  const content = findChildByName(element, "LuauSparkleElement_content");
  return content && findChildByName(content, "LuauSparkleSlotList");
};

const slotListHovered = (tree: Tree, offset: number): { list: SyntaxNode; word: SyntaxNode } | undefined => {
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const word = stack.find(
    ({ name }) => name === "LuauSparkleSlotLayoutName" || name === "LuauSparkleEntryElementName",
  )?.node;
  if (!word) return undefined;
  const list =
    word.name === "LuauSparkleSlotLayoutName"
      ? slotListAround(word)
      : listOfElement(ancestorNamed(word, ["LuauSparkleElement"])!);
  return list ? { list, word } : undefined;
};

const slotText = (layout: string, entries: readonly string[], path: readonly string[]): string => {
  const [first, other] = entries;
  return [
    `One of the layouts listed here shows at a time. \`${first}\` is the default, so it shows when \`${layout}\` opens.`,
    ...(other ? [`\`${openDirective([...path, other])}\` shows \`${other}\` in its place.`] : []),
  ].join(" ");
};

const nameText = (entry: string, entries: readonly string[], path: readonly string[]): string => {
  const shows = `\`${openDirective([...path, entry])}\` shows \`${entry}\` here.`;
  return entry === entries[0] ? `${shows} It is the default, so \`${openDirective(path)}\` shows it too.` : shows;
};

export const getSlotListHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const hovered = slotListHovered(tree, document.offsetAt(position));
  const read = (from: number, to: number) => document.read(from, to);
  const around = hovered && inLayout(hovered.list, read);
  if (!around || !parses(around) || getDescendent("LuauSparkleSlotList", around.layout)?.from !== around.list.from) {
    return null;
  }
  const lists = layoutListsOf(program);
  const entries = [...new Set(namesIn(around.list).map(({ from, to }) => read(from, to)))].filter(
    (name) => lists.order.includes(name) && !MANAGED_LAYOUTS.has(name),
  );
  const path = layoutPathsTo(around.name, lists)[0] ?? [around.name];
  const { word } = hovered;
  const text = read(word.from, word.to);
  const onSlot = word.name === "LuauSparkleEntryElementName";
  if (MANAGED_LAYOUTS.has(around.name) || entries.length === 0 || (!onSlot && !entries.includes(text))) return null;
  const usual = onSlot ? undefined : kindLayoutText(program, text);
  const value = onSlot ? slotText(around.name, entries, path) : nameText(text, entries, path);
  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: [...(usual ? [usual] : []), value, `[Layouts inside a layout](${LISTS_GUIDE})`].join("\n\n"),
    },
    range: document.range(word.from, word.to),
  };
};
