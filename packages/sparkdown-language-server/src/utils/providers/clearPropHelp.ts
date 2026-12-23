import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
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
import { ADD_PROP_DOCUMENTATION, addPropPlace, STREAM_BODIES, type AddPropPlace } from "./addPropHelp";
import { FROM_PROP_DOCUMENTATION } from "./fromPropHelp";
import { SELECTABLE_PROPS } from "./selectorAttributeHelp";
import { STREAM_PROP_DOCS } from "./streamPropDocs";
import { STYLE_IMAGE_DOCUMENTATION, STYLE_IMAGE_SLICE_DOCUMENTATION } from "./styleImageHelp";

const PROPS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Structure.md#25-props";

export const CLEAR_PROP_DOCUMENTATION = [
  "With `#clear`, this element's content lasts as long as the line that put it there is on screen. The next line that writes to the element replaces its content, and the next line that does not empties it.",
  "Without `#clear`, the element keeps its content until something replaces it or the script hides it.",
  "A value in `{ }`, such as `#clear={flag}`, is read when each line shows: `true` empties the content at that line, and `false` or nil keeps it.",
  `[Props](${PROPS_GUIDE})`,
].join("\n\n");

const PROP_AFTER_HEAD = /[^\s{;]\s+#([A-Za-z0-9_-]*)$/;

const NAME_AFTER_CURSOR = /^[A-Za-z0-9_-]*/;

const VALUE_CONTEXT = /Closure|Interpolat|CallArguments|Parens|Expression|String/;

const VARIANTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Variants.md";

const VIEW_PROPS: { name: string; documentation: string; anyBody?: true; places?: readonly AddPropPlace[] }[] = [
  ...Object.entries(STREAM_PROP_DOCS).map(([name, documentation]) => ({
    name,
    documentation,
    anyBody: true as const,
    places: ["stream"] as const,
  })),
  {
    name: "clear",
    documentation: CLEAR_PROP_DOCUMENTATION,
    places: ["stream-template", "cast-template", "elsewhere"],
  },
  { name: "add", documentation: ADD_PROP_DOCUMENTATION, anyBody: true, places: ["stream-template"] },
  { name: "from", documentation: FROM_PROP_DOCUMENTATION, anyBody: true, places: ["stream-template"] },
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

const VIEW_PROP_NAMES = new Set(VIEW_PROPS.map((prop) => prop.name));

const ELEMENT_PROPS: readonly string[] = [
  ...new Set(
    [...Object.keys(STYLE_TRANSFORMERS), ...SELECTABLE_PROPS]
      .filter((name) => !name.startsWith("-"))
      .map((name) => name.replaceAll("-", "_")),
  ),
].filter((name) => !VIEW_PROP_NAMES.has(name));

export const getViewPropCompletions = (
  leftStack: { name: string }[],
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
  range: (from: number, to: number) => Range,
  place: AddPropPlace = "elsewhere",
): CompletionItem[] => {
  const typed = PROP_AFTER_HEAD.exec(lineBeforeCursor)?.[1];
  const inView = leftStack.some((node) => node.name === "LuauView");
  if (
    typed == null ||
    !leftStack.some((node) => STREAM_BODIES.has(node.name)) ||
    leftStack.some((node) => VALUE_CONTEXT.test(node.name))
  ) {
    return [];
  }
  const rest = NAME_AFTER_CURSOR.exec(lineAfterCursor)![0];
  const replaced = range(cursor - typed.length, cursor + rest.length);
  const viewProps: CompletionItem[] = VIEW_PROPS.filter(
    (prop) =>
      (prop.anyBody || inView) &&
      (!prop.places || prop.places.includes(place)) &&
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
  return [...viewProps, ...elementProps];
};

export const getClearPropHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const name = stack.find((node) => node.name === "StyleAttributeName");
  const attribute = stack.find((node) => node.name === "LuauSparklePropAttribute");
  if (!name || !attribute || document.read(name.from, name.to) !== "clear") {
    return null;
  }
  const onStream =
    addPropPlace(stack, (from, to) => document.read(from, to)) === "stream" &&
    stack.some((node) => STREAM_BODIES.has(node.name));
  if (!onStream && !stack.some((node) => node.name === "LuauView")) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: onStream ? STREAM_PROP_DOCS.clear : CLEAR_PROP_DOCUMENTATION },
    range: document.range(attribute.from, name.to),
  };
};
