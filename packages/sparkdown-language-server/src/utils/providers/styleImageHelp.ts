import { readStylePictureProps, STYLE_PICTURE_HOSTS, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { configKindAt } from "@impower/sparkdown/src/compiler/syntax";
import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower";
import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { configCursorAt, configDefineKeyAt, valueSpacing } from "./configCursor";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";

const STYLE_PROPS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/StyleProps.md#image";

const styleImageDocumentation = (example: string, none: string) =>
  [
    `\`image\` sets the picture this element's \`image\` shows, written as a script line writes it: a picture's name, then a colon and an option for each thing to set (\`${example}\`), a named look, or \`${none}\`.`,
    "The last block that holds wins. A change to other options of the same picture plays the change morphs that fit, a change to a different picture replaces it at once, and a picture that appears shows its state with no motion. A script line's picture in the element stays until the style next writes.",
    `[The \`image\` property](${STYLE_PROPS_GUIDE})`,
  ].join("\n\n");

export const STYLE_IMAGE_DOCUMENTATION = styleImageDocumentation("ui_box:shape.action", "none");

const DEFINE_STYLE_IMAGE_DOCUMENTATION = styleImageDocumentation('"ui_box:shape.action"', '"none"');

export const DEFINE_STYLE_IMAGE_COMPLETION_DOCUMENTATION = { kind: MarkupKind.Markdown, value: DEFINE_STYLE_IMAGE_DOCUMENTATION };

const styleImageSliceDocumentation = (
  example: string,
  percentExample: string,
  none: string,
  inlineNote = "",
) =>
  [
    `\`image_slice\` 9-slices the picture drawn in this element's \`image\` slot so borders and corners do not stretch when the box changes size. Write \`${none}\` or 1 to 4 space-separated non-negative values (\`top [right [bottom [left]]]\`) as unitless numbers (\`viewBox\` units for SVGs, intrinsic pixels for raster images) or percentages — e.g. \`${example}\` or \`${percentExample}\`.${inlineNote}`,
    "Vector SVGs remap vertices and control points in `viewBox` space (preserving straight diagonals, uniform stroke widths, and morphs); raster images draw 9 quads. Applies only to the element's `image` slot, not `background_image`, and does not inherit into nested descendants.",
    `[Slicing an image](${STYLE_PROPS_GUIDE})`,
  ].join("\n\n");

export const STYLE_IMAGE_SLICE_DOCUMENTATION = styleImageSliceDocumentation(
  '"13.5 0 6.5 0"',
  '"30% 0 15% 0"',
  "none",
  " Quote multi-value inline shorthands (e.g. `#image_slice=\"13.5 0 6.5 0\"`); single values like `#image_slice=24` or `#image_slice=none` need no quotes.",
);

const DEFINE_STYLE_IMAGE_SLICE_DOCUMENTATION = styleImageSliceDocumentation('"13.5 0 6.5 0"', '"30% 0 15% 0"', '"none"');

export const DEFINE_STYLE_IMAGE_SLICE_COMPLETION_DOCUMENTATION = { kind: MarkupKind.Markdown, value: DEFINE_STYLE_IMAGE_SLICE_DOCUMENTATION };

const KEY_NODES = new Set(["BuiltinComponentName", "StyleAttributeName"]);

const HOSTS = STYLE_PICTURE_HOSTS;

const INLINE_PROP_HOSTS = new Set([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);

export const getStyleImageHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const host = stack.find((node) => HOSTS.has(node.name) || INLINE_PROP_HOSTS.has(node.name));
  if (!host) {
    return null;
  }
  const read = (from: number, to: number) => document.read(from, to);
  if (host.name === "LuauDefine") {
    const cursor = configCursorAt(tree, offset, read);
    const key = cursor?.reading.kind === "style" ? configDefineKeyAt(cursor, offset, read) : null;
    if (!key) {
      return null;
    }
    const propName = getSparklePropertyName(key.field.key);
    if (propName === "image") {
      return {
        contents: { kind: MarkupKind.Markdown, value: DEFINE_STYLE_IMAGE_DOCUMENTATION },
        range: document.range(key.from, key.to),
      };
    }
    if (propName === "image-slice") {
      return {
        contents: { kind: MarkupKind.Markdown, value: DEFINE_STYLE_IMAGE_SLICE_DOCUMENTATION },
        range: document.range(key.from, key.to),
      };
    }
    return null;
  }
  const keyNode = stack.find((node) => KEY_NODES.has(node.name));
  if (keyNode && INLINE_PROP_HOSTS.has(host.name)) {
    const propName = getSparklePropertyName(read(keyNode.from, keyNode.to).trim().replace(/^#/, ""));
    if (propName === "image-slice") {
      return {
        contents: { kind: MarkupKind.Markdown, value: STYLE_IMAGE_SLICE_DOCUMENTATION },
        range: document.range(keyNode.from, keyNode.to),
      };
    }
  }
  const prop = readStylePictureProps(host.node, read).find(
    (candidate) => candidate.key.from <= offset && offset <= candidate.key.to,
  );
  if (prop?.property !== "image" || !keyNode) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: STYLE_IMAGE_DOCUMENTATION },
    range: document.range(prop.key.from, prop.key.to),
  };
};

const VALUE_BEFORE = /(?:^|[\s{;,])(#?)image\s*=\s*(["']?)((?:[^\s"'{};=:]+|\s*:\s*)*)$/;

const OPTION_COLON = /\s*:\s*/g;

const NAME_WITH_OPTIONS = /^([\p{L}_][\p{L}\p{N}_]*(?:@[\p{L}\p{N}_]+)*)((?::[\p{L}\p{N}_.-]*)+)$/u;

export interface StylePictureTyping {
  inline: boolean;
  typed: string;
  start: number;
  quote?: "none" | "open" | "closed";
  mark?: string;
  rest?: number;
  spacing?: string;
}

export const stylePictureTypingAt = (
  leftStack: readonly SyntaxNode[],
  lineBeforeCursor: string,
  cursor: number,
  read: (from: number, to: number) => string,
): StylePictureTyping | undefined => {
  if (leftStack.some((node) => node.name === "LuauDefine")) return undefined;
  const match = VALUE_BEFORE.exec(lineBeforeCursor);
  if (!match) {
    return undefined;
  }
  const inline = match[1] === "#";
  const inside = inline
    ? leftStack.some((node) => node.name === "LuauLayout" || node.name === "LuauScreen" || node.name === "LuauComponent")
    : configKindAt(leftStack, read) === "style";
  if (!inside || leftStack.some((node) => /Closure|Interpolat|CallArguments/.test(node.name))) {
    return undefined;
  }
  const typed = match[3]!;
  return { inline, typed, start: cursor - typed.length };
};

export const stylePictureTypingInDefine = (
  value: ConfigDefineValueAt,
  kind: string,
  cursor: number,
  read: (from: number, to: number) => string,
): StylePictureTyping | undefined => {
  if (kind !== "style" || value.key !== "image") return undefined;
  return {
    inline: false,
    typed: read(value.typedFrom, cursor),
    start: value.typedFrom,
    quote: !value.quote ? "none" : value.closed ? "closed" : "open",
    mark: value.quote ?? '"',
    rest: value.restTo - cursor,
    spacing: valueSpacing(value, value.typedFrom, read),
  };
};

export interface PictureAttributeRequest {
  name: string;
  current: string;
  written: string[];
  start: number;
}

export const pictureAttributeRequest = (typing: StylePictureTyping): PictureAttributeRequest | undefined => {
  const match = NAME_WITH_OPTIONS.exec(typing.typed.replace(OPTION_COLON, ":"));
  if (!match) {
    return undefined;
  }
  const options = match[2]!.split(":").slice(1);
  const current = options.at(-1) ?? "";
  return {
    name: match[1]!,
    current,
    written: options.slice(0, -1).filter(Boolean),
    start: typing.start + typing.typed.length - current.length,
  };
};

export const getStylePictureNameCompletions = (
  program: SparkProgram | undefined,
  typing: StylePictureTyping,
  range: (from: number, to: number) => Range,
  cursor: number,
): CompletionItem[] => {
  const items = new Map<string, CompletionItem>();
  const edit = range(typing.start, cursor + (typing.rest ?? 0));
  const add = (label: string, description: string, kind: CompletionItemKind, sortText: string) => {
    if (!items.has(label)) {
      const mark = typing.mark ?? '"';
      const newText = typing.quote === "none" ? `${typing.spacing ?? ""}${mark}${label}${mark}` : typing.quote === "open" ? `${label}${mark}` : label;
      items.set(label, { label, kind, labelDetails: { description }, sortText, textEdit: { newText, range: edit } });
    }
  };
  for (const [type, description] of [
    ["layeredimage", "picture"],
    ["image", "picture"],
  ] as const) {
    for (const name of Object.keys(program?.context?.[type] ?? {})) {
      if (!name.startsWith("$")) {
        add(name, description, CompletionItemKind.File, `0${name}`);
      }
    }
  }
  for (const name of Object.keys(program?.context?.["filteredimage"] ?? {})) {
    if (!name.startsWith("$") && !items.has(name)) {
      add(name, "named look", CompletionItemKind.Value, `1${name}`);
    }
  }
  add("none", "no picture", CompletionItemKind.Keyword, "2none");
  return [...items.values()];
};
