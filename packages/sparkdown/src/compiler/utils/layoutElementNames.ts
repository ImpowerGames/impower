import type { SparkProgram } from "../types/SparkProgram";
import type { BodyNode, ElementNode } from "../types/SparkleNode";
import { TEMPLATE_TAG } from "./layoutStreams";
import { controlFlowBodies } from "./layoutTree";
import {
  isUniversalSubject,
  matchesStyleSubject,
  parseStyleSubject,
  subjectAnchor,
  type StyleSubjectTree,
} from "./styleSubject";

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
          if (typeof c !== "string") continue;
          if (node["tag"] === TEMPLATE_TAG) add(c);
          else if (!classed.has(c)) classed.set(c, `${node["tag"]}.${classes.join(".")}`);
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
  parent?: ImageHolderEntry;
  siblings: ImageHolderEntry[];
  index: number;
  holds: boolean;
  root: string;
  branch: boolean;
  inline?: "shows" | "none";
}

export const IMAGE_HOLDER_TREE: StyleSubjectTree<ImageHolderEntry> = {
  words: (entry) => entry.words,
  parent: (entry) => entry.parent,
  previousSiblings: (entry) => entry.siblings.slice(0, entry.index).reverse(),
};

export const inlinePicture = (value: unknown): string | undefined => {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const prop = value as { kind?: unknown; value?: unknown; content?: unknown };
  if (prop.kind === "literal") {
    return String(prop.value).trim();
  }
  if (prop.kind === "content" && Array.isArray(prop.content)) {
    const parts = prop.content as { kind?: unknown; text?: unknown }[];
    return parts.every((part) => part.kind === "literal") ? parts.map((part) => String(part.text)).join("").trim() : undefined;
  }
  return undefined;
};

const inlineImage = (node: ElementNode): "shows" | "none" | undefined => {
  const props = node.props as Record<string, unknown> | undefined;
  if (!props || !("image" in props)) {
    return undefined;
  }
  const picture = inlinePicture(props["image"]);
  return picture === undefined ? undefined : picture === "" || picture === "none" ? "none" : "shows";
};

export const subjectHolds = (holders: readonly ImageHolderEntry[], key: string): boolean | undefined => {
  const subject = parseStyleSubject(key);
  const matching = holders.filter((holder) => matchesStyleSubject(subject, holder, IMAGE_HOLDER_TREE));
  if (matching.length > 0) {
    return matching.some((holder) => holder.holds);
  }
  const anchor = isUniversalSubject(subject) ? subjectAnchor(subject) : undefined;
  return anchor && holders.some((holder) => matchesStyleSubject(anchor, holder, IMAGE_HOLDER_TREE)) ? false : undefined;
};

export const imageHolders = (program: SparkProgram | undefined): ImageHolderEntry[] => {
  const holders: ImageHolderEntry[] = [];
  const components = program?.sparkle?.components ?? {};
  const componentOf = (tag: unknown, seen: ReadonlySet<string>): Record<string, unknown> | undefined => {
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
  interface Context {
    seen: ReadonlySet<string>;
    slots?: { fills: ReadonlyMap<string, readonly BodyNode[]>; caller: Context };
  }
  const slotFills = (children: readonly BodyNode[] | undefined): Map<string, BodyNode[]> => {
    const fills = new Map<string, BodyNode[]>();
    for (const child of children ?? []) {
      const name = child.kind === "fill" ? (child.name ?? "") : "";
      const list = fills.get(name) ?? [];
      list.push(...(child.kind === "fill" ? child.children : [child]));
      fills.set(name, list);
    }
    return fills;
  };
  const visit = (
    children: readonly BodyNode[] | undefined,
    parent: ImageHolderEntry | undefined,
    root: string,
    branch: boolean,
    context: Context,
  ): void => {
    const siblings: ImageHolderEntry[] = [];
    const walk = (nodes: readonly BodyNode[] | undefined, inBranch: boolean, at: Context): void => {
      for (const node of nodes ?? []) {
        if (node.kind === "element") {
          const component = componentOf(node.tag, at.seen);
          if (component) {
            walk(component["children"] as BodyNode[] | undefined, inBranch, {
              seen: new Set([...at.seen, node.tag]),
              slots: { fills: slotFills(node.children), caller: at },
            });
            continue;
          }
          const inline = inlineImage(node);
          const entry: ImageHolderEntry = {
            words: elementWords(node as unknown as Record<string, unknown>),
            ...(parent ? { parent } : {}),
            siblings,
            index: siblings.length,
            holds: holdsImage(node as unknown as Record<string, unknown>, new Set()),
            root,
            branch: inBranch,
            ...(inline ? { inline } : {}),
          };
          holders.push(entry);
          siblings.push(entry);
          visit(node.children, entry, root, inBranch, at);
          if (node.templates?.length) {
            visit(node.templates, entry, root, true, at);
          }
        } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
          for (const body of controlFlowBodies(node)) {
            walk(body, true, at);
          }
        } else if (node.kind === "fill") {
          walk(node.children, inBranch, at);
        } else if (node.kind === "slot" && at.slots) {
          walk(at.slots.fills.get(node.name ?? ""), inBranch, at.slots.caller);
        }
      }
    };
    walk(children, branch, context);
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    for (const [name, root] of Object.entries(program?.sparkle?.[kind] ?? {})) {
      visit(
        (root as { children?: BodyNode[] } | undefined)?.children,
        undefined,
        `${kind}:${name}`,
        false,
        { seen: kind === "components" ? new Set([name]) : new Set() },
      );
    }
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
