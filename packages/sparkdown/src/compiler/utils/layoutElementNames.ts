import type { SparkProgram } from "../types/SparkProgram";

const WRITE_CONTENT_TAGS: ReadonlySet<string> = new Set(["text", "image", "stroke", "mask"]);

export interface LayoutElementNames {
  named: Set<string>;
  classed: Map<string, string>;
  content: Set<string>;
}

export const layoutElementNames = (program: SparkProgram | undefined): LayoutElementNames => {
  const named = new Set<string>();
  const classed = new Map<string, string>();
  const content = new Set<string>();
  const add = (name: string) => {
    (WRITE_CONTENT_TAGS.has(name) ? content : named).add(name);
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (node["kind"] === "element") {
      for (const key of ["tag", "name"]) {
        const name = node[key];
        if (typeof name === "string") add(name);
      }
      const classes = node["classes"];
      if (Array.isArray(classes)) {
        for (const c of classes) {
          if (typeof c === "string" && !classed.has(c)) classed.set(c, `${node["tag"]}.${classes.join(".")}`);
        }
      }
    }
    for (const v of Object.values(node)) {
      if (v !== null && typeof v === "object") visit(v);
    }
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    visit(Object.values(program?.sparkle?.[kind] ?? {}));
  }
  for (const struct of Object.values(program?.context?.["layout"] ?? {})) {
    const walk = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      for (const [key, v] of Object.entries(value)) {
        const [name] = key.split(" ");
        if (name) add(name);
        walk(v);
      }
    };
    walk(struct);
  }
  return { named, classed, content };
};

const elementWords = (node: Record<string, unknown>): string[] =>
  [node["tag"], node["name"], ...(Array.isArray(node["classes"]) ? node["classes"] : [])].filter(
    (word): word is string => typeof word === "string" && word.length > 0,
  );

const directChildElements = (children: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(children)) return [];
  return children.flatMap((child) => {
    if (!child || typeof child !== "object") return [];
    const node = child as Record<string, unknown>;
    if (node["kind"] === "element") return [node];
    const nested: unknown[] = [];
    for (const key of ["children", "else", "default"]) {
      const value = node[key];
      if (Array.isArray(value)) nested.push(...value);
    }
    for (const key of ["branches", "cases"]) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (const arm of value) {
          const children = arm && typeof arm === "object" ? (arm as { children?: unknown }).children : undefined;
          if (Array.isArray(children)) nested.push(...children);
        }
      }
    }
    return directChildElements(nested);
  });
};

export const imageHolders = (program: SparkProgram | undefined): Map<string, boolean> => {
  const holders = new Map<string, boolean>();
  const components = program?.sparkle?.components ?? {};
  const holdsImage = (node: Record<string, unknown>, seen: Set<string>): boolean => {
    if (directChildElements(node["children"]).some((child) => elementWords(child).includes("image"))) return true;
    const tag = node["tag"];
    const component = typeof tag === "string" && !seen.has(tag) ? (components as Record<string, unknown>)[tag] : undefined;
    if (component && typeof component === "object") {
      return holdsImage(component as Record<string, unknown>, new Set([...seen, tag as string]));
    }
    return false;
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (node["kind"] === "element") {
      const holds = holdsImage(node, new Set());
      for (const word of elementWords(node)) {
        holders.set(word, holders.get(word) === true || holds);
      }
    }
    for (const v of Object.values(node)) {
      if (v !== null && typeof v === "object") visit(v);
    }
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    visit(Object.values(program?.sparkle?.[kind] ?? {}));
  }
  return holders;
};

export const layoutNames =(program: SparkProgram | undefined): Set<string> =>
  new Set(
    [...Object.keys(program?.sparkle?.layouts ?? {}), ...Object.keys(program?.context?.["layout"] ?? {})].filter(
      (name) => !name.startsWith("$"),
    ),
  );

export const showingNames = (program: SparkProgram | undefined): Set<string> => {
  const { named, content } = layoutElementNames(program);
  return new Set([...layoutNames(program), ...named, ...content].filter((name) => !name.startsWith("$")));
};
