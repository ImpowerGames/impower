import type { SparkProgram } from "../types/SparkProgram";
import type { BodyNode, ElementNode } from "../types/SparkleNode";
import {
  addsAfter,
  droppedEntries,
  fromWord,
  isTemplated,
  templateKinds,
  templateKindsOf,
  type TemplateCaller,
} from "./layoutStreams";
import { controlFlowBodies, walkLayoutTree } from "./layoutTree";

type Sparkle = SparkProgram["sparkle"];

export const BUILT_IN_LINE_KINDS: readonly string[] = ["dialogue", "action", "title", "heading", "transitional"];

const STREAM_TEMPLATE_PROPS = ["add", "from"] as const;

const LINE_LIMIT_PROPS = ["variant", "speaker"] as const;

const CAST_IGNORED_PROPS = ["add", "from", "variant"] as const;

export interface EntryTemplateWarning {
  at: object;
  code: "template-kind" | "template-prop" | "template-required";
  message: string;
}

export type DroppedForm = "element" | "component" | "property";

export const notTemplate = (owner: string, head: string, form: DroppedForm) => {
  const lead = `A ${owner} makes its entries only from \`template\` elements, so \`${head}\` makes none.`;
  switch (form) {
    case "component":
      return `${lead} Put it inside one: \`template { ${head} { … } }\`.`;
    case "property":
      return `${lead} Put it inside one: \`template { ${head} = … }\`.`;
    default:
      return `${lead} Write \`template.${head}\`.`;
  }
};

export const templateTakesNoLine = () =>
  "This `template` takes no line: it carries no kind of line and holds no element named after one. Name the kind on it, as in `template.dialogue`, or put an element such as `dialogue { text }` inside it.";

export const onlyOnStreamTemplate = (key: string) =>
  `\`#${key}\` only applies to a \`template\` inside a stream.`;

export const notOnCastTemplate = (key: string) =>
  key === "variant"
    ? "`#variant` only applies to a `template` inside a stream. A cast's `template` is chosen by `#speaker` when a character's entry is made, and a style's `#variant=` block still selects the entry by its character's newest line."
    : `\`#${key}\` only applies to a \`template\` inside a stream, so it has no effect on a cast's \`template\`.`;

export const ADD_VALUE =
  "`#add` should be `after`, where the entry is added when its line ends; without `#add` it is added when its line starts\n> e.g. `#add=after`";

export const FROM_VALUE =
  "`#from` names the element the entry starts level with, by its name or one of its classes\n> e.g. `#from=draft`";

export const fromNamesNothing = (layout: string, word: string) =>
  `No element in \`${layout}\` has the name or class \`${word}\`.`;

export const writtenWords = (
  nodes: readonly BodyNode[] | undefined,
  skip: (node: ElementNode, template: boolean) => boolean,
  words = new Set<string>(),
  templates = false,
): Set<string> => {
  for (const node of nodes ?? []) {
    if (node.kind === "element") {
      if (skip(node, templates)) {
        continue;
      }
      if (!templates) {
        words.add(node.tag);
      }
      node.classes.forEach((word) => words.add(word));
      writtenWords(node.templates, skip, words, true);
      writtenWords(node.children, skip, words);
    } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
      controlFlowBodies(node).forEach((body) => writtenWords(body, skip, words));
    } else if (node.kind === "fill") {
      writtenWords(node.children, skip, words);
    }
  }
  return words;
};

export const onlyOnTemplateItself = (key: string) =>
  `\`#${key}\` limits the lines of an entry only on its \`template\`, so it limits nothing on an element inside one.`;

export function entryTemplateWarnings(
  sparkle: Sparkle | undefined,
  kinds: ReadonlySet<string>,
): EntryTemplateWarning[] {
  const warnings: EntryTemplateWarning[] = [];
  const components = sparkle?.components ?? {};
  const propWarning = (node: ElementNode, key: string, message: string) => {
    const prop = Object.hasOwn(node.props ?? {}, key) ? node.props[key] : undefined;
    if (prop) {
      warnings.push({ at: prop, code: "template-prop", message });
    }
  };
  let callers: Map<ElementNode, (TemplateCaller | undefined)[]> | undefined;
  const callersOf = (node: ElementNode): (TemplateCaller | undefined)[] => {
    if (!callers) {
      const found = new Map<ElementNode, (TemplateCaller | undefined)[]>();
      for (const layout of Object.keys(sparkle?.layouts ?? {})) {
        walkLayoutTree(sparkle, layout, ({ node: seen, template }) => {
          if (template?.choice === seen) {
            let list = found.get(seen);
            if (!list) {
              list = [];
              found.set(seen, list);
            }
            list.push(template.slots);
          }
        });
      }
      callers = found;
    }
    return callers.get(node) ?? [];
  };
  const takesLine = (taken: ReadonlySet<string>) => [...taken].some((name) => kinds.has(name));
  const template = (node: ElementNode, owner: string) => {
    if (owner === "stream") {
      const taken = templateKindsOf(node, components);
      const takesThroughCallers = () => {
        const calls = callersOf(node);
        return calls.length === 0 || calls.some((caller) => takesLine(templateKinds(node, components, caller)));
      };
      const takes = takesLine(taken.kinds) || (taken.readsCallerSlot && takesThroughCallers());
      if (!takes) {
        warnings.push({ at: node, code: "template-kind", message: templateTakesNoLine() });
      }
      const add = Object.hasOwn(node.props ?? {}, "add") ? node.props["add"] : undefined;
      if (add && !addsAfter(node)) {
        warnings.push({ at: add, code: "template-prop", message: ADD_VALUE });
      }
      const from = Object.hasOwn(node.props ?? {}, "from") ? node.props["from"] : undefined;
      const word = fromWord(node);
      if (from && !word) {
        warnings.push({ at: from, code: "template-prop", message: FROM_VALUE });
      } else if (from && word && root && !writtenWords(root.children, (seen) => seen === node).has(word)) {
        warnings.push({ at: from, code: "template-prop", message: fromNamesNothing(root.name, word) });
      }
    } else {
      for (const key of CAST_IGNORED_PROPS) {
        propWarning(node, key, notOnCastTemplate(key));
      }
    }
    list(node.children, true);
  };
  const element = (node: ElementNode, inside: boolean) => {
    for (const key of STREAM_TEMPLATE_PROPS) {
      propWarning(node, key, onlyOnStreamTemplate(key));
    }
    if (inside) {
      for (const key of LINE_LIMIT_PROPS) {
        propWarning(node, key, onlyOnTemplateItself(key));
      }
    }
    if (isTemplated(node)) {
      for (const dropped of droppedEntries(node)) {
        warnings.push({
          at: dropped,
          code: "template-required",
          message: notTemplate(
            node.tag,
            dropped.head,
            dropped.scalar ? "property" : Object.hasOwn(components, dropped.tag) ? "component" : "element",
          ),
        });
      }
      node.templates.forEach((child) => template(child, node.tag));
    }
    list(node.children, inside);
  };
  const list = (nodes: readonly BodyNode[] | undefined, inside: boolean): void => {
    for (const node of nodes ?? []) {
      if (node.kind === "element") {
        element(node, inside);
      } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
        controlFlowBodies(node).forEach((body) => list(body, inside));
      } else if (node.kind === "fill") {
        list(node.children, inside);
      }
    }
  };
  let root: { name: string; children?: BodyNode[] } | undefined;
  for (const kind of ["layouts", "screens", "components"] as const) {
    for (const [name, written] of Object.entries(sparkle?.[kind] ?? {})) {
      root = { name, children: (written as { children?: BodyNode[] }).children };
      list(root.children, false);
    }
  }
  return warnings;
}
