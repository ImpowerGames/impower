import { readStoryTag } from "../../../display/storyTags";
import { isBuiltInLineKind } from "../../syntax/contentKinds";
import { classifyTextDirective } from "../../syntax/directives";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { lineTargetKey } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { ELEMENT_CLOSE_MATCH, ELEMENT_NAMED, ELEMENT_OF_CLASS, LINE_ELEMENT_NAMED } from "../tables/layoutElements";
import { LINE_LAYOUT_HOLDS_ELEMENT, TEXT_FALLBACK } from "../tables/layoutTrees";
import diagnostics from "./writeTargets.diagnostics.ts";

const LINE_TARGET_OF_NODE: Readonly<Record<string, string>> = {
  BlockDialogue: "dialogue",
  InlineDialogue: "dialogue",
  BlockAction: "action",
  InlineAction: "action",
  ImplicitAction: "action",
  BlockHeading: "heading",
  InlineHeading: "heading",
  BlockTitle: "title",
  InlineTitle: "title",
  BlockTransitional: "transitional",
  InlineTransitional: "transitional",
};

const LINE_SCOPES: ReadonlySet<string> = new Set([
  "LineEnd",
  "ActionLineEnd",
  "BlockLineContinue",
  "BlockActionLineContinue",
]);

const findWriteTarget = (root: NodeView): string | undefined => {
  const stack: NodeView[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.name === "WriteTarget") {
      return cur.text().trim().split("#")[0] || undefined;
    }
    const children = cur.children();
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  return undefined;
};

const lineTargetOf = (node: NodeView): string | undefined => {
  for (let cur = node.parent; cur; cur = cur.parent) {
    const mapped = LINE_TARGET_OF_NODE[cur.name];
    if (mapped) return mapped;
    if (cur.name === "BlockWrite" || cur.name === "InlineWrite") {
      return findWriteTarget(cur);
    }
  }
  return undefined;
};

const isHiddenBySuppressTag = (node: NodeView): boolean => {
  let scope: NodeView | null = null;
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (LINE_SCOPES.has(cur.name)) {
      scope = cur;
      break;
    }
  }
  if (!scope) return false;
  let hidden = false;
  const walk = (cur: NodeView): boolean => {
    if (cur.from >= node.from) return true;
    if (cur.name === "TextDirective") return false;
    if (cur.name === "TextCommand" && cur.to <= node.from) {
      const tag = readStoryTag(cur.text().slice(1, -1));
      if (tag.known) {
        if (tag.name === "!") hidden = !tag.closes;
        else if (tag.name === "/!") hidden = false;
      }
      return false;
    }
    if (
      (cur.name === "Newline" || cur.name === "Break" || cur.name === "Carry") &&
      cur.to <= node.from
    ) {
      hidden = false;
      return false;
    }
    for (const child of cur.children()) {
      if (walk(child)) return true;
    }
    return false;
  };
  walk(scope);
  return hidden;
};

const UNKNOWN_TARGETS = {
  parenthetical: {
    unknown: diagnostics["unknown-write-target"],
    match: diagnostics["unknown-write-target-with-match"],
    class: diagnostics["class-as-write-target"],
    kind: diagnostics["kind-as-write-target"],
    kindClass: diagnostics["kind-class-as-write-target"],
    path: diagnostics["path-as-write-target"],
  },
  line: {
    unknown: diagnostics["undeclared-line-target"],
    match: diagnostics["unknown-line-target-with-match"],
    class: diagnostics["class-as-line-target"],
    kind: diagnostics["undeclared-line-target"],
    kindClass: diagnostics["kind-class-as-line-target"],
    path: diagnostics["path-as-line-target"],
  },
} as const;

function unknownTarget(target: string, writtenAs: keyof typeof UNKNOWN_TARGETS, read: ProjectReadView): Reported {
  const entries = UNKNOWN_TARGETS[writtenAs];
  const isKind = isBuiltInLineKind(target);
  const declared = read.get(ELEMENT_OF_CLASS, target);
  if (declared) return report(isKind ? entries.kindClass : entries.class, { target, element: declared });
  const leaf = target.split(".").at(-1) ?? "";
  if (leaf !== target && read.get(LINE_ELEMENT_NAMED, leaf)) return report(entries.path, { target, element: leaf });
  const match = read.get(ELEMENT_CLOSE_MATCH, target);
  return match ? report(entries.match, { target, match }) : report(isKind ? entries.kind : entries.unknown, { target });
}

const checkTextDirective = (
  node: NodeView,
  read: ProjectReadView,
  emit: (key: string, fact: true) => void,
) => {
  const full = node.text();
  const classified = classifyTextDirective(
    node,
    (from, to) => full.slice(from - node.from, to - node.from),
    (name) => Boolean(read.get(ELEMENT_NAMED, name)),
  );
  if (!classified) return [];
  if (classified.kind === "bare") {
    const fallback = read.get(TEXT_FALLBACK, "");
    if (!fallback || !read.get(ELEMENT_NAMED, fallback)) return [];
    emit(fallback, true);
    if (isHiddenBySuppressTag(node)) return [];
    const lineTarget = lineTargetOf(node);
    if (lineTarget && !read.get(LINE_LAYOUT_HOLDS_ELEMENT, [lineTarget, fallback])) {
      return [validationDiagnostic(report(diagnostics["write-outside-layout"], { target: fallback, layout: lineTarget }), node.from, node.to)];
    }
    return [];
  }
  const written = classified.target!.text;
  if (classified.baseTarget) emit(classified.baseTarget, true);
  if (classified.kind === "undeclared") {
    return [validationDiagnostic(unknownTarget(classified.baseTarget, "parenthetical", read), classified.target!.from, classified.target!.to)];
  }
  if (classified.kind === "empty-write") {
    return [validationDiagnostic(report(diagnostics["empty-write"], { target: written }), node.from, node.to)];
  }
  if (classified.kind === "erase-with-body" && classified.body) {
    const lead = classified.bodyText.length - classified.bodyText.trimStart().length;
    const trail = classified.bodyText.length - classified.bodyText.trimEnd().length;
    return [validationDiagnostic(report(diagnostics["text-after-erase"], { target: written }), classified.body.from + lead, classified.body.to - trail)];
  }
  return [];
};

export const WRITE_TARGETS: StatementValidator<NodeView, true> = {
  name: "write-targets",
  items: { nodes: ["WriteTarget", "TextDirective"] },
  check(node, read, emit) {
    if (node.name === "TextDirective") {
      return checkTextDirective(node, read, emit);
    }
    const text = node.text();
    const written = text.trim();
    const target = written.split("#")[0] ?? "";
    if (target) {
      emit(target, true);
      emit(lineTargetKey(target), true);
    }
    if (!target || read.get(LINE_ELEMENT_NAMED, target)) return [];
    const from = node.from + text.indexOf(written);
    return [validationDiagnostic(unknownTarget(target, "line", read), from, from + written.length)];
  },
};
