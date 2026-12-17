import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { readStylePictureProps, STYLE_PICTURE_HOSTS } from "@impower/sparkdown/src/compiler/utils/stylePictureProp";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { configKindAt } from "@impower/sparkdown/src/compiler/utils/defineParts";
import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower/lowerers/configDefineReading";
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

const KEY_NODES = new Set(["BuiltinComponentName", "StylingDeclarationScalarPropertyName", "DeclarationScalarPropertyKey", "StyleAttributeName"]);

const HOSTS = STYLE_PICTURE_HOSTS;

export const getStyleImageHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const host = stack.find((node) => HOSTS.has(node.name));
  if (!host) {
    return null;
  }
  const read = (from: number, to: number) => document.read(from, to);
  if (host.name === "LuauDefine") {
    const cursor = configCursorAt(tree, offset, read);
    const key = cursor?.reading.kind === "style" ? configDefineKeyAt(cursor, offset, read) : null;
    if (!key || getSparklePropertyName(key.field.key) !== "image") {
      return null;
    }
    return {
      contents: { kind: MarkupKind.Markdown, value: DEFINE_STYLE_IMAGE_DOCUMENTATION },
      range: document.range(key.from, key.to),
    };
  }
  const prop = readStylePictureProps(host.node, read).find(
    (candidate) => candidate.key.from <= offset && offset <= candidate.key.to,
  );
  if (prop?.property !== "image" || !stack.some((node) => KEY_NODES.has(node.name))) {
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
    ["layered_image", "picture"],
    ["image", "picture"],
  ] as const) {
    for (const name of Object.keys(program?.context?.[type] ?? {})) {
      if (!name.startsWith("$")) {
        add(name, description, CompletionItemKind.File, `0${name}`);
      }
    }
  }
  for (const name of Object.keys(program?.context?.["filtered_image"] ?? {})) {
    if (!name.startsWith("$") && !items.has(name)) {
      add(name, "named look", CompletionItemKind.Value, `1${name}`);
    }
  }
  add("none", "no picture", CompletionItemKind.Keyword, "2none");
  return [...items.values()];
};
