import type { ProjectReadView } from "../validators/contracts";
import { SPARKLE_NAMES, SPARKLE_TREE, type SparkleKind } from "../validators/inputTables";

const MAX_DEPTH = 32;

export const IMPLICIT_ELEMENT_NAMES: readonly string[] = ["foldout_label"];

export const LAYER_STRUCT_TYPES = ["layout", "screen", "component"] as const;

export const LAYER_SPARKLE_KINDS: readonly SparkleKind[] = ["layouts", "screens", "components"];

const nameAdder = (names: Set<string>) => (key: string) => {
  for (const segment of key.split(".")) {
    for (const token of segment.split(" ")) {
      if (token && !token.startsWith("$")) {
        names.add(token);
      }
    }
  }
};

export const structLayerNames = (type: string, name: string, struct: unknown): string[] => {
  const names = new Set<string>();
  const addName = nameAdder(names);
  const seen = new WeakSet<object>();
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > MAX_DEPTH || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, depth + 1);
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith("$")) {
        continue;
      }
      addName(key);
      walk(child, depth + 1);
    }
  };
  if (type !== "component") {
    addName(name);
  }
  walk(struct, 0);
  return [...names].sort();
};

export const sparkleLayerNames = (tree: unknown, componentNames: readonly string[]): string[] => {
  const names = new Set<string>();
  const addName = nameAdder(names);
  const seen = new WeakSet<object>();
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > MAX_DEPTH || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, depth + 1);
      }
      return;
    }
    const node = value as { kind?: string; tag?: string; classes?: string[] };
    if (node.kind === "element") {
      if (typeof node.tag === "string" && !componentNames.includes(node.tag)) {
        addName(node.tag);
      }
      for (const cls of node.classes ?? []) {
        addName(cls);
      }
    }
    for (const child of Object.values(value)) {
      walk(child, depth + 1);
    }
  };
  walk(tree, 1);
  return [...names].sort();
};

export const configuredLayerNames = (ui: unknown): string[] => {
  const names = new Set<string>();
  const addName = nameAdder(names);
  for (const key of ["layouts_element_name", "styles_element_name"]) {
    const name = (ui as Record<string, unknown> | undefined)?.[key];
    if (typeof name === "string" && name) {
      addName(name);
    }
  }
  return [...names].sort();
};

export const collectLayerNames = (read: ProjectReadView): Set<string> => {
  const names = new Set<string>(IMPLICIT_ELEMENT_NAMES);
  for (const type of LAYER_STRUCT_TYPES) {
    for (const name of read.names(type)) {
      for (const found of structLayerNames(type, name, read.entry(type, name))) {
        names.add(found);
      }
    }
  }
  const components = read.get(SPARKLE_NAMES, "components");
  for (const kind of LAYER_SPARKLE_KINDS) {
    for (const name of read.get(SPARKLE_NAMES, kind)) {
      for (const found of sparkleLayerNames(read.get(SPARKLE_TREE, [kind, name]), components)) {
        names.add(found);
      }
    }
  }
  for (const found of configuredLayerNames(read.entry("config", "ui"))) {
    names.add(found);
  }
  return names;
};
