import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { configKindAt, isBlankOrComment } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";

const NESTED_SELECTORS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/StyleProps.md#nested-selectors-breakpoints--states";

const COMBINATORS: ReadonlyMap<string, { matches: string; text: string }> = new Map([
  [
    ">",
    {
      matches: "direct child",
      text: "`>` matches a direct child: `(> text) { … }` selects each `text` element directly inside the styled element.",
    },
  ],
  [
    ">>",
    {
      matches: "any descendant",
      text: "`>>` matches any descendant: `(>> image) { … }` selects each `image` element inside the styled element, however deeply it is nested.",
    },
  ],
  [
    "+",
    {
      matches: "next sibling",
      text: "`+` matches the next sibling: `(+ incoming) { … }` selects an `incoming` element that comes straight after the styled element, in the same parent.",
    },
  ],
]);

const documentationOf = (text: string) => ({
  kind: MarkupKind.Markdown,
  value: `${text}\n\n[Nested selectors, breakpoints & states](${NESTED_SELECTORS_GUIDE})`,
});

const COMBINATOR_BEFORE = /^\s*(>{1,2}|[+])$/;

const ENDS_ENTRY = /^\s*[},;]/;

export const typedCombinator = (keyBefore: string) => COMBINATOR_BEFORE.exec(keyBefore)?.[1];

export const selectorCombinatorCompletions = (
  after: string,
  parenthesised: boolean,
  range: Range,
): CompletionItem[] => {
  const closed = parenthesised && /^\s*\)/.test(after);
  const unwritten = isBlankOrComment(after) || ENDS_ENTRY.test(after);
  return [...COMBINATORS].map(([combinator, { matches, text }]) => {
    const block = `${combinator} $1) { $0 }`;
    const newText = unwritten
      ? parenthesised
        ? block
        : `(${block}`
      : closed
        ? `${combinator} $0`
        : combinator;
    return {
      label: combinator,
      filterText: combinator,
      textEdit: { range, newText },
      insertTextFormat: InsertTextFormat.Snippet,
      labelDetails: { description: matches },
      kind: CompletionItemKind.Operator,
      documentation: documentationOf(text),
    };
  });
};

export const getSelectorCombinatorHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const read = (from: number, to: number) => document.read(from, to);
  if (
    !stack.some((node) => node.name === "SelectorOperator") ||
    !stack.some((node) => node.name === "LuauDefineParenKeyText") ||
    configKindAt(stack, read) !== "style"
  ) {
    return null;
  }
  const isChildMark = (at: number) =>
    at >= 0 && read(at, at + 1) === ">" && tree.resolveInner(at, 1).name === "SelectorOperator";
  let from = offset;
  let to = offset + 1;
  if (isChildMark(offset)) {
    let runStart = offset;
    while (isChildMark(runStart - 1)) runStart -= 1;
    from = offset - ((offset - runStart) % 2);
    to = isChildMark(from + 1) ? from + 2 : from + 1;
  }
  const combinator = COMBINATORS.get(read(from, to));
  return combinator ? { contents: documentationOf(combinator.text), range: document.range(from, to) } : null;
};
