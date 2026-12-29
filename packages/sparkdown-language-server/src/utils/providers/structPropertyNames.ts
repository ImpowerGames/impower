import { getProperty } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type CompletionItem, MarkupKind, type Position } from "vscode-languageserver";
import { getTypeDescription, isStructContainer, structPropertyCompletion } from "./structPropertyCompletion";

export const KEYFRAME_POSITION_KEYWORDS = ["from", "to"];

const KEYFRAME_KINDS: ReadonlySet<string> = new Set(["animation", "texteffect"]);

export const holdsKeyframes = (type: string, path: readonly string[]): boolean =>
  KEYFRAME_KINDS.has(type) && path.length === 1 && path[0] === "keyframes";

export const traverse = <T>(
  obj: T,
  process: (fieldPath: string, fieldValue: any) => void,
  fieldPath: string = "",
) => {
  if (obj) {
    for (let [k, v] of Object.entries(obj)) {
      const path = `${fieldPath}.${k}`;
      if (
        typeof v === "object" &&
        v &&
        !("$name" in v) &&
        Object.keys(v).length > 0
      ) {
        if (Array.isArray(v)) {
          process(path, v);
        }
        traverse(v, process, path);
      } else {
        process(path, v);
      }
    }
  }
};

const addStructPropertyNameContextCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  typeStruct: any,
  name: string,
  modifier: string,
  path: string,
  valueAssignmentSeparator: " = " | ": ",
  includeTypeAsDetail: boolean,
  lineText: string,
  cursorPosition: Position,
  exclude?: string[],
) => {
  const textAfterCursor = lineText.slice(cursorPosition.character);
  if (typeStruct) {
    const relativePath = path.startsWith(".") ? path : `.${path}`;
    const accessorPath = relativePath.endsWith(".")
      ? relativePath
      : `${relativePath}.`;
    const pathPrefix = program?.context?.[typeStruct.$type]?.["$default"]?.[
      "$recursive"
    ]
      ? "."
      : accessorPath.slice(0, accessorPath.lastIndexOf(".") + 1);
    traverse(typeStruct, (p: string) => {
      if (p.startsWith(pathPrefix)) {
        const [propName] = p.slice(pathPrefix.length).split(".");
        const optionValue = getProperty(typeStruct, pathPrefix + propName);
        const description = getTypeDescription(optionValue);
        if (propName && Number.isNaN(Number(propName))) {
          if (!propName.startsWith("$") && !exclude?.includes(propName)) {
            const holdsFields = isStructContainer(optionValue);
            if (modifier !== "optional" || holdsFields) {
              const container =
                holdsFields ||
                modifier === "schema" ||
                modifier === "random" ||
                modifier === "description";
              const completion = structPropertyCompletion(
                propName,
                container,
                textAfterCursor,
                valueAssignmentSeparator,
              );
              if (includeTypeAsDetail) {
                completion.labelDetails = { description };
              }
              const documentationValue =
                getProperty<Record<string, string>>(
                  program?.context?.[typeStruct.$type]?.[
                    `$description:${name}`
                  ],
                  p,
                )?.[""] ||
                getProperty<Record<string, string>>(
                  config?.definitions?.descriptions?.[typeStruct.$type]?.[
                    "$description"
                  ],
                  p,
                )?.[""];
              if (documentationValue) {
                completion.documentation = {
                  kind: MarkupKind.Markdown,
                  value: documentationValue,
                };
              }
              if (completion.label && !completions.has(completion.label)) {
                completions.set(completion.label, completion);
              }
            }
          }
        }
      }
    });
  }
};

export const addStructPropertyNameCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  modifier: string,
  type: string,
  name: string,
  path: string,
  valueAssignmentSeparator: " = " | ": ",
  includeTypeAsDetail: boolean,
  lineText: string,
  cursorPosition: Position,
  exclude: string[],
) => {
  if (type) {
    for (const typeStruct of [
      program?.context?.[type]?.["$default"],
      program?.context?.[type]?.[`$optional:${name}`],
      program?.context?.[type]?.["$optional"],
      config?.definitions?.optionals?.[type]?.["$optional"],
    ]) {
      addStructPropertyNameContextCompletions(
        completions,
        program,
        config,
        typeStruct,
        name,
        modifier,
        path,
        valueAssignmentSeparator,
        includeTypeAsDetail,
        lineText,
        cursorPosition,
        exclude,
      );
    }
  }
};
