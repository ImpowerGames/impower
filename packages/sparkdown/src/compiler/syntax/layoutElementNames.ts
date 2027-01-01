import { ownEntry } from "../../program/startingValueLiterals";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import { CONTENT_TAG, kindOf, TEMPLATE_TAG, takesKindProp, writtenKind } from "./contentKinds";
import { controlFlowBodies } from "./layoutTree";
import { componentBody, lineName } from "./outerElements";
import { MANAGED_LAYOUTS } from "./slotLists";
import { clearMarkOf, type ClearMark } from "./streamProps";
import { layoutKinds } from "./variantLayouts";
import { isUniversalSubject, matchesStyleSubject, parseStyleSubject, subjectAnchor, type StyleSubjectTree } from "./styleSyntax";

const PICTURE_TAGS: ReadonlySet<string> = new Set(["image", "mask"]);

export const CONTENT_TAGS: ReadonlySet<string> = new Set(["text", "stroke", ...PICTURE_TAGS]);

const WRITE_CONTENT_TAGS: ReadonlySet<string> = new Set([CONTENT_TAG, ...CONTENT_TAGS]);

export interface SparkleElementNames {
  named: string[];
  filled: string[];
  classed: [word: string, label: string][];
  content: string[];
  labels: string[];
  tags: string[];
}

export interface StructElementNames {
  named: string[];
  content: string[];
}

const holdsWritten = (node: ElementNode): boolean =>
  directChildElements(node.children).some(({ tag }) => WRITE_CONTENT_TAGS.has(tag));

export const sparkleElementNames = (tree: unknown): SparkleElementNames => {
  const named = new Set<string>();
  const filled = new Set<string>();
  const classed = new Map<string, string>();
  const content = new Set<string>();
  const labels = new Set<string>();
  const tags = new Set<string>();
  const add = (name: string) => {
    (WRITE_CONTENT_TAGS.has(name) ? content : named).add(name);
  };
  const visit = (value: unknown, templated: boolean): void => {
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, templated));
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    const inside = templated || (node["kind"] === "element" && node["tag"] === TEMPLATE_TAG);
    if (node["kind"] === "element") {
      const { tag, name } = node;
      const classes = Array.isArray(node["classes"]) ? node["classes"].filter((c): c is string => typeof c === "string") : [];
      for (const word of [tag, name]) {
        if (typeof word === "string") add(word);
      }
      const kind = takesKindProp(value as ElementNode) ? writtenKind(value as ElementNode) : undefined;
      if (kind) add(kind);
      if (typeof tag === "string") {
        if (!inside && holdsWritten(value as ElementNode)) filled.add(tag);
        tags.add(tag);
        labels.add([tag, ...classes].join(" "));
      }
      for (const word of classes) {
        if (tag === TEMPLATE_TAG) add(word);
        else if (!classed.has(word)) classed.set(word, `${tag}.${classes.join(".")}`);
      }
    }
    Object.values(node).forEach((item) => visit(item, inside));
  };
  visit(tree, false);
  return { named: [...named], filled: [...filled].filter((name) => named.has(name)), classed: [...classed], content: [...content], labels: [...labels], tags: [...tags] };
};

export const structElementNames = (struct: unknown): StructElementNames => {
  const named = new Set<string>();
  const content = new Set<string>();
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      const [name] = key.split(" ");
      if (name) (WRITE_CONTENT_TAGS.has(name) ? content : named).add(name);
      walk(inner);
    }
  };
  walk(struct);
  return { named: [...named], content: [...content] };
};

const tagsByTree = new WeakMap<object, readonly string[]>();

export const elementTagsOf = (tree: object): readonly string[] => {
  let tags = tagsByTree.get(tree);
  if (!tags) {
    tags = sparkleElementNames(tree).tags;
    tagsByTree.set(tree, tags);
  }
  return tags;
};

export const componentsInUse = (sparkle: SparkProgram["sparkle"] | undefined): readonly (readonly [string, ComponentNode])[] => {
  const components = sparkle?.components ?? {};
  const entries = Object.entries(components);
  const authored = entries.filter(([, { builtin }]) => !builtin);
  const used = new Set(authored.map(([name]) => name));
  const visit = (tree: object): void => {
    for (const tag of elementTagsOf(tree)) {
      const component = ownEntry(components, tag);
      if (!component || used.has(tag)) continue;
      used.add(tag);
      visit(component);
    }
  };
  [...Object.values(sparkle?.layouts ?? {}), ...authored.map(([, component]) => component)].forEach(visit);
  return entries.filter(([name]) => used.has(name));
};

const treesInUse = (sparkle: SparkProgram["sparkle"] | undefined): readonly object[] => [
  ...Object.values(sparkle?.layouts ?? {}),
  ...componentsInUse(sparkle).map(([, component]) => component),
];

export const collectLayoutElementNames = (
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutContext: Readonly<Record<string, unknown>> | undefined,
  target: Set<string>,
): void => {
  if (sparkle) {
    for (const tree of treesInUse(sparkle)) {
      for (const name of sparkleElementNames(tree).named) target.add(name);
    }
    for (const layout of Object.keys(sparkle.layouts ?? {})) {
      for (const kind of layoutKinds(sparkle, layout)) target.add(kind);
    }
  }
  for (const entry of Object.values(layoutContext ?? {})) {
    for (const name of structElementNames(entry).named) target.add(name);
  }
};

const elementWords = (node: Record<string, unknown>): string[] =>
  [node["tag"], node["name"], ...(Array.isArray(node["classes"]) ? node["classes"] : [])].filter(
    (word): word is string => typeof word === "string" && word.length > 0,
  );

export const directChildElements = (children: readonly BodyNode[] | undefined): ElementNode[] =>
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

export const waitsForPicture = (node: ElementNode): boolean =>
  !("image" in node.props) &&
  [node, ...directChildElements(node.children)].some(({ tag, props, content }) => tag === "image" && !content && !("image" in props));

export const isEmptyContent = (node: BodyNode): boolean =>
  node.kind === "element" &&
  CONTENT_TAGS.has(node.tag) &&
  !node.content?.length &&
  !node.params?.length &&
  !node.children.length &&
  Object.keys(node.props).length === 0;

const writesContent = ({ tag, content }: ElementNode): boolean =>
  PICTURE_TAGS.has(tag)
    ? Boolean(content?.length)
    : (content ?? []).some((part) => part.kind === "literal" && part.text !== "");

const waitsForContent = (node: ElementNode): boolean =>
  clearMarkOf(node) !== false || node.children.some(isEmptyContent);

export interface LineLimits {
  variant?: string;
  speaker?: string;
}

const lineLimits = ({ props }: ElementNode): LineLimits | undefined => {
  const limits: LineLimits = {};
  for (const key of ["variant", "speaker"] as const) {
    const prop = ownEntry(props, key);
    if (prop?.kind === "literal" && prop.value !== "") limits[key] = String(prop.value);
  }
  return limits.variant || limits.speaker ? limits : undefined;
};

export interface ImageHolderEntry {
  words: string[];
  parent?: ImageHolderEntry;
  siblings: ImageHolderEntry[];
  index: number;
  holds: boolean;
  root: string;
  branch: boolean;
  inline?: "shows" | "none";
  kind?: string;
  written: boolean;
  waits: boolean;
  line: string;
  clears: ClearMark;
  limits?: LineLimits;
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

type Sparkle = NonNullable<SparkProgram["sparkle"]>;

interface HolderContext {
  seen: ReadonlySet<string>;
  slots?: { fills: ReadonlyMap<string, readonly BodyNode[]>; caller: HolderContext };
  layouts: readonly string[];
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

const layoutPlace = (layout: string, branch: boolean, parent?: ImageHolderEntry): ImageHolderEntry => ({
  words: [layout],
  ...(parent ? { parent } : {}),
  siblings: [],
  index: 0,
  holds: false,
  root: `layouts:${layout}`,
  branch,
  written: false,
  waits: false,
  line: layout,
  clears: false,
});

export const imageHoldersIn = (
  kind: "layouts" | "components",
  name: string,
  tree: unknown,
  components: Readonly<Record<string, unknown>>,
  layoutNamed: (name: string) => unknown,
): ImageHolderEntry[] => {
  const holders: ImageHolderEntry[] = [];
  const bodyOf = (node: ElementNode, seen: ReadonlySet<string>): BodyNode[] | undefined => {
    const component = seen.has(node.tag) ? undefined : ownEntry(components, node.tag);
    return component && typeof component === "object" ? componentBody(component as ComponentNode, node) : undefined;
  };
  const placesImage = (children: readonly BodyNode[] | undefined, seen: ReadonlySet<string>): boolean =>
    directChildElements(children).some((child) => {
      if (elementWords(child as unknown as Record<string, unknown>).includes("image")) return true;
      return placesImage(bodyOf(child, seen), new Set([...seen, child.tag]));
    });
  const holdsImage = (node: ElementNode): boolean =>
    placesImage(node.children, new Set()) || placesImage(bodyOf(node, new Set()), new Set([node.tag]));
  const visit = (
    children: readonly BodyNode[] | undefined,
    parent: ImageHolderEntry | undefined,
    root: string,
    branch: boolean,
    context: HolderContext,
  ): void => {
    const siblings: ImageHolderEntry[] = [];
    const visitListed = (layout: string, layouts: readonly string[], inBranch: boolean): void => {
      const tree = MANAGED_LAYOUTS.has(layout) || layouts.includes(layout) ? undefined : layoutNamed(layout);
      if (!tree || typeof tree !== "object") return;
      const place = layoutPlace(layout, inBranch, parent);
      visit((tree as { children?: BodyNode[] }).children, place, place.root, inBranch, {
        seen: new Set(),
        layouts: [...layouts, layout],
      });
    };
    const walk = (nodes: readonly BodyNode[] | undefined, inBranch: boolean, at: HolderContext): void => {
      for (const node of nodes ?? []) {
        if (node.kind === "element") {
          const body = bodyOf(node, at.seen);
          if (body) {
            walk(body, inBranch, {
              seen: new Set([...at.seen, node.tag]),
              slots: { fills: slotFills(node.children), caller: at },
              layouts: at.layouts,
            });
            continue;
          }
          const inline = inlineImage(node);
          const kind = kindOf(node, at.layouts.at(-1));
          const limits = lineLimits(node);
          const entry: ImageHolderEntry = {
            words: elementWords(node as unknown as Record<string, unknown>),
            ...(parent ? { parent } : {}),
            siblings,
            index: siblings.length,
            holds: holdsImage(node),
            root,
            branch: inBranch,
            ...(inline ? { inline } : {}),
            ...(kind ? { kind } : {}),
            written: writesContent(node),
            waits: waitsForContent(node),
            line: lineName(node, at.layouts.at(-1)),
            clears: clearMarkOf(node),
            ...(limits ? { limits } : {}),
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
        } else if (node.kind === "slot" && node.entries) {
          node.entries.forEach((layout) => visitListed(layout, at.layouts, inBranch));
        } else if (node.kind === "slot" && at.slots) {
          walk(at.slots.fills.get(node.name ?? ""), inBranch, at.slots.caller);
        }
      }
    };
    walk(children, branch, context);
  };
  const root = tree as { children?: BodyNode[] } | undefined;
  if (kind === "layouts") {
    const place = layoutPlace(name, false);
    visit(root?.children, place, place.root, false, { seen: new Set(), layouts: [name] });
  } else {
    visit(root && componentBody(root as ComponentNode), undefined, `components:${name}`, false, { seen: new Set([name]), layouts: [] });
  }
  return holders;
};

export const imageHolders = (program: SparkProgram | undefined): ImageHolderEntry[] => {
  const components: Partial<Sparkle["components"]> = program?.sparkle?.components ?? {};
  const layoutNamed = (name: string) => ownEntry(program?.sparkle?.layouts, name);
  return [
    ...Object.entries(program?.sparkle?.layouts ?? {}).flatMap(([name, tree]) => imageHoldersIn("layouts", name, tree, components, layoutNamed)),
    ...componentsInUse(program?.sparkle).flatMap(([name, tree]) => imageHoldersIn("components", name, tree, components, layoutNamed)),
  ];
};

export const layoutNames = (program: SparkProgram | undefined): Set<string> =>
  new Set(
    [...Object.keys(program?.sparkle?.layouts ?? {}), ...Object.keys(program?.context?.["layout"] ?? {})].filter(
      (name) => !name.startsWith("$"),
    ),
  );

export const showingNames = (program: SparkProgram | undefined): Set<string> => {
  const elements = [
    ...treesInUse(program?.sparkle).map(sparkleElementNames),
    ...Object.values(program?.context?.["layout"] ?? {}).map(structElementNames),
  ];
  return new Set(
    [
      ...layoutNames(program),
      ...elements.flatMap(({ named }) => named),
      ...elements.flatMap(({ content }) => content),
      ...Object.keys(program?.sparkle?.layouts ?? {}).flatMap((layout) => [...layoutKinds(program?.sparkle, layout)]),
    ].filter((name) => !name.startsWith("$")),
  );
};
