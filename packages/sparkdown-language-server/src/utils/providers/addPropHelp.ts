import { continuedElement, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { sparkleElementParts } from "@impower/sparkdown/src/compiler/lower";
import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { isStream, outerElements, propOnCastTemplate, propOutsideStreamTemplate, sparkleAttributeName, sparkleClosureAttributeEnd } from "@impower/sparkdown/src/compiler/syntax";
import { ADD_AFTER, SWAP_VALUES, TEMPLATE_TAG } from "@impower/sparkdown/src/compiler/syntax";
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
import { STREAM_PROP_VALUE_DOCS } from "./streamPropDocs";

const STREAMS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Streams.md#adding-an-entry-when-its-line-ends";

export const ADD_PROP_DOCUMENTATION = [
  "With `#add=after`, this template adds its entry when its line ends instead of when it starts. While the line is on screen the stream holds nothing for it, and the line shows wherever else an element is named for it, such as a reply strip. When the story moves on, the entry joins the stream holding the whole line as it was shown.",
  "Without `#add`, the entry is added when its line starts.",
  `[Streams](${STREAMS_GUIDE})`,
].join("\n\n");

export const ADD_VALUE_DOCUMENTATION = "The entry is added when its line ends.";

export type AddPropPlace = "stream" | "stream-template" | "cast-template" | "slot" | "outside" | "elsewhere";

const headedElement = (node: { name: string }): SyntaxNode | null =>
  node.name === "LuauSparkleElementContinuation"
    ? continuedElement(node as SyntaxNode)
    : (node as SyntaxNode);

const elementNodes = <T extends { name: string }>(stack: readonly T[]): T[] =>
  stack.filter((node) => node.name === "LuauSparkleElement" || node.name === "LuauSparkleElementContinuation");

export const innermostElement = (stack: readonly { name: string }[]): SyntaxNode | null => {
  const [own] = elementNodes(stack);
  return own ? headedElement(own) : null;
};

export const enclosingElementNames = (
  stack: readonly { name: string }[],
  read: (from: number, to: number) => string,
): string[] =>
  elementNodes(stack).map((node) => {
    const element = headedElement(node);
    const name = element ? sparkleElementParts(element).name : undefined;
    return name ? read(name.from, name.to).trim() : "";
  });

const outerIsStream = (name: string | undefined, program: SparkProgram | undefined): boolean => {
  const components = program?.sparkle?.components ?? {};
  const component = name !== undefined && Object.hasOwn(components, name) ? components[name] : undefined;
  return component !== undefined && outerElements(component, components).reached.some(isStream);
};

export const addPropPlace = (
  stack: readonly { name: string }[],
  read: (from: number, to: number) => string,
  program?: SparkProgram,
): AddPropPlace => {
  const [own, owner] = enclosingElementNames(stack, read);
  if (own === "stream" || outerIsStream(own, program)) {
    return "stream";
  }
  if (own !== TEMPLATE_TAG) {
    return own === undefined ? "outside" : own === "slot" ? "slot" : "elsewhere";
  }
  return owner === "stream" ? "stream-template" : owner === "cast" ? "cast-template" : "elsewhere";
};

const VALUE_AFTER_PROP = /#([A-Za-z_]+)\s*=\s*"?([A-Za-z]*)$/;

export const STREAM_BODIES = new Set(["LuauLayout", "LuauComponent"]);

const PROP_ATTRIBUTES: ReadonlySet<string> = new Set([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);

export const outsideString = (text: string) => (text.match(/"/g)?.length ?? 0) % 2 === 0;

const VALUE_AFTER_CURSOR = /^[A-Za-z]*/;

type ValueDocs = Readonly<Record<string, Readonly<Record<string, string>>>>;

const PLACE_VALUES: Readonly<Record<AddPropPlace, ValueDocs>> = {
  stream: { ...STREAM_PROP_VALUE_DOCS, swap: SWAP_VALUES },
  "stream-template": { add: { [ADD_AFTER]: ADD_VALUE_DOCUMENTATION }, swap: SWAP_VALUES },
  "cast-template": { swap: SWAP_VALUES },
  elsewhere: { swap: SWAP_VALUES },
  slot: {},
  outside: {},
};

export const getPropValueCompletions = (
  place: AddPropPlace,
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
  range: (from: number, to: number) => Range,
): CompletionItem[] => {
  const match = VALUE_AFTER_PROP.exec(lineBeforeCursor);
  const prop = match?.[1];
  const typed = match?.[2];
  const values = PLACE_VALUES[place];
  if (
    !match ||
    prop == null ||
    typed == null ||
    !Object.hasOwn(values, prop) ||
    !outsideString(lineBeforeCursor.slice(0, match.index))
  ) {
    return [];
  }
  const rest = VALUE_AFTER_CURSOR.exec(lineAfterCursor)![0];
  return Object.entries(values[prop]!)
    .filter(([value]) => value.startsWith(typed))
    .map(([value, documentation]) => ({
      label: value,
      kind: CompletionItemKind.EnumMember,
      labelDetails: { description: `#${prop}` },
      documentation: { kind: MarkupKind.Markdown, value: documentation },
      textEdit: { newText: value, range: range(cursor - typed.length, cursor + rest.length) },
    }));
};

export const propAttributeAt = (stack: readonly SyntaxNode[], offset: number): SyntaxNode | undefined => {
  const attribute = stack.find((node) => PROP_ATTRIBUTES.has(node.name));
  return attribute && offset < sparkleClosureAttributeEnd(attribute) ? attribute : undefined;
};

export const streamTemplatePropHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  prop: string,
  documentation: string,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const attribute = propAttributeAt(stack, offset);
  const name = attribute ? sparkleAttributeName(attribute) : undefined;
  if (
    !name ||
    !attribute ||
    !stack.some((node) => STREAM_BODIES.has(node.name)) ||
    document.read(name.from, name.to) !== prop
  ) {
    return null;
  }
  const place = addPropPlace(stack, (from, to) => document.read(from, to));
  const contents =
    place === "stream-template"
      ? { kind: MarkupKind.Markdown, value: documentation }
      : place === "cast-template"
        ? propOnCastTemplate(prop).message
        : propOutsideStreamTemplate(prop).message;
  return {
    contents,
    range: document.range(attribute.from, sparkleClosureAttributeEnd(attribute)),
  };
};

export const getAddPropHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null =>
  streamTemplatePropHover(document, tree, position, "add", ADD_PROP_DOCUMENTATION);
