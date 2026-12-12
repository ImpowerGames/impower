import type { SparkDeclaration } from "../types/SparkDeclaration";
import type { SparkProgram } from "../types/SparkProgram";
import type { SparkSelector } from "../types/SparkSelector";
import type { SparkdownCompilerConfig } from "../types/SparkdownCompilerConfig";
import { getContextEntry } from "./getContextEntry";
import { getImageOwner } from "./getImageOwner";
import { readProperty } from "./readProperty";
import { selectProperty } from "./selectProperty";


const MAX_DEPTH = 32;

const IMPLICIT_ELEMENT_NAMES = ["foldout_label"];

export const legacyCollectLayerNames = (
  program: Pick<SparkProgram, "context" | "sparkle">,
): Set<string> => {
  const names = new Set<string>(IMPLICIT_ELEMENT_NAMES);
  const seenStructs = new WeakSet<object>();
  const seenNodes = new WeakSet<object>();
  const componentNames = new Set(
    Object.keys(program.sparkle?.components ?? {}),
  );

  const addName = (key: string) => {
    for (const segment of key.split(".")) {
      for (const token of segment.split(" ")) {
        if (token && !token.startsWith("$")) {
          names.add(token);
        }
      }
    }
  };

  const walkStruct = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object") {
      return;
    }
    if (depth > MAX_DEPTH || seenStructs.has(value)) {
      return;
    }
    seenStructs.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        walkStruct(item, depth + 1);
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith("$")) {
        continue;
      }
      addName(key);
      walkStruct(child, depth + 1);
    }
  };

  const walkAst = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object") {
      return;
    }
    if (depth > MAX_DEPTH || seenNodes.has(value)) {
      return;
    }
    seenNodes.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        walkAst(item, depth + 1);
      }
      return;
    }
    const node = value as { kind?: string; tag?: string; classes?: string[] };
    if (node.kind === "element") {
      if (typeof node.tag === "string" && !componentNames.has(node.tag)) {
        addName(node.tag);
      }
      for (const cls of node.classes ?? []) {
        addName(cls);
      }
    }
    for (const child of Object.values(value)) {
      walkAst(child, depth + 1);
    }
  };

  for (const type of ["layout", "screen"]) {
    const structs = program.context?.[type];
    if (structs && typeof structs === "object") {
      for (const [name, struct] of Object.entries(structs)) {
        addName(name);
        walkStruct(struct, 0);
      }
    }
  }
  const components = program.context?.["component"];
  if (components && typeof components === "object") {
    for (const struct of Object.values(components)) {
      walkStruct(struct, 0);
    }
  }
  walkAst(program.sparkle?.layouts, 0);
  walkAst(program.sparkle?.screens, 0);
  walkAst(program.sparkle?.components, 0);

  const ui = (program.context?.["config"] as any)?.["ui"];
  for (const key of ["layouts_element_name", "styles_element_name"]) {
    const name = ui?.[key];
    if (typeof name === "string" && name) {
      addName(name);
    }
  }

  return names;
};

export const legacyGetExpectedSelectorTypes = (
  program: SparkProgram,
  declaration: SparkDeclaration | undefined,
  config?: SparkdownCompilerConfig,
) => {
  const structType = declaration?.type;
  const structName = declaration?.name;
  const structProperty = declaration?.property;
  if (structType && structProperty) {
    const expectedSelectorTypes = new Set<string>();
    const propertyPath = program.context?.[structType]?.["$default"]?.[
      "$recursive"
    ]
      ? structProperty.split(".").at(-1) || ""
      : structProperty;
    const trimmedPropertyPath = propertyPath.startsWith(".")
      ? propertyPath.slice(1)
      : propertyPath;
    const expectedPropertyPath = trimmedPropertyPath
      .split(".")
      .map((x) => (!Number.isNaN(Number(x)) ? 0 : x))
      .join(".");
    const expectedPropertyValue = readProperty(
      expectedPropertyPath,
      program.context?.[structType]?.["$default"],
      program.context?.[structType]?.[`$optional:${structName}`],
      program.context?.[structType]?.["$optional"],
      config?.definitions?.optionals?.[structType]?.["$optional"],
    );
    if (
      expectedPropertyValue &&
      typeof expectedPropertyValue === "object" &&
      "$type" in expectedPropertyValue &&
      typeof expectedPropertyValue.$type === "string"
    ) {
      expectedSelectorTypes.add(expectedPropertyValue.$type);
    }
    const schemaPropertyValueArrays = [
      readProperty(
        expectedPropertyPath,
        program.context?.[structType]?.[`$schema:${structName}`],
      ),
      readProperty(
        expectedPropertyPath,
        program.context?.[structType]?.["$schema"],
      ),
      readProperty(
        expectedPropertyPath,
        config?.definitions?.schemas?.[structType]?.["$schema"],
      ),
    ];
    for (const schemaPropertyValueArray of schemaPropertyValueArrays) {
      if (Array.isArray(schemaPropertyValueArray)) {
        for (const optionValue of schemaPropertyValueArray) {
          if (
            optionValue &&
            typeof optionValue === "object" &&
            "$type" in optionValue &&
            typeof optionValue.$type === "string"
          ) {
            expectedSelectorTypes.add(optionValue.$type);
          }
        }
      }
    }
    return Array.from(expectedSelectorTypes);
  }
  return [];
};

export const legacyGetPossibleStringIdentifiers = (
  program: SparkProgram,
  declaration: SparkDeclaration | undefined,
  config?: SparkdownCompilerConfig,
) => {
  const structType = declaration?.type;
  const structName = declaration?.name;
  const structProperty = declaration?.property;
  if (structType && structProperty) {
    const possibleStringIdentifiers = new Set<string>();
    const propertyPath = program.context?.[structType]?.["$default"]?.[
      "$recursive"
    ]
      ? structProperty.split(".").at(-1) || ""
      : structProperty;
    const trimmedPropertyPath = propertyPath.startsWith(".")
      ? propertyPath.slice(1)
      : propertyPath;
    const expectedPropertyPath = trimmedPropertyPath
      .split(".")
      .map((x) => (!Number.isNaN(Number(x)) ? 0 : x))
      .join(".");
    const schemaPropertyValueArrays = [
      readProperty(
        expectedPropertyPath,
        program.context?.[structType]?.[`$schema:${structName}`],
      ),
      readProperty(
        expectedPropertyPath,
        program.context?.[structType]?.["$schema"],
      ),
      readProperty(
        expectedPropertyPath,
        config?.definitions?.schemas?.[structType]?.["$schema"],
      ),
    ];
    for (const schemaPropertyValueArray of schemaPropertyValueArrays) {
      if (Array.isArray(schemaPropertyValueArray)) {
        for (const optionValue of schemaPropertyValueArray) {
          if (optionValue && typeof optionValue === "string") {
            possibleStringIdentifiers.add(optionValue);
          }
        }
      }
    }
    return Array.from(possibleStringIdentifiers);
  }
  return [];
};

export const legacyResolveSelector = <T>(
  program: SparkProgram,
  selector: SparkSelector,
  expectedSelectorTypes: string[],
): [T | undefined, string | undefined] => {
  const searchSelectorTypes =
    selector.types && selector.types.length > 0
      ? selector.types
      : expectedSelectorTypes;
  if (searchSelectorTypes) {
    for (const selectorType of searchSelectorTypes) {
      if (selector.name) {
        const selectorName = selector.name;
        const selectorPath = `${selectorType}.${selectorName}`;
        const exact = getContextEntry(program.context, selectorType, selectorName);
        if (exact !== undefined) {
          return [exact as T, selectorPath];
        }
        const [obj, foundPath] = selectProperty(
          program.context,
          selectorPath,
          selector.fuzzy,
        );
        if (obj !== undefined) {
          return [obj as T, foundPath];
        }
      } else if (selector.property && selector.value) {
        for (const [name, struct] of Object.entries(
          program.context?.[selectorType] || {},
        )) {
          const selectorName = name;
          const selectorProperty = selector.property;
          const selectorPath = `${selectorType}.${selectorName}.${selectorProperty}`;
          const [propValue] = selectProperty(
            program.context,
            selectorPath,
            selector.fuzzy,
          );
          if (propValue !== undefined && propValue === selector.value) {
            return [struct as T, `${selectorType}.${name}`];
          }
        }
      } else {
        const selectorPath = selectorType;
        const [obj, foundPath] = selectProperty(
          program.context,
          selectorPath,
          selector.fuzzy,
        );
        if (obj !== undefined) {
          return [obj as T, foundPath];
        }
      }
    }
  }
  return [undefined, undefined];
};

const LEGACY_PICTURE_OWNER_TYPES = ["image", "layered_image", "filtered_image", "graphic"];

export const legacyPicturedCharacters = (
  context: { [type: string]: { [name: string]: any } } | undefined,
): Set<string> => {
  const owners = new Set<string>();
  for (const type of LEGACY_PICTURE_OWNER_TYPES) {
    for (const picture of Object.keys(context?.[type] ?? {})) {
      const owner = getImageOwner(context, picture);
      if (owner) {
        owners.add(owner);
      }
    }
  }
  return owners;
};

export const legacyCharacterAliasOwners = (
  context: Record<string, any> | undefined,
  alias: string,
): string[] =>
  Object.entries<{ aliases?: unknown }>(context?.["character"] ?? {})
    .filter(
      ([name, character]) =>
        !name.startsWith("$") &&
        Array.isArray(character?.aliases) &&
        character.aliases.includes(alias),
    )
    .map(([name]) => name);
