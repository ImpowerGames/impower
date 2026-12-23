import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  finishedProgramView,
  hasFixedFields,
  isRecursiveType,
  knownDefinitionProperties,
} from "@impower/sparkdown/src/compiler/validators";
import { type CompletionItem, CompletionItemKind, MarkupKind } from "vscode-languageserver";
import { getTypeDescription, isStructContainer, structPropertyCompletion } from "./structPropertyCompletion";

const DECLARE_DOCUMENTATION =
  "Adds a property the type does not have, on purpose. The property is then known in this definition and in every definition built on it.\n\n```sparkdown\ndefine character.villain {\n  declare lair = \"Volcano\"\n}\n```";

const NAMING_A_NEW_PROPERTY = /(?:^|[\s{;,])declare[ \t]+[\w-]*$/;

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
  for (const { key, ownedHere, value } of known.properties) {
    if (ownedHere || completions.has(key)) continue;
    completions.set(key, {
      ...structPropertyCompletion(key, isStructContainer(value), textAfterCursor, " = "),
      labelDetails: { description: getTypeDescription(value) },
    });
  }
  if (mayDeclare && !hasFixedFields(type)) {
    completions.set("declare", {
      label: "declare",
      insertText: "declare ",
      kind: CompletionItemKind.Keyword,
      labelDetails: { description: "new property" },
      documentation: { kind: MarkupKind.Markdown, value: DECLARE_DOCUMENTATION },
    });
  }
};
