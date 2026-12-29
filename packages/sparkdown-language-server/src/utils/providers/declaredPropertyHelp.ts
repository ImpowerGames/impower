import { type ConfigDefineValueAt, readDefine } from "@impower/sparkdown/src/compiler/lower";
import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  definedValue,
  finishedProgramView,
  hasFixedFields,
  isRecursiveType,
  ITEM,
  knownDefinitionProperties,
  knownProperty,
  type Level,
  levelsAt,
  takesAnyKey,
} from "@impower/sparkdown/src/compiler/validators";
import { OWN_KEYWORD_KINDS } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind, type Hover, MarkupKind, type Position, type Range } from "vscode-languageserver";
import { getTypeDescription, isStructContainer, structPropertyCompletion } from "./structPropertyCompletion";
import { addStructPropertyNameCompletions, holdsKeyframes, KEYFRAME_POSITION_KEYWORDS } from "./structPropertyNames";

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

const takesMarks = (type: string): boolean => !hasFixedFields(type) && !OWN_KEYWORD_KINDS.has(type);

const isHeldKeyframes = ({ isHeld, type, path }: Level): boolean => isHeld && holdsKeyframes(type, path);

export type DefinitionPlace = Pick<Level, "type" | "name" | "path" | "amends">;

export const definitionPlacesAt = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name, amends = false }: { type: string; name: string; amends?: boolean },
  path: readonly string[],
): readonly DefinitionPlace[] => {
  if (path.length === 0) return [{ type, name, path, amends }];
  const view = finishedProgramView(program, { definitions: config?.definitions });
  return isRecursiveType(view, type) ? [{ type, name, path, amends }] : levelsAt(view, type, name, path, amends);
};

export const writtenKindsAt = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name, path, amends }: DefinitionPlace,
  { key, isItem }: Pick<ConfigDefineValueAt, "key" | "isItem">,
): readonly string[] => {
  const view = finishedProgramView(program, { definitions: config?.definitions });
  if (isRecursiveType(view, type)) return [];
  const { kinds } = knownDefinitionProperties(view, type, name, [...path, key], amends).written ?? {};
  if (kinds || isItem) return kinds ?? [];
  const around = knownDefinitionProperties(view, type, name, path, amends);
  const isNamed = knownProperty(around, type, key) !== undefined || around.written?.keys.includes(key);
  return isNamed ? [] : (around.written?.openKinds ?? []);
};

export const listedPlacesIn = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  places: readonly DefinitionPlace[],
): readonly DefinitionPlace[] => places.filter((place) => writtenKindsAt(program, config, place, { key: ITEM, isItem: true }).length > 0);

const TYPED_DOTS =/^\s*([.]{1,3})$/;

export const typedOpenMark = (entryBefore: string): string | undefined => TYPED_DOTS.exec(entryBefore)?.[1];

export const openMarkCompletions = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name, amends }: { type: string; name: string; amends?: boolean },
  path: readonly string[],
  range: Range,
): CompletionItem[] => {
  const view = finishedProgramView(program, { definitions: config?.definitions });
  if (!takesMarks(type) || isRecursiveType(view, type)) return [];
  const levels = levelsAt(view, type, name, path, amends === true);
  if (levels.some((level) => takesAnyKey(level) || level.known.listed || isHeldKeyframes(level))) return [];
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

export const writtenKeysAt = (
  tree: Tree,
  offset: number,
  path: readonly string[],
  read: (from: number, to: number) => string,
): string[] => {
  const define = getStack<SparkdownNodeName>(tree, offset, -1).find((node) => node.name === "LuauDefine");
  if (!define) return [];
  let { fields } = readDefine(define.node, read);
  for (const segment of path) {
    const inner = fields.find((field) =>
      field.kind === "item"
        ? segment === "0" && field.value.span.from <= offset && offset <= field.value.span.to
        : field.kind === "field" && field.key === segment,
    );
    if (!inner || inner.kind === "pending" || inner.value.kind !== "table") return [];
    ({ fields } = inner.value);
  }
  return fields.flatMap((field) =>
    field.kind === "field" && !(field.keySpan.from <= offset && offset <= field.keySpan.to) ? [field.key] : [],
  );
};

const NAMING_A_NEW_PROPERTY = /(?:^|[\s{;,])declare[ \t]+(?:(?:store|local|const|read|write)[ \t]+)*[\w-]*$/;

export const isNamingNewProperty = (lineBefore: string): boolean => NAMING_A_NEW_PROPERTY.test(lineBefore);

const addKnownNames = (
  completions: Map<string, CompletionItem>,
  view: ReturnType<typeof finishedProgramView>,
  { type, name, path, known, amends }: Level,
  textAfterCursor: string,
): void => {
  const ownKeys = new Set(known.properties.flatMap(({ key, ownedHere }) => (ownedHere && !amends ? [key] : [])));
  for (const key of [...known.properties.map(({ key }) => key), ...(known.written?.keys ?? [])]) {
    if (ownKeys.has(key) || completions.has(key)) continue;
    const value = definedValue(view, type, name, [...path, key]);
    completions.set(key, {
      ...structPropertyCompletion(key, isStructContainer(value), textAfterCursor, " = "),
      ...(value === undefined ? {} : { labelDetails: { description: getTypeDescription(value) } }),
    });
  }
};

export const addDeclaredPropertyCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  { type, name, amends }: { type: string; name: string; amends?: boolean },
  path: readonly string[],
  lineText: string,
  position: Position,
  mayDeclare: boolean,
): void => {
  if (name === "$default" && !amends) return;
  const view = finishedProgramView(program, { definitions: config?.definitions });
  if (isRecursiveType(view, type)) return;
  const levels = levelsAt(view, type, name, path, amends === true);
  const textAfterCursor = lineText.slice(position.character);
  for (const level of levels) {
    if (isHeldKeyframes(level)) {
      for (const at of KEYFRAME_POSITION_KEYWORDS) {
        completions.set(at, {
          ...structPropertyCompletion(at, true, textAfterCursor, " = "),
          labelDetails: { description: "keyframe position" },
          kind: CompletionItemKind.Constant,
        });
      }
    } else if (level.isHeld) {
      const at = level.path.map((segment) => `.${segment}`).join("");
      addStructPropertyNameCompletions(completions, program, config, "", level.type, level.name, at, " = ", true, lineText, position, []);
    }
    addKnownNames(completions, view, level, textAfterCursor);
  }
  const isDescribed = levels.some(({ known }) => known.described || known.written);
  const saysNothing = levels.some((level) => level.known.listed || level.isOpen || isHeldKeyframes(level));
  if (mayDeclare && takesMarks(type) && isDescribed && !saysNothing) {
    completions.set("declare", {
      label: "declare",
      insertText: "declare ",
      kind: CompletionItemKind.Keyword,
      labelDetails: { description: "new property" },
      documentation: { kind: MarkupKind.Markdown, value: DECLARE_DOCUMENTATION },
    });
  }
};
