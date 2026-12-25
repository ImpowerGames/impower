import { continuedElement } from "@impower/sparkdown/src/compiler/documents";
import { SPARKLE_EVENTS } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, type CompletionItem, type Range } from "vscode-languageserver";

export interface SparkleAttributeTyping {
  sigil: "#" | "@";
  typed: string;
  from: number;
  to: number;
  inLayout: boolean;
}

const ATTRIBUTE_BEFORE_CURSOR = /(?:^|\s)([#@])([\p{L}\p{N}_-]*)$/u;

const HANDLER_BEFORE_CURSOR =
  /(?:^|\s)(@[\p{L}\p{N}_@-]+\s*=\s*)((?:[\p{L}_][\p{L}\p{N}_]*(?:@[\p{L}\p{N}_]*)*)?)$/u;

const HANDLER_AFTER_CURSOR = /^[\p{L}\p{N}_]*(?:@[\p{L}\p{N}_]+)*/u;

const NAME_AFTER_CURSOR = /^[\p{L}\p{N}_-]*/u;

const ATTRIBUTE_OPERATORS: ReadonlySet<string> = new Set(["StyleAttributeOperator", "EventAttributeOperator"]);

const ELEMENT_PARTS = /^LuauSparkleElementParts(?:_|$)/;

const HEAD_WRAPPERS = /^LuauSparkle(?:ElementParts|(?:Prop|Event)(?:Closure|Paren)?Attribute)(?:_|$)/;

const elementAtSigil = (tree: Tree, sigilFrom: number): SyntaxNode | null => {
  const sigil = tree.resolveInner(sigilFrom, 1);
  const startsAttribute =
    ATTRIBUTE_OPERATORS.has(sigil.name) ||
    (sigil.name === "LuauSparkleElementInvalid" && ELEMENT_PARTS.test(sigil.parent?.name ?? ""));
  if (!startsAttribute) {
    return null;
  }
  let node = sigil.parent;
  while (node && HEAD_WRAPPERS.test(node.name)) {
    node = node.parent;
  }
  const owner = node?.name.endsWith("_content") ? node.parent : node;
  if (owner?.name === "LuauSparkleElementContinuation") {
    return continuedElement(owner);
  }
  return owner?.name === "LuauSparkleElement" ? owner : null;
};

const isInLayout = (element: SyntaxNode): boolean => {
  let node: SyntaxNode | null = element;
  while (node && node.name !== "LuauLayout") {
    node = node.parent;
  }
  return node !== null;
};

export const sparkleAttributeTypingAt = (
  tree: Tree,
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
): SparkleAttributeTyping | undefined => {
  const match = ATTRIBUTE_BEFORE_CURSOR.exec(lineBeforeCursor);
  if (!match) {
    return undefined;
  }
  const typed = match[2]!;
  const from = cursor - typed.length;
  const element = elementAtSigil(tree, from - 1);
  if (!element) {
    return undefined;
  }
  return {
    sigil: match[1] as "#" | "@",
    typed,
    from,
    to: cursor + NAME_AFTER_CURSOR.exec(lineAfterCursor)![0].length,
    inLayout: isInLayout(element),
  };
};

export const sparkleHandlerTypingAt = (
  tree: Tree,
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
): { from: number; to: number } | undefined => {
  const match = HANDLER_BEFORE_CURSOR.exec(lineBeforeCursor);
  if (!match) {
    return undefined;
  }
  const from = cursor - match[2]!.length;
  if (!elementAtSigil(tree, from - match[1]!.length)) {
    return undefined;
  }
  return { from, to: cursor + HANDLER_AFTER_CURSOR.exec(lineAfterCursor)![0].length };
};

export const getSparkleEventCompletions = (
  typing: SparkleAttributeTyping,
  range: (from: number, to: number) => Range,
): CompletionItem[] =>
  [...SPARKLE_EVENTS]
    .filter((name) => name.startsWith(typing.typed))
    .map((name) => ({
      label: name,
      kind: CompletionItemKind.Event,
      labelDetails: { description: "event" },
      textEdit: { newText: name, range: range(typing.from, typing.to) },
    }));
