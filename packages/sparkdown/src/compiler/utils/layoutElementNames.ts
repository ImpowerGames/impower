import type { SparkProgram } from "../types/SparkProgram";
import type { BodyNode, ElementNode } from "../types/SparkleNode";
import { controlFlowBodies } from "./layoutTree";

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

const directChildElements = (children: readonly BodyNode[] | undefined): ElementNode[] =>
  (children ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return [node];
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap((body) => directChildElements(body));
      case "fill":
        return directChildElements(node.children);
      default:
        return [];
    }
  });

export interface ImageHolderEntry {
  words: string[];
  parent?: string[];
  ancestors: string[][];
  holds: boolean;
}

export const subjectHolds = (holders: readonly ImageHolderEntry[], subject: string): boolean | undefined => {
  const star = /^(.*?)\s*(>?)\s*\*$/.exec(subject);
  const has = (words: readonly string[] | undefined, key: string) => Boolean(words) && key.split(".").every((part) => words!.includes(part));
  const matching = star
    ? holders.filter((holder) => (star[2] ? has(holder.parent, star[1]!) : holder.ancestors.some((words) => has(words, star[1]!))))
    : holders.filter((holder) => has(holder.words, subject));
  return matching.length === 0 ? undefined : matching.some((holder) => holder.holds);
};

export const imageHolders = (program: SparkProgram | undefined): ImageHolderEntry[] => {
  const holders: ImageHolderEntry[] = [];
  const components = program?.sparkle?.components ?? {};
  const componentOf = (tag: unknown, seen: Set<string>): Record<string, unknown> | undefined => {
    const component = typeof tag === "string" && !seen.has(tag) ? (components as Record<string, unknown>)[tag] : undefined;
    return component && typeof component === "object" ? (component as Record<string, unknown>) : undefined;
  };
  const placesImage = (children: unknown, seen: Set<string>): boolean =>
    directChildElements(Array.isArray(children) ? (children as BodyNode[]) : undefined).some((child) => {
      if (elementWords(child as unknown as Record<string, unknown>).includes("image")) return true;
      const component = componentOf(child.tag, seen);
      return component ? placesImage(component["children"], new Set([...seen, child.tag])) : false;
    });
  const holdsImage = (node: Record<string, unknown>, seen: Set<string>): boolean => {
    if (placesImage(node["children"], seen)) return true;
    const tag = node["tag"];
    const component = componentOf(tag, seen);
    return component ? holdsImage(component, new Set([...seen, tag as string])) : false;
  };
  const visit = (value: unknown, ancestors: string[][]): void => {
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, ancestors));
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    let inside = ancestors;
    if (node["kind"] === "element") {
      const words = elementWords(node);
      holders.push({ words, ...(ancestors.length > 0 ? { parent: ancestors.at(-1)! } : {}), ancestors, holds: holdsImage(node, new Set()) });
      inside = [...ancestors, words];
    }
    for (const v of Object.values(node)) {
      if (v !== null && typeof v === "object") visit(v, inside);
    }
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    visit(Object.values(program?.sparkle?.[kind] ?? {}), []);
  }
  return holders;
};

export const layoutNames = (program: SparkProgram | undefined): Set<string> =>
  new Set(
    [...Object.keys(program?.sparkle?.layouts ?? {}), ...Object.keys(program?.context?.["layout"] ?? {})].filter(
      (name) => !name.startsWith("$"),
    ),
  );

export const showingNames = (program: SparkProgram | undefined): Set<string> => {
  const { named, content } = layoutElementNames(program);
  return new Set([...layoutNames(program), ...named, ...content].filter((name) => !name.startsWith("$")));
};
