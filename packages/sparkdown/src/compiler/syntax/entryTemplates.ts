import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ElementNode } from "../types/sparkleTypes";
import { CONTENT_TAG, isBuiltInLineKind } from "./contentKinds";
import diagnostics from "./entryTemplates.diagnostics.ts";
import { kindNamedElements } from "./kindNames";
import { addsAfter, droppedEntries, fromWord, templateKinds, templateKindsOf, type DroppedEntry } from "./layoutStreams";
import { isStream, isTemplated, type TemplateCaller } from "./layoutTree";
import { controlFlowBodies, walkLayoutTree } from "./layoutTree";
import { outerElements } from "./outerElements";
import {
  readStreamProp,
  STREAM_PROP_NAMES,
  STREAM_TEMPLATE_PROPS,
  streamPropOf,
  writtenStreamProp,
} from "./streamProps";

type Sparkle = SparkProgram["sparkle"];

const LINE_LIMIT_PROPS = ["variant", "speaker"] as const;

const CAST_IGNORED_PROPS = ["add", "from", "variant"] as const;

export interface EntryTemplateWarning {
  at: object;
  report: Reported;
}

export const propOutsideStream = (prop: string): Reported => report(diagnostics["prop-outside-stream"], { prop });

export const propOutsideStreamTemplate = (prop: string): Reported => report(diagnostics["prop-outside-stream-template"], { prop });

export const limitInsideTemplate = (prop: string): Reported => report(diagnostics["limit-inside-template"], { prop });

export const unknownTemplateFrom = (layout: string, word: string): Reported => report(diagnostics["unknown-template-from"], { layout, word });

export const propOnCastTemplate = (prop: string): Reported =>
  prop === "variant" ? report(diagnostics["variant-on-cast-template"]) : report(diagnostics["stream-prop-on-cast-template"], { prop });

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
  prop: string;
  report: Reported;
}

const streamPropProblems = (node: ElementNode, onStream: boolean): PropProblem[] =>
  STREAM_PROP_NAMES.flatMap((prop) => {
    if (!onStream) {
      return streamPropOf(node, prop) ? [{ prop, report: propOutsideStream(prop) }] : [];
    }
    const written = writtenStreamProp(node, prop);
    return written === undefined || readStreamProp(prop, written).valid
      ? []
      : [{ prop, report: report(diagnostics[`invalid-stream-${prop}`]) }];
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
    ? [...problems, { prop: "clear", report: report(diagnostics["invalid-clear-prop"]) }]
    : problems;
};

const droppedEntryReport = (owner: string, { tag, head }: DroppedEntry, components: object): Reported => {
  if (tag === CONTENT_TAG || Object.hasOwn(components, tag)) {
    return report(diagnostics["component-without-template"], { owner, head });
  }
  const names = head.split(".");
  const kind = names.find(isBuiltInLineKind);
  const classes = names.filter((name) => !isBuiltInLineKind(name));
  const template = `${["template", ...classes].join(".")}${kind ? ` #kind=${kind}` : ""}`;
  return report(diagnostics[isBuiltInLineKind(tag) ? "kind-without-template" : "element-without-template"], { owner, head, template });
};

export function entryTemplateWarnings(root: TemplateRoot, project?: TemplateProject): EntryTemplateWarning[] {
  const warnings: EntryTemplateWarning[] = [];
  const components = project?.components ?? {};
  const propWarning = (node: ElementNode, problem: PropProblem) => {
    const written = Object.hasOwn(node.props ?? {}, problem.prop) ? node.props[problem.prop] : undefined;
    if (written) {
      warnings.push({ at: written, report: problem.report });
    }
  };
  const checkedProps = (node: ElementNode) =>
    (project ? placedStreamPropProblems(node, components) : checkedPropProblems(node)).forEach((problem) => propWarning(node, problem));
  const takesLine = (taken: ReadonlySet<string>) => [...taken].some((name) => project!.takesKind(name));
  const template = (node: ElementNode, owner: string) => {
    checkedProps(node);
    if (owner === "stream" && project) {
      const alreadyReported = kindNamedElements([node], components).length > 0;
      const taken = templateKindsOf(node, components);
      const takesThroughCallers = () => {
        const calls = project.callersOf(node);
        return calls.length === 0 || calls.some(({ caller, around }) => takesLine(templateKinds(node, components, caller, around)));
      };
      const takes = takesLine(taken.kinds) || (taken.readsCaller && takesThroughCallers());
      if (!takes && !alreadyReported) {
        warnings.push({ at: node, report: report(diagnostics["template-kind"]) });
      }
    } else if (owner === "stream") {
      const add = Object.hasOwn(node.props ?? {}, "add") ? node.props["add"] : undefined;
      if (add?.kind === "literal" && !addsAfter(node)) {
        warnings.push({ at: add, report: report(diagnostics["invalid-template-add"]) });
      }
      const from = Object.hasOwn(node.props ?? {}, "from") ? node.props["from"] : undefined;
      const word = fromWord(node);
      if (from?.kind === "literal" && !word) {
        warnings.push({ at: from, report: report(diagnostics["invalid-template-from"]) });
      } else if (from && word && !writtenWords(root.children, (seen) => seen === node).has(word)) {
        warnings.push({ at: from, report: unknownTemplateFrom(root.name, word) });
      }
    } else if (!project) {
      for (const prop of CAST_IGNORED_PROPS) {
        propWarning(node, { prop, report: propOnCastTemplate(prop) });
      }
    }
    list(node.children, true);
  };
  const element = (node: ElementNode, inside: boolean) => {
    checkedProps(node);
    if (!project) {
      for (const prop of STREAM_TEMPLATE_PROPS) {
        propWarning(node, { prop, report: propOutsideStreamTemplate(prop) });
      }
      if (inside) {
        for (const prop of LINE_LIMIT_PROPS) {
          propWarning(node, { prop, report: limitInsideTemplate(prop) });
        }
      }
    }
    if (isTemplated(node)) {
      if (project) {
        for (const dropped of droppedEntries(node)) {
          warnings.push({ at: dropped, report: droppedEntryReport(node.tag, dropped, components) });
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
