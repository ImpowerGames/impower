import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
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
import { STYLE_TRANSFORMERS } from "../../../../sparkle-style-transformer/src/constants/STYLE_TRANSFORMERS";
import { ADD_PROP_DOCUMENTATION, addPropPlace, propAttributeAt, STREAM_BODIES, type AddPropPlace } from "./addPropHelp";
import { KIND_PROP_DOCUMENTATION } from "./contentHelp";
import { FROM_PROP_DOCUMENTATION } from "./fromPropHelp";
import { SELECTABLE_PROPS } from "./selectorAttributeHelp";
import { type SparkleAttributeTyping } from "./sparkleAttributeHelp";
import { STREAM_PROP_DOCS } from "./streamPropDocs";
import { SWAP_PROP_DOCUMENTATION } from "./swapPropHelp";
import { STYLE_IMAGE_DOCUMENTATION, STYLE_IMAGE_SLICE_DOCUMENTATION } from "./styleImageHelp";

const PROPS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Structure.md#25-props";

export const CLEAR_PROP_DOCUMENTATION = [
  "With `#clear`, this element's content lasts as long as the line that put it there is on screen. The next line that writes to the element replaces its content, and the next line that does not empties it.",
  "Without `#clear`, the element keeps its content until something replaces it or the script hides it.",
  "A value in `{ }`, such as `#clear={flag}`, is read when each line shows: `true` empties the content at that line, and `false` or nil keeps it.",
  `[Props](${PROPS_GUIDE})`,
].join("\n\n");

const VARIANTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Variants.md";

interface LayoutProp {
  name: string;
  documentation: string;
  anyBody?: true;
  places?: readonly AddPropPlace[];
  ofKind?: true;
}

const LAYOUT_PROPS: LayoutProp[] = [
  ...Object.entries(STREAM_PROP_DOCS).map(([name, documentation]) => ({
    name,
    documentation,
    anyBody: true as const,
    places: ["stream"] as const,
  })),
  {
    name: "clear",
    documentation: CLEAR_PROP_DOCUMENTATION,
    anyBody: true,
    places: ["stream-template", "cast-template", "slot", "outside", "elsewhere"],
  },
  { name: "add", documentation: ADD_PROP_DOCUMENTATION, anyBody: true, places: ["stream-template"] },
  { name: "from", documentation: FROM_PROP_DOCUMENTATION, anyBody: true, places: ["stream-template"] },
  { name: "kind", documentation: KIND_PROP_DOCUMENTATION, anyBody: true, ofKind: true },
  {
    name: "swap",
    documentation: SWAP_PROP_DOCUMENTATION,
    anyBody: true,
    places: ["stream", "stream-template", "cast-template", "outside", "elsewhere"],
  },
  {
    name: "variant",
    documentation: [
      "`#variant=NAME` limits this element to lines labelled `NAME` in their cue's brackets, as `BUNNY [NAME]:` is labelled `NAME`. On a stream's `template` it chooses the lines that template takes; on an element inside a template it limits nothing.",
      `[Variants](${VARIANTS_GUIDE})`,
    ].join("\n\n"),
  },
  {
    name: "speaker",
    documentation: [
      "`#speaker=NAME` limits this element to lines the character defined as `NAME` speaks. On a stream's `template` it chooses the lines that template takes, and on a cast's `template` it makes that character's entry; on an element inside a template it limits nothing.",
      `[Variants](${VARIANTS_GUIDE})`,
    ].join("\n\n"),
  },
  { name: "image", documentation: STYLE_IMAGE_DOCUMENTATION, anyBody: true },
  { name: "image_slice", documentation: STYLE_IMAGE_SLICE_DOCUMENTATION, anyBody: true },
];

const LAYOUT_PROP_NAMES = new Set(LAYOUT_PROPS.map((prop) => prop.name));

const ELEMENT_PROPS: readonly string[] = [
  ...new Set(
    [...Object.keys(STYLE_TRANSFORMERS), ...SELECTABLE_PROPS]
      .filter((name) => !name.startsWith("-"))
      .map((name) => name.replaceAll("-", "_")),
  ),
].filter((name) => !LAYOUT_PROP_NAMES.has(name));

export const getLayoutPropCompletions = (
  typing: SparkleAttributeTyping,
  range: (from: number, to: number) => Range,
  place: AddPropPlace = "elsewhere",
  takesKind = false,
): CompletionItem[] => {
  const { typed, inLayout } = typing;
  const replaced = range(typing.from, typing.to);
  const layoutProps: CompletionItem[] = LAYOUT_PROPS.filter(
    (prop) =>
      (prop.anyBody || inLayout) &&
      (!prop.places || prop.places.includes(place)) &&
      (!prop.ofKind || takesKind) &&
      prop.name.startsWith(typed),
  ).map((prop) => ({
    label: prop.name,
    kind: CompletionItemKind.Property,
    labelDetails: { description: "prop" },
    documentation: { kind: MarkupKind.Markdown, value: prop.documentation },
    textEdit: { newText: prop.name, range: replaced },
  }));
  const elementProps: CompletionItem[] = ELEMENT_PROPS.filter((name) => name.startsWith(typed)).map((name) => ({
    label: name,
    kind: CompletionItemKind.Property,
    labelDetails: { description: "prop" },
    textEdit: { newText: name, range: replaced },
  }));
  return [...layoutProps, ...elementProps];
};

export const getClearPropHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program?: SparkProgram,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const name = stack.find((node) => node.name === "StyleAttributeName");
  const attribute = propAttributeAt(stack, offset);
  if (!name || !attribute || document.read(name.from, name.to) !== "clear") {
    return null;
  }
  if (!stack.some((node) => STREAM_BODIES.has(node.name))) {
    return null;
  }
  const onStream = addPropPlace(stack, (from, to) => document.read(from, to), program) === "stream";
  return {
    contents: { kind: MarkupKind.Markdown, value: onStream ? STREAM_PROP_DOCS.clear : CLEAR_PROP_DOCUMENTATION },
    range: document.range(attribute.from, name.to),
  };
};
