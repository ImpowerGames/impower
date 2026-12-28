import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ElementNode } from "../types/sparkleTypes";
import { addsAfter, droppedEntries, fromWord, templateKinds, templateKindsOf } from "./layoutStreams";
import { isStream, isTemplated, type TemplateCaller } from "./layoutTree";
import { controlFlowBodies, walkLayoutTree } from "./layoutTree";
import { outerElements } from "./outerElements";
import {
  readStreamProp,
  STREAM_PROP_NAMES,
  STREAM_PROPS,
  STREAM_TEMPLATE_PROPS,
  streamPropOf,
  writtenStreamProp,
  type StreamPropName,
} from "./streamProps";

type Sparkle = SparkProgram["sparkle"];

export const BUILT_IN_LINE_KINDS: readonly string[] = ["dialogue", "action", "title", "heading", "transitional"];

const LINE_LIMIT_PROPS = ["variant", "speaker"] as const;

const CAST_IGNORED_PROPS = ["add", "from", "variant"] as const;

export interface EntryTemplateWarning {
  at: object;
  code: "template-kind" | "template-prop" | "template-required";
  message: string;
}

export type DroppedForm = "element" | "component";

export const notTemplate = (owner: string, head: string, form: DroppedForm) => {
  const lead = `A ${owner} makes its entries only from \`template\` elements, so \`${head}\` makes none.`;
  return form === "component"
    ? `${lead} Put it inside one: \`template { ${head} { … } }\`.`
    : `${lead} Write \`template.${head}\`.`;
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

const STREAM_PROP_TAKES: Readonly<Record<StreamPropName, string>> = {
  advance: "`click`, where each line waits for a click, or `auto`, where each line follows the one before it",
  pause: "a time, how long after a line finishes typing the next one starts",
  replace: "`run`, where each new run replaces the entries of the runs before it",
  carry: "a count, how many of the newest entries stay through a replace and through `[[clear NAME]]`",
  stack:
    "`top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up",
};

export const STREAM_PROP_VALUES: Readonly<Record<StreamPropName, string>> = {
  advance: `\`#advance\` should be ${STREAM_PROP_TAKES.advance}\n> e.g. \`#advance=auto\``,
  pause: `\`#pause\` should be ${STREAM_PROP_TAKES.pause}\n> e.g. \`#pause=0.6s\`, \`#pause=600ms\``,
  replace: `\`#replace\` should be ${STREAM_PROP_TAKES.replace}; without \`#replace\` the stream adds to what it holds\n> e.g. \`#replace=run\``,
  carry: `\`#carry\` should be ${STREAM_PROP_TAKES.carry}\n> e.g. \`#carry=1\``,
  stack: `\`#stack\` should be ${STREAM_PROP_TAKES.stack}\n> e.g. \`#stack=bottom\``,
};

const STREAM_PROP_FALLBACK: Readonly<Record<StreamPropName, string>> = {
  advance: "waits for a click",
  pause: `pauses for \`${STREAM_PROPS.pause.builtIn}\``,
  replace: "adds to what it holds",
  carry: "carries none",
  stack: "stacks from its top",
};

export const refusedStreamProp = (name: StreamPropName, got: string | number): string =>
  `\`#${name}\` got \`${got}\`. It should be ${STREAM_PROP_TAKES[name]}. This stream ${STREAM_PROP_FALLBACK[name]}.`;

export const CLEAR_VALUE =
  "`#clear` should be written with no value, as `#clear=true` or `#clear=false`, or with a value in `{ }`, such as `#clear={flag}`; any other value is ignored\n> e.g. `#clear`";

export const onlyOnStream = (key: string) => `\`#${key}\` only applies to a \`stream\`.`;

export const fromNamesNothing = (layout: string, word: string) =>
  `No element in \`${layout}\` has the name or class \`${word}\`.`;

export const refusedAdd = (got: string | number | boolean): string =>
  `\`#add\` got \`${got}\`. It should be \`after\`, where the entry is added when its line ends. This entry is added when its line starts.`;

export const refusedClear = (got: string): string =>
  `\`#clear\` got ${got}. It should be \`true\` or \`false\`. This element keeps its content.`;

export const UNREAD_CLEAR =
  "`#clear` could not be read at this line, because its value raised an error. This element keeps its content.";

export const refusedFrom = (got: string | number | boolean, layout: string, word: string | undefined): string => {
  const reason =
    word === undefined
      ? "It names the element the entry starts level with, by its name or one of its classes."
      : fromNamesNothing(layout, word);
  return `\`#from\` got \`${got}\`. ${reason} This entry arrives as any entry does.`;
};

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

export interface TemplatePlace {
  caller: TemplateCaller | undefined;
  around: string;
}

export type TemplateCallers = (node: ElementNode) => readonly TemplatePlace[];

export const templateCallers = (sparkle: Sparkle | undefined): TemplateCallers => {
  let callers: Map<ElementNode, TemplatePlace[]> | undefined;
  return (node) => {
    if (!callers) {
      const found = new Map<ElementNode, TemplatePlace[]>();
      for (const layout of Object.keys(sparkle?.layouts ?? {})) {
        walkLayoutTree(sparkle, layout, ({ node: seen, template }) => {
          if (template?.choice === seen) {
            let list = found.get(seen);
            if (!list) {
              list = [];
              found.set(seen, list);
            }
            list.push({ caller: template.slots, around: template.around });
          }
        });
      }
      callers = found;
    }
    return callers.get(node) ?? [];
  };
};

export interface TemplateProject {
  components: NonNullable<Sparkle>["components"];
  takesKind: (kind: string) => boolean;
  callersOf: TemplateCallers;
}

export interface TemplateRoot {
  name: string;
  children?: readonly BodyNode[];
}

interface PropProblem {
  key: string;
  message: string;
}

const streamPropProblems = (node: ElementNode, onStream: boolean): PropProblem[] =>
  STREAM_PROP_NAMES.flatMap((key) => {
    if (!onStream) {
      return streamPropOf(node, key) ? [{ key, message: onlyOnStream(key) }] : [];
    }
    const written = writtenStreamProp(node, key);
    return written === undefined || readStreamProp(key, written).valid ? [] : [{ key, message: STREAM_PROP_VALUES[key] }];
  });

const placedStreamPropProblems = (node: ElementNode, components: NonNullable<TemplateProject["components"]>): PropProblem[] => {
  if (isStream(node)) {
    return [];
  }
  const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
  const outer = component ? outerElements(component, components) : undefined;
  return !outer || outer.reached.length > 0 ? streamPropProblems(node, outer?.reached.some(isStream) ?? false) : [];
};

const checkedPropProblems = (node: ElementNode): PropProblem[] => {
  const problems = isStream(node) ? streamPropProblems(node, true) : [];
  const clear = Object.hasOwn(node.props ?? {}, "clear") ? node.props["clear"] : undefined;
  return clear?.kind === "literal" && typeof clear.value !== "boolean"
    ? [...problems, { key: "clear", message: CLEAR_VALUE }]
    : problems;
};

export function entryTemplateWarnings(root: TemplateRoot, project?: TemplateProject): EntryTemplateWarning[] {
  const warnings: EntryTemplateWarning[] = [];
  const components = project?.components ?? {};
  const propWarning = (node: ElementNode, key: string, message: string) => {
    const prop = Object.hasOwn(node.props ?? {}, key) ? node.props[key] : undefined;
    if (prop) {
      warnings.push({ at: prop, code: "template-prop", message });
    }
  };
  const checkedProps = (node: ElementNode) =>
    (project ? placedStreamPropProblems(node, components) : checkedPropProblems(node)).forEach(({ key, message }) =>
      propWarning(node, key, message),
    );
  const takesLine = (taken: ReadonlySet<string>) => [...taken].some((name) => project!.takesKind(name));
  const template = (node: ElementNode, owner: string) => {
    checkedProps(node);
    if (owner === "stream" && project) {
      const taken = templateKindsOf(node, components);
      const takesThroughCallers = () => {
        const calls = project.callersOf(node);
        return calls.length === 0 || calls.some(({ caller, around }) => takesLine(templateKinds(node, components, caller, around)));
      };
      const takes = takesLine(taken.kinds) || (taken.readsCaller && takesThroughCallers());
      if (!takes) {
        warnings.push({ at: node, code: "template-kind", message: templateTakesNoLine() });
      }
    } else if (owner === "stream") {
      const add = Object.hasOwn(node.props ?? {}, "add") ? node.props["add"] : undefined;
      if (add?.kind === "literal" && !addsAfter(node)) {
        warnings.push({ at: add, code: "template-prop", message: ADD_VALUE });
      }
      const from = Object.hasOwn(node.props ?? {}, "from") ? node.props["from"] : undefined;
      const word = fromWord(node);
      if (from?.kind === "literal" && !word) {
        warnings.push({ at: from, code: "template-prop", message: FROM_VALUE });
      } else if (from && word && !writtenWords(root.children, (seen) => seen === node).has(word)) {
        warnings.push({ at: from, code: "template-prop", message: fromNamesNothing(root.name, word) });
      }
    } else if (!project) {
      for (const key of CAST_IGNORED_PROPS) {
        propWarning(node, key, notOnCastTemplate(key));
      }
    }
    list(node.children, true);
  };
  const element = (node: ElementNode, inside: boolean) => {
    checkedProps(node);
    if (!project) {
      for (const key of STREAM_TEMPLATE_PROPS) {
        propWarning(node, key, onlyOnStreamTemplate(key));
      }
      if (inside) {
        for (const key of LINE_LIMIT_PROPS) {
          propWarning(node, key, onlyOnTemplateItself(key));
        }
      }
    }
    if (isTemplated(node)) {
      if (project) {
        for (const dropped of droppedEntries(node)) {
          warnings.push({
            at: dropped,
            code: "template-required",
            message: notTemplate(
              node.tag,
              dropped.head,
              Object.hasOwn(components, dropped.tag) ? "component" : "element",
            ),
          });
        }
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
  list(root.children, false);
  return warnings;
}
