import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  definedValue,
  finishedProgramView,
  hasFixedFields,
  isRecursiveType,
  knownDefinitionProperties,
} from "@impower/sparkdown/src/compiler/validators";
import { OWN_KEYWORD_KINDS, structTypeKeyword } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind, type Hover, MarkupKind, type Position, type Range } from "vscode-languageserver";
import { getTypeDescription, isStructContainer, structPropertyCompletion } from "./structPropertyCompletion";

const DECLARE_DOCUMENTATION =
  "Adds a property the type does not have, on purpose. The property is then known in this definition and in every definition built on it.\n\n```sparkdown\ndefine character.villain {\n  declare lair = \"Volcano\"\n}\n```\n\nTo let any property be added, write `...` as an entry of its own.";

const OPEN_DOCUMENTATION =
  "Lets any property be added at this level, in this definition and in every definition built on it. Inside a block, it opens that block alone.\n\n```sparkdown\ndefine gadget {\n  contacts {\n    ...\n  }\n}\n```\n\nTo say what each property holds, write a type after it: `...: number`.";

const MARK_DOCUMENTATION: ReadonlyMap<string, string> = new Map<SparkdownNodeName, string>([
  ["LuauDeclareModifier", DECLARE_DOCUMENTATION],
  ["LuauDefineOpenMark", OPEN_DOCUMENTATION],
]);

export const getDefineMarkHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const mark = stack.find((node) => MARK_DOCUMENTATION.has(node.name));
  if (!mark) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: MARK_DOCUMENTATION.get(mark.name)! },
    range: document.range(mark.from, mark.to),
  };
};

const METHOD_BODIES: ReadonlySet<string> = new Set<SparkdownNodeName>([
  "LuauFunctionDefinition_content",
  "LuauMethodDefinition_content",
]);

export const isInDefineMethod = (stack: readonly { name: string }[]): boolean => {
  const define = stack.findIndex((node) => node.name === "LuauDefine");
  return stack.slice(0, define < 0 ? 0 : define).some((node) => METHOD_BODIES.has(node.name));
};

const takesMarks = (type: string): boolean => !hasFixedFields(type) && !OWN_KEYWORD_KINDS.has(structTypeKeyword(type));

const TYPED_DOTS = /^\s*([.]{1,3})$/;

export const typedOpenMark = (entryBefore: string): string | undefined => TYPED_DOTS.exec(entryBefore)?.[1];

export const openMarkCompletions = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name }: { type: string; name: string },
  path: readonly string[],
  range: Range,
): CompletionItem[] => {
  const view = finishedProgramView(program, { definitions: config?.definitions });
  if (!takesMarks(type) || isRecursiveType(view, type)) return [];
  const { open, listed } = knownDefinitionProperties(view, type, name, path);
  if (open || listed) return [];
  return [
    {
      label: "...",
      filterText: "...",
      textEdit: { range, newText: "..." },
      kind: CompletionItemKind.Keyword,
      labelDetails: { description: "any property" },
      documentation: { kind: MarkupKind.Markdown, value: OPEN_DOCUMENTATION },
    },
  ];
};

const NAMING_A_NEW_PROPERTY = /(?:^|[\s{;,])declare[ \t]+(?:(?:store|local|const|read|write)[ \t]+)*[\w-]*$/;

export const isNamingNewProperty = (lineBefore: string): boolean => NAMING_A_NEW_PROPERTY.test(lineBefore);

export const addDeclaredPropertyCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name }: { type: string; name: string },
  path: readonly string[],
  textAfterCursor: string,
  mayDeclare: boolean,
): void => {
  if (name === "$default") return;
  const view = finishedProgramView(program, { definitions: config?.definitions });
  if (isRecursiveType(view, type)) return;
  const known = knownDefinitionProperties(view, type, name, path);
  if (!known.described) return;
  for (const { key, ownedHere } of known.properties) {
    if (ownedHere || completions.has(key)) continue;
    const value = definedValue(view, type, name, [...path, key]);
    completions.set(key, {
      ...structPropertyCompletion(key, isStructContainer(value), textAfterCursor, " = "),
      ...(value === undefined ? {} : { labelDetails: { description: getTypeDescription(value) } }),
    });
  }
  if (mayDeclare && takesMarks(type) && !known.listed) {
    completions.set("declare", {
      label: "declare",
      insertText: "declare ",
      kind: CompletionItemKind.Keyword,
      labelDetails: { description: "new property" },
      documentation: { kind: MarkupKind.Markdown, value: DECLARE_DOCUMENTATION },
    });
  }
};
