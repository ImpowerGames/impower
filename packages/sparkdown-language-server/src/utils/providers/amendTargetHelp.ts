import {
  AMEND_KEYWORDS,
  amendKeywordNode,
  amendRejection,
  flowBlockHolding,
  getContextEntry,
  isConfigDefineKind,
  isTreeEntry,
  KIND_DEFAULTS,
  luauKeyText,
  luauNumberText,
  namesRootStyle,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
  quoteScriptString,
  statementHolding,
} from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isChangeMorph, MORPH_EXCLUDED_TIMING } from "@impower/sparkdown/src/compiler/morph";
import { type SparkdownNodeName, type SparkProgram, type TextEffectKeyframe } from "@impower/sparkdown/src/compiler/types";
import { definitionKinds, finishedProgramView, isDefinitionKind } from "@impower/sparkdown/src/compiler/validators";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind, type Hover, MarkupKind, type Position } from "vscode-languageserver";
import { kindLayoutText } from "./kindLayoutHelp";
import { styledNames } from "./styledNames";
import { isRuleKey, ruleHeader } from "./styleRuleKey";

const HEADER = new RegExp(
  String.raw`^[ \t]*(${AMEND_KEYWORDS.join("|")})[ \t]+([\w-]*)(?:([.]|[ \t]+)([\w@-]*))?$`,
);

const isTopLevelLine = (tree: Tree, lineFrom: number): boolean => {
  const statement = statementHolding(tree.resolveInner(lineFrom, 1));
  if (!statement) return true;
  if (statement.from < lineFrom && !statement.name.endsWith("Whitespace")) return false;
  return !flowBlockHolding(statement);
};

const namesOf = (program: SparkProgram | undefined, type: string, trees: boolean): string[] => {
  const styled = type === "style" ? styledNames(program) : undefined;
  return Object.entries(program?.context?.[type] ?? {})
    .flatMap(([name, entry]) => (name.startsWith("$") || isTreeEntry(type, entry) !== trees || styled?.has(name) === false ? [] : [name]))
    .sort();
};

export const amendTargetCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  program: SparkProgram | undefined,
  position: Position,
): CompletionItem[] | undefined => {
  const header = HEADER.exec(document.getLineText(position.line).slice(0, position.character));
  if (!header) return undefined;
  const [, keyword, kind = "", separator, name = ""] = header;
  if (!isTopLevelLine(tree, document.offsetAt({ line: position.line, character: 0 }))) return undefined;
  const items = (labels: readonly string[], description: string, typed: string): CompletionItem[] => {
    const range = { start: { line: position.line, character: position.character - typed.length }, end: position };
    return labels.map((label, index) => ({
      label,
      labelDetails: { description },
      kind: CompletionItemKind.TypeParameter,
      textEdit: { range, newText: label },
      sortText: String(index).padStart(10, "0"),
    }));
  };
  const view = finishedProgramView(program);
  if (separator === undefined) {
    return items([...(keyword === "replace" ? OWN_KEYWORD_KINDS : []), ...definitionKinds(view)], "kind", kind);
  }
  const isTree = OWN_KEYWORD_KINDS.has(kind);
  if (separator === ".") return isTree || !isDefinitionKind(view, kind) ? [] : items(namesOf(program, kind, false), kind, name);
  return isTree && keyword === "replace" ? items(namesOf(program, kind, true), kind, name) : undefined;
};

const HEADER_PARTS: ReadonlySet<string> = new Set<SparkdownNodeName>([
  "LuauAmendKeyword",
  "LuauDefineKindName",
  "LuauDefineName",
  "LuauLayoutKeyword",
  "LuauComponentKeyword",
]);

const SHOWN_PROPERTIES = 40;

const fieldsOf = (value: unknown): [string, unknown][] =>
  Object.entries(value ?? {}).filter(([key]) => !key.startsWith("$"));

const PATTERN_TEXT = /^[/](?:\\.|[^/\\\r\n])+[/][dgimsuvy]*$/;

const MORPH_LISTS: ReadonlySet<string> = new Set(["keyframes", "clips", "paints"]);

const referenceText = (value: object): string | undefined => {
  const { $type, $name } = value as { $type?: unknown; $name?: unknown };
  if (typeof $type !== "string" || typeof $name !== "string" || Object.keys(value).length !== 2) return undefined;
  const isPictureWithOptions = $type === "filteredimage" && $name.includes(":");
  return `${isPictureWithOptions ? "image" : $type}.${$name}`;
};

const valueText = (value: unknown): string => {
  if (typeof value === "string") return quoteScriptString(value);
  if (typeof value === "number") return luauNumberText(value);
  if (value === null || typeof value !== "object") return String(value);
  const reference = referenceText(value);
  if (reference !== undefined) return reference;
  const parts = Array.isArray(value)
    ? value.map(valueText)
    : fieldsOf(value).map(([key, field]) => `${luauKeyText(key)} = ${valueText(field)}`);
  return parts.length > 0 ? `{ ${parts.join(", ")} }` : "{}";
};

const ONE_LINE_BLOCK = 80;

const indented = (text: string): string => text.replaceAll("\n", "\n  ");

const blockText = (header: string, fields: readonly string[]): string => {
  if (fields.length === 0) return `${header} {}`;
  const line = `${header} { ${fields.join(", ")} }`;
  if (line.length <= ONE_LINE_BLOCK && !line.includes("\n")) return line;
  return `${header} {${fields.map((field) => indented(`\n${field}`)).join("")}\n}`;
};

const styleField = (key: string, value: unknown, headersAround: readonly string[] = []): { text: string; isBlock: boolean } => {
  const table = { text: `${luauKeyText(key)} = ${valueText(value)}`, isBlock: false };
  if (value === null || typeof value !== "object" || Array.isArray(value) || referenceText(value) !== undefined) return table;
  const isRule = isRuleKey(key, headersAround);
  const header = isRule ? ruleHeader(key) : luauKeyText(key);
  const fields = fieldsOf(value).map(([name, field]) => styleField(name, field, [...headersAround, header]));
  if (!isRule && !fields.some(({ isBlock }) => isBlock)) return table;
  return { text: blockText(header, fields.map(({ text }) => text)), isBlock: true };
};

const writtenKeyframe = ({ translate, rotate, scale, color, ...rest }: TextEffectKeyframe): Record<string, unknown> => ({
  ...rest,
  ...(translate && { translate: `${translate.x.value}${translate.x.unit} ${translate.y.value}${translate.y.unit}` }),
  ...(rotate !== undefined && { rotate: `${rotate}deg` }),
  ...(scale && { scale: scale.join(" ") }),
  ...(color && { color: `rgba(${color.join(", ")})` }),
});

const appliedTiming = (timing: unknown): unknown => {
  const { trigger } = (timing ?? {}) as { trigger?: unknown };
  const excluded = trigger === "speech" || trigger === "change" ? MORPH_EXCLUDED_TIMING[trigger] : undefined;
  return excluded ? Object.fromEntries(fieldsOf(timing).filter(([key]) => !Object.hasOwn(excluded, key))) : timing;
};

const changeKeyframes = (keyframes: { offset?: number }[]): Record<string, unknown> =>
  Object.fromEntries(keyframes.map(({ offset, ...poses }) => [offset === 0 ? "from" : "to", poses]));

const morphPropertyText = (morph: unknown, key: string, value: unknown): string | undefined => {
  if (key === "timing") return valueText(appliedTiming(value));
  if (MORPH_LISTS.has(key) && fieldsOf(value).length === 0) return undefined;
  return valueText(key === "keyframes" && Array.isArray(value) && isChangeMorph(morph) ? changeKeyframes(value) : value);
};

const definitionValueText = (kind: string, entry: unknown, key: string, value: unknown): string | undefined => {
  if (kind === "morph") return morphPropertyText(entry, key, value);
  if (kind === "typewriter" && typeof value === "string" && PATTERN_TEXT.test(value)) return `@${value}`;
  if (kind === "texteffect" && key === "keyframes" && Array.isArray(value)) return valueText(value.map(writtenKeyframe));
  return valueText(value);
};

const propertyText = (kind: string, entry: unknown, key: string, value: unknown): string | undefined => {
  if (kind === "style") return indented(styleField(key, value).text);
  const text = definitionValueText(kind, entry, key, value);
  return text === undefined ? undefined : `${luauKeyText(key)} = ${text}`;
};

const currentValues = (target: string, entry: unknown, runtime: Record<string, string> = {}): string[] => {
  const kind = target.split(".")[0]!;
  const known = new Map(
    fieldsOf(entry).flatMap(([key, value]): [string, string][] => {
      const text = propertyText(kind, entry, key, value);
      return text === undefined ? [] : [[key, text]];
    }),
  );
  const fields = [
    ...Object.entries(runtime).flatMap(([key, line]) => (known.has(key) ? [] : [line])),
    ...[...known].map(([key, line]) => (Object.hasOwn(runtime, key) ? runtime[key] : line)),
  ];
  if (fields.length === 0) return [];
  return [
    "",
    "With every change applied:",
    "",
    "```sparkdown",
    `${target} {`,
    ...fields.slice(0, SHOWN_PROPERTIES).map((line) => `  ${line}`),
    ...(fields.length > SHOWN_PROPERTIES ? ["  -- …"] : []),
    "}",
    "```",
  ];
};

const replacedTree = (target: string): string =>
  `Puts this ${target.split(" ")[0]} in the place of \`${target}\`, wherever that is defined.`;

const amendedDefinition = (mode: string, target: string, isKind: boolean): string => {
  if (mode === "replace") {
    return `Starts \`${target}\` again from the defaults of its kind and the properties written here. Everything its definition set is dropped.`;
  }
  const takesNil = !isConfigDefineKind(target.split(".")[0]!);
  return isKind
    ? `Changes the defaults of every \`${target}\`. The defaults not written here stay as they are${takesNil ? ", and `nil` clears one" : ""}.`
    : `Changes the properties written here in \`${target}\`, wherever it is defined, and keeps the rest.${takesNil ? " `nil` removes its own value, so the inherited one shows again." : ""}`;
};

export const getAmendHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const part = stack.find((node) => HEADER_PARTS.has(node.name));
  const declaration = part && stack.find((node) => amendKeywordNode(node.node));
  if (!declaration || amendRejection(declaration.node, (from, to) => document.read(from, to))) return null;
  const textOf = (node: { from: number; to: number } | null | undefined) =>
    node ? document.read(node.from, node.to).trim() : "";
  const mode = textOf(amendKeywordNode(declaration.node));
  const keyword = textOf(ownKeywordNode(declaration.node));
  const name = textOf(getDescendent("LuauDefineName", declaration.node));
  const kind = keyword || textOf(getDescendent("LuauDefineKindName", declaration.node));
  if (namesRootStyle(kind, name)) return null;
  if (!keyword && !isDefinitionKind(finishedProgramView(program), kind || name)) return null;
  const entry = kind
    ? getContextEntry(program?.context, kind, name)
    : getContextEntry(program?.context, name, "$default");
  if (!name || !entry || isTreeEntry(kind || name, entry) !== (keyword !== "") || (mode === "override" ? keyword : !kind)) return null;
  const runtime = getContextEntry(program?.runtimeLines, kind || name, kind ? name : KIND_DEFAULTS);
  const target = keyword ? `${keyword} ${name}` : kind ? `${kind}.${name}` : name;
  const opens = keyword === "layout" && part.name === "LuauDefineName" ? kindLayoutText(program, name) : undefined;
  const lines = keyword
    ? [replacedTree(target), ...(opens ? ["", opens] : [])]
    : [amendedDefinition(mode, target, !kind), ...currentValues(target, entry, runtime)];
  return {
    contents: { kind: MarkupKind.Markdown, value: lines.join("\n") },
    range: document.range(part.from, part.to),
  };
};
