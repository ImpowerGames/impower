import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  CONTENT_TAG,
  isKindName,
  KIND_PROP,
  layoutKinds,
  NOT_LINE_KINDS,
  outerElements,
  sparkleAttributeName,
  sparkleClosureAttributeEnd,
  takesKindProp,
  TEMPLATE_TAG,
} from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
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
import type { AnnotatedScript } from "../annotations/getDeclarationScopes";
import { enclosingElementNames, outsideString, propAttributeAt, STREAM_BODIES } from "./addPropHelp";

const CONTENT_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Layouts.md#where-a-lines-text-goes-content";

const GUIDE_LINK = `[Where a line's text goes](${CONTENT_GUIDE})`;

export const CONTENT_ELEMENT_DESCRIPTION = [
  "Marks where a line's text is written, as in `content { text }`. It takes the lines of the kind its own `#kind` names, or else the `#kind` of the `template` it is in, or else the kind its layout is named after: in `layout note`, it takes the lines written with `@note:`.",
  "The words go into the `text` directly inside it. Classes on a `content` are only for its style.",
  GUIDE_LINK,
].join("\n\n");

export const KIND_PROP_DOCUMENTATION = [
  "`#kind=NAME` says which kind of line this `content` or this stream's `template` takes: `dialogue`, `action`, `title`, `heading`, `transitional`, or a name of your own that lines are written to with `@NAME:`. On a cast's `template`, it only names the kind for a `content` inside that writes none.",
  "Without `#kind`, a `content` takes the kind of the `template` it is in, or else the kind its layout is named after. On any other element, `#kind` has no effect.",
  GUIDE_LINK,
].join("\n\n");

const LINE_KINDS: ReadonlyMap<string, string> = new Map([
  ["dialogue", "Lines a character speaks."],
  ["action", "Lines of action."],
  ["title", "Titles, written with `^:`."],
  ["heading", "Scene headings, written with `$:`."],
  ["transitional", "Transitions, written with `%:`."],
]);

export const contentElementCompletion = (): CompletionItem => ({
  label: CONTENT_TAG,
  insertText: `${CONTENT_TAG} {\n\ttext\n}`,
  insertTextFormat: InsertTextFormat.Snippet,
  kind: CompletionItemKind.Keyword,
  labelDetails: { description: "a line's text" },
  documentation: { kind: MarkupKind.Markdown, value: CONTENT_ELEMENT_DESCRIPTION },
});

export const takesKindAt = (
  stack: readonly { name: string }[],
  read: (from: number, to: number) => string,
  program: SparkProgram | undefined,
): boolean => {
  const [own = "", owner] = enclosingElementNames(stack, read);
  const components = program?.sparkle?.components ?? {};
  const component = Object.hasOwn(components, own) ? components[own] : undefined;
  return (
    own === CONTENT_TAG ||
    (own === TEMPLATE_TAG && owner !== "cast") ||
    (component !== undefined && outerElements(component, components).reached.some(takesKindProp))
  );
};

const WRITTEN_KIND = /^#kind\s*=\s*"?([\p{L}\p{N}_-]+)"?\s*$/u;

export interface KindCursor {
  uri: string;
  offset: number;
}

const writtenKinds = (scripts: ReadonlyMap<string, AnnotatedScript>, cursor: KindCursor | undefined): Set<string> => {
  const kinds = new Set<string>();
  for (const [uri, script] of scripts) {
    script.tree?.iterate({
      enter: ({ name, from, to }) => {
        if (name === "WriteTarget") {
          kinds.add(script.read(from, to).trim());
        } else if (name === "LuauSparklePropAttribute" && !(uri === cursor?.uri && from < cursor.offset && cursor.offset <= to)) {
          const kind = WRITTEN_KIND.exec(script.read(from, to))?.[1];
          if (kind) {
            kinds.add(kind);
          }
        }
      },
    });
  }
  return kinds;
};

export const kindCompletions = (
  program: SparkProgram | undefined,
  scripts: ReadonlyMap<string, AnnotatedScript>,
  cursor?: KindCursor,
): CompletionItem[] => {
  const sparkle = program?.sparkle;
  const own = [
    ...Object.keys(sparkle?.layouts ?? {}).filter((layout) => layoutKinds(sparkle, layout).has(layout)),
    ...writtenKinds(scripts, cursor),
  ].filter((kind) => isKindName(kind) && !LINE_KINDS.has(kind) && !NOT_LINE_KINDS.has(kind));
  return [
    ...LINE_KINDS,
    ...[...new Set(own)].sort().map((kind) => [kind, `Lines written with \`@${kind}:\`.`] as const),
  ].map(([label, value]) => ({
    label,
    kind: CompletionItemKind.EnumMember,
    labelDetails: { description: `#${KIND_PROP}` },
    documentation: { kind: MarkupKind.Markdown, value },
  }));
};

const VALUE_AFTER_PROP = /#kind\s*=\s*"?([\p{L}\p{N}_-]*)$/u;

const VALUE_AFTER_CURSOR = /^[\p{L}\p{N}_-]*/u;

export const getKindValueCompletions = (
  takesKind: () => boolean,
  kinds: () => CompletionItem[],
  lineBeforeCursor: string,
  lineAfterCursor: string,
  cursor: number,
  range: (from: number, to: number) => Range,
): CompletionItem[] => {
  const match = VALUE_AFTER_PROP.exec(lineBeforeCursor);
  if (!match || !outsideString(lineBeforeCursor.slice(0, match.index)) || !takesKind()) {
    return [];
  }
  const typed = match[1]!;
  const rest = VALUE_AFTER_CURSOR.exec(lineAfterCursor)![0];
  return kinds()
    .filter(({ label }) => label.startsWith(typed))
    .map((item) => ({
      ...item,
      textEdit: { newText: item.label, range: range(cursor - typed.length, cursor + rest.length) },
    }));
};

export const getKindPropHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const attribute = propAttributeAt(stack, offset);
  const name = attribute ? sparkleAttributeName(attribute) : undefined;
  if (
    !attribute ||
    !name ||
    document.read(name.from, name.to) !== KIND_PROP ||
    !stack.some((node) => STREAM_BODIES.has(node.name))
  ) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: KIND_PROP_DOCUMENTATION },
    range: document.range(attribute.from, sparkleClosureAttributeEnd(attribute)),
  };
};
