import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { configKindAt, isLayoutCode } from "@impower/sparkdown/src/compiler/syntax";
import { type ConfigBodyCursor, configCursorAt, configDefineKeyAt } from "./configCursor";
import { readDefineValue } from "./defineValueAt";
import { type SparkleAttributeTyping } from "./sparkleAttributeHelp";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";
import { getCssEquivalent } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { getCssPropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssPropertyName";
import { getThemeVariableName } from "../../../../sparkle-style-transformer/src/utils/themeVariableName";

const CUSTOM_PROPERTIES_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/StyleProps.md#custom-properties";

const PREFIX = "__";

const AUTHORED_NAME = /^[\p{L}\p{N}_]+$/u;

const NAME_CHARS = /^[\p{L}\p{N}_-]*/u;

const KEY_BEFORE = /(?:^|[{;])\s*(_[\p{L}\p{N}_]*)$/u;

const DEFINE_KEY = /^(_[\p{L}\p{N}_]*)$/u;

const VAR_BEFORE = /\bvar\(\s*(_[\p{L}\p{N}_]*)?$/u;

const insideQuotes = (text: string) => {
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === "\\") {
        i += 1;
      } else if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    }
  }
  return quote !== "";
};

const VAR_NAMES = /\bvar\(\s*(__[\p{L}\p{N}_-]*)(?=\s*(?:[,)]|$))/gu;

const SPARKLE_BODIES = new Set(["LuauLayout", "LuauScreen", "LuauComponent"]);

const VALUE_HOST_KINDS: ReadonlySet<string> = new Set(["style", "theme", "animation"]);

type Read = (from: number, to: number) => string;

const PROP_VALUES = new Set(["LuauSparklePropAttribute", "LuauSparklePropClosure"]);

const NAMED_PROPS = new Set(["LuauSparklePropAttribute", "LuauSparklePropClosureAttribute"]);

const valueHost = (stack: readonly SyntaxNode[], read: Read) =>
  stack.some((node) => PROP_VALUES.has(node.name)) || VALUE_HOST_KINDS.has(configKindAt(stack, read) ?? "");

const inDefine = (stack: readonly SyntaxNode[]) => stack.some((node) => node.name === "LuauDefine");

const ENGINE_THEME_KINDS: { kind: string; contexts: string[]; value: (entry: any) => unknown }[] = [
  { kind: "color", contexts: ["color"], value: (entry) => entry?.value },
  { kind: "font", contexts: ["font"], value: (entry) => entry?.font_family },
  { kind: "image", contexts: ["image", "layeredimage"], value: (entry) => entry?.src },
  { kind: "ease", contexts: ["ease"], value: () => undefined },
  { kind: "animation", contexts: ["animation"], value: () => undefined },
];

interface ThemeEntry {
  kind: string;
  name: string;
  value?: string;
  theme?: string;
}

interface CustomPropertyNames {
  theme: Map<string, ThemeEntry>;
  project: Map<string, Set<string>>;
}

const authored = (name: string) => name.replaceAll("-", "_");

const authoredVariable = (variable: string) => `${PREFIX}${authored(variable.replace(/^--/, ""))}`;

const NO_THEME: ReadonlySet<string> = new Set();

const addThemeStructEntries = (
  theme: Map<string, ThemeEntry>,
  themeStructName: string,
  table: Record<string, unknown>,
  path: string[],
) => {
  for (const [key, value] of Object.entries(table)) {
    if (key.startsWith("$") || key.startsWith(PREFIX)) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      addThemeStructEntries(theme, themeStructName, value as Record<string, unknown>, [...path, key]);
      continue;
    }
    for (const [property, cssValue] of getCssEquivalent(key, value, NO_THEME)) {
      const [kind, ...names] = [...path, property];
      const label = authoredVariable(names.length > 0 ? getThemeVariableName(kind!, names.join("-")) : `--theme-${kind}`);
      if (AUTHORED_NAME.test(label) && !theme.has(label)) {
        theme.set(label, { kind: kind!, name: authored(names.join("-")), value: cssValue, theme: themeStructName });
      }
    }
  }
};

const addDeclared = (project: Map<string, Set<string>>, written: string, where: string) => {
  const name = authored(written);
  if (!name.startsWith(PREFIX) || name.length <= PREFIX.length || !AUTHORED_NAME.test(name)) {
    return;
  }
  const places = project.get(name) ?? new Set<string>();
  places.add(where);
  project.set(name, places);
};

const addStyleKeys = (project: Map<string, Set<string>>, table: unknown, where: string) => {
  if (!table || typeof table !== "object") {
    return;
  }
  for (const [key, value] of Object.entries(table)) {
    addDeclared(project, key, where);
    addStyleKeys(project, value, where);
  }
};

const addElementProps = (project: Map<string, Set<string>>, node: unknown, where: string) => {
  if (!node || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      addElementProps(project, child, where);
    }
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "props" && value && typeof value === "object") {
      for (const name of Object.keys(value)) {
        addDeclared(project, name, where);
      }
    } else {
      addElementProps(project, value, where);
    }
  }
};

const getCustomPropertyNames = (program: SparkProgram | undefined): CustomPropertyNames => {
  const theme = new Map<string, ThemeEntry>();
  const project = new Map<string, Set<string>>();
  const context = program?.context as Record<string, Record<string, any>> | undefined;
  for (const { kind, contexts, value } of ENGINE_THEME_KINDS) {
    for (const type of contexts) {
      for (const [name, entry] of Object.entries(context?.[type] ?? {})) {
        const label = authoredVariable(getThemeVariableName(kind, name));
        if (name.startsWith("$") || !AUTHORED_NAME.test(label) || theme.has(label)) {
          continue;
        }
        const written = value(entry);
        theme.set(label, { kind, name: authored(name), ...(typeof written === "string" && written ? { value: written } : {}) });
      }
    }
  }
  for (const [name, struct] of Object.entries(context?.["theme"] ?? {})) {
    if (!name.startsWith("$") && struct && typeof struct === "object") {
      addThemeStructEntries(theme, name, struct, []);
    }
  }
  for (const [name, style] of Object.entries(context?.["style"] ?? {})) {
    if (!name.startsWith("$")) {
      addStyleKeys(project, style, `style \`${name}\``);
    }
  }
  const sparkle = program?.sparkle;
  for (const [kind, bodies] of [
    ["layout", sparkle?.layouts],
    ["screen", sparkle?.screens],
    ["component", sparkle?.components],
  ] as const) {
    for (const [name, body] of Object.entries(bodies ?? {})) {
      addElementProps(project, body, `${kind} \`${name}\``);
    }
  }
  for (const label of theme.keys()) {
    project.delete(label);
  }
  return { theme, project };
};

type Typing = { typed: string; start: number };

export const customPropertyTypingAt = (
  leftStack: readonly SyntaxNode[],
  lineBeforeCursor: string,
  cursor: number,
  read: Read,
  attribute: SparkleAttributeTyping | undefined,
  defineCursor?: ConfigBodyCursor | null,
): Typing | undefined => {
  if (leftStack.some((node) => node.name.includes("Comment"))) {
    return undefined;
  }
  const at = (typed: string) => ({ typed, start: cursor - typed.length });
  if (inDefine(leftStack)) {
    if (!defineCursor) return undefined;
    const value = defineCursor.value;
    if (value) {
      const variable = value.quote ? VAR_BEFORE.exec(read(value.typedFrom, cursor)) : null;
      return variable && VALUE_HOST_KINDS.has(defineCursor.reading.kind) ? at(variable[1] ?? "") : undefined;
    }
    const key = DEFINE_KEY.exec(defineCursor.entryText);
    return key && defineCursor.reading.kind === "style" ? at(key[1]!) : undefined;
  }
  const variable = VAR_BEFORE.exec(lineBeforeCursor);
  if (variable && valueHost(leftStack, read) && !leftStack.some((node) => isLayoutCode(node.name))) {
    return at(variable[1] ?? "");
  }
  if (attribute?.sigil === "#" && attribute.typed.startsWith("_")) {
    return at(attribute.typed);
  }
  const key = KEY_BEFORE.exec(lineBeforeCursor);
  if (key && configKindAt(leftStack, read) === "style" && !insideQuotes(lineBeforeCursor.slice(0, key.index))) {
    return at(key[1]!);
  }
  return undefined;
};

const themeDocumentation = (label: string, entry: ThemeEntry) =>
  [
    `**theme ${entry.kind}** \`${entry.name || entry.kind}\`${entry.value != null ? `: \`${entry.value}\`` : ""}`,
    `\`${label}\` is the theme's ${entry.kind} ${entry.name ? `\`${entry.name}\`` : "entry"}${entry.theme ? ` in theme \`${entry.theme}\`` : ""}, the CSS variable \`${getCssPropertyName(label)}\`. Read it with \`var(${label})\`; setting it on an element replaces it for that element and the elements inside it.`,
    `[Custom properties](${CUSTOM_PROPERTIES_GUIDE})`,
  ].join("\n\n");

const projectDocumentation = (label: string, places: Set<string> | undefined) =>
  [
    `**custom property** \`${label}\``,
    `\`${label}\` is the CSS variable \`${getCssPropertyName(label)}\`.${places?.size ? ` Set in ${[...places].join(", ")}.` : ""} Read it with \`var(${label})\`.`,
    `[Custom properties](${CUSTOM_PROPERTIES_GUIDE})`,
  ].join("\n\n");

export const getCustomPropertyCompletions = (
  program: SparkProgram | undefined,
  typing: Typing,
  lineAfterCursor: string,
  range: (from: number, to: number) => Range,
): CompletionItem[] => {
  const { theme, project } = getCustomPropertyNames(program);
  const rest = NAME_CHARS.exec(lineAfterCursor)![0];
  const edit = range(typing.start, typing.start + typing.typed.length + rest.length);
  const item = (label: string, description: string, value: string, sortText: string): CompletionItem => ({
    label,
    kind: CompletionItemKind.Variable,
    labelDetails: { description },
    documentation: { kind: MarkupKind.Markdown, value },
    textEdit: { newText: label, range: edit },
    filterText: label,
    sortText,
  });
  const items: CompletionItem[] = [];
  const { typed } = typing;
  for (const [label, places] of [...project].sort(([a], [b]) => a.localeCompare(b))) {
    if (label.startsWith(typed)) {
      items.push(item(label, "custom property", projectDocumentation(label, places), `0${label}`));
    }
  }
  for (const [label, entry] of [...theme].sort(([a], [b]) => a.localeCompare(b))) {
    if (label.startsWith(typed)) {
      items.push(item(label, `theme ${entry.kind}`, themeDocumentation(label, entry), `1${label}`));
    }
  }
  return items;
};

const NAME_HOSTS: Partial<Record<SparkdownNodeName, (stack: readonly SyntaxNode[]) => boolean>> = {
  StyleAttributeName: (stack) =>
    stack.some((node) => NAMED_PROPS.has(node.name)) && stack.some((node) => SPARKLE_BODIES.has(node.name)),
};

export const customPropertyText = (written: string, program: SparkProgram | undefined): string | undefined => {
  const label = authored(written);
  if (!label.startsWith(PREFIX) || label.length <= PREFIX.length) {
    return undefined;
  }
  const { theme, project } = getCustomPropertyNames(program);
  const entry = theme.get(label);
  return entry ? themeDocumentation(label, entry) : projectDocumentation(label, project.get(label));
};

export const getCustomPropertyHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  if (stack.some((node) => node.name.includes("Comment"))) {
    return null;
  }
  let span: { from: number; to: number } | undefined;
  const read: Read = (from, to) => document.read(from, to);
  const nameNode = stack.find((node) => Object.hasOwn(NAME_HOSTS, node.name));
  if (inDefine(stack)) {
    const cursor = configCursorAt(tree, offset, read);
    const key = cursor?.reading.kind === "style" ? configDefineKeyAt(cursor, offset, read) : null;
    const value =
      cursor?.value && VALUE_HOST_KINDS.has(cursor.reading.kind)
        ? readDefineValue(tree, offset, cursor.value, read).value
        : null;
    if (key?.field.key.startsWith(PREFIX)) {
      span = { from: key.from, to: key.to };
    } else if (value?.quote) {
      for (const match of read(value.from, value.to).matchAll(VAR_NAMES)) {
        const from = value.from + match.index! + match[0].length - match[1]!.length;
        const to = from + match[1]!.length;
        if (offset >= from && offset <= to) span = { from, to };
      }
    }
  } else if (nameNode && NAME_HOSTS[nameNode.name]!(stack) && document.read(nameNode.from, nameNode.to).startsWith(PREFIX)) {
    span = { from: nameNode.from, to: nameNode.to };
  } else if (valueHost(stack, read)) {
    const lineStart = document.offsetAt({ line: position.line, character: 0 });
    const line = document.getLineText(position.line);
    for (const match of line.matchAll(VAR_NAMES)) {
      const from = lineStart + match.index! + match[0].length - match[1]!.length;
      const to = from + match[1]!.length;
      if (offset >= from && offset <= to) {
        span = { from, to };
      }
    }
  }
  if (!span) {
    return null;
  }
  const value = customPropertyText(document.read(span.from, span.to), program);
  return value ? { contents: { kind: MarkupKind.Markdown, value }, range: document.range(span.from, span.to) } : null;
};
