import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { type BodyNode, type ElementNode } from "@impower/sparkdown/src/compiler/types/SparkleNode";
import {
  notOnCastTemplate,
  onlyOnStreamTemplate,
  writtenWords,
} from "@impower/sparkdown/src/compiler/utils/entryTemplates";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";
import { addPropPlace, type AddPropPlace } from "./addPropHelp";

const STREAMS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Streams.md#starting-level-with-another-element";

export const FROM_PROP_DOCUMENTATION = [
  "With `#from=NAME`, this template's entry starts level with the element `NAME` names, by its name or one of its classes, and moves to its own place by the `layout` in its transition. The element is the first in the layout that carries the word, and its place is the one it had just before the entry arrived.",
  "Without `layout` in the entry's transition, or when that element is not on screen, the entry arrives at its own place.",
  `[Streams](${STREAMS_GUIDE})`,
].join("\n\n");

const STREAM_BODIES = new Set(["LuauLayout", "LuauScreen", "LuauComponent"]);

const VALUE_AFTER_PROP = /#from\s*=\s*"?([\w-]*)$/;

const VALUE_AFTER_CURSOR = /^[\w-]*/;

const outsideString = (text: string) => (text.match(/"/g)?.length ?? 0) % 2 === 0;

const ELEMENT_HEAD = /^\s*([\w.-]+)/;

const BODY_HEAD = /^\s*(layout|screen|component)\s+([\w-]+)/;

const BODY_KINDS = { layout: "layouts", screen: "screens", component: "components" } as const;

export const layoutWords = (
  sparkle: SparkProgram["sparkle"] | undefined,
  stack: readonly { name: string; from: number; to: number }[],
  read: (from: number, to: number) => string,
  lineBeforeCursor: string,
): string[] => {
  const body = stack.find((node) => STREAM_BODIES.has(node.name));
  const head = body ? BODY_HEAD.exec(read(body.from, Math.min(body.to, body.from + 200))) : undefined;
  const root = head ? sparkle?.[BODY_KINDS[head[1] as keyof typeof BODY_KINDS]]?.[head[2]!] : undefined;
  const ownHead = ELEMENT_HEAD.exec(lineBeforeCursor)?.[1] ?? "";
  const ownWords = ownHead.split(".").filter((word) => word !== "template").join(".");
  const isOwn = (node: ElementNode, template: boolean) =>
    template && [node.tag, ...node.classes].filter((word) => word !== "template").join(".") === ownWords;
  const children = (root as { children?: BodyNode[] } | undefined)?.children;
  if (children) {
    return [...writtenWords(children, isOwn)].filter((word) => word !== "template");
  }
  return body ? headsWritten(read(body.from, Number.POSITIVE_INFINITY), (head) => head.join(".") === ownHead) : [];
};

const ELEMENT_LINE = /^[ \t]*([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)(?=[ \t]*(?:[#{"]|$))/gm;

const headsWritten = (text: string, isOwn: (head: string[]) => boolean): string[] => {
  const open = text.indexOf("{");
  let end = text.length;
  let depth = 0;
  let quoted = false;
  for (let i = Math.max(open, 0); i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && c === "{") {
      depth += 1;
    } else if (!quoted && c === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const words = new Set<string>();
  for (const match of text.slice(open + 1, end).matchAll(ELEMENT_LINE)) {
    const head = match[1]!.split(".");
    if (head[0] === "else" || isOwn(head)) {
      continue;
    }
    for (const word of head) {
      if (word !== "template") {
        words.add(word);
      }
    }
  }
  return [...words];
};

export const getFromValueCompletions = (
  place: AddPropPlace,
  words: () => string[],
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
  range: (from: number, to: number) => Range,
): CompletionItem[] => {
  const match = VALUE_AFTER_PROP.exec(lineBeforeCursor);
  const typed = match?.[1];
  if (!match || typed == null || place !== "stream-template" || !outsideString(lineBeforeCursor.slice(0, match.index))) {
    return [];
  }
  const rest = VALUE_AFTER_CURSOR.exec(lineAfterCursor)![0];
  return words()
    .filter((word) => word.startsWith(typed))
    .map((word) => ({
      label: word,
      kind: CompletionItemKind.EnumMember,
      labelDetails: { description: "#from" },
      textEdit: { newText: word, range: range(cursor - typed.length, cursor + rest.length) },
    }));
};

export const getFromPropHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const attribute = stack.find((node) => node.name === "LuauSparklePropAttribute");
  const name = attribute ? getDescendent("StyleAttributeName", attribute) : undefined;
  if (
    !name ||
    !attribute ||
    !stack.some((node) => STREAM_BODIES.has(node.name)) ||
    document.read(name.from, name.to) !== "from"
  ) {
    return null;
  }
  const place = addPropPlace(stack, (from, to) => document.read(from, to));
  const value =
    place === "stream-template"
      ? FROM_PROP_DOCUMENTATION
      : place === "cast-template"
        ? notOnCastTemplate("from")
        : onlyOnStreamTemplate("from");
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(attribute.from, attribute.to),
  };
};
