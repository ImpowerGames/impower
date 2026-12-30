import { readStoryTag } from "../../../display/storyTags";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { CONTENT_TAG, isBuiltInLineKind, KIND_PROP } from "../../syntax/contentKinds";
import { classifyTextDirective } from "../../syntax/directives";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { lineTargetKey } from "../inputTables";
import { ELEMENT_CLOSE_MATCH, ELEMENT_NAMED, ELEMENT_OF_CLASS, LINE_ELEMENT_NAMED } from "../tables/layoutElements";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { LINE_LAYOUT_HOLDS_ELEMENT, TEXT_FALLBACK } from "../tables/layoutTrees";
import diagnostics from "./writeTargets.diagnostics.ts";

export const WRITE_TARGET_CODE = "write-target";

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

const elementTaking = (target: string): string =>
  isBuiltInLineKind(target) ? `${CONTENT_TAG} #${KIND_PROP}=${target} { text }` : `${target} { text }`;

const hintFor = (target: string, read: ProjectReadView): string | undefined => {
  const declared = read.get(ELEMENT_OF_CLASS, target);
  if (declared) {
    return ` \`${declared}\` makes an element of class \`${target}\`, not one named \`${target}\`; ${isBuiltInLineKind(target) ? "write" : "name it"} \`${elementTaking(target)}\` to write to it.`;
  }
  const leaf = target.split(".").at(-1) ?? "";
  if (leaf !== target && read.get(LINE_ELEMENT_NAMED, leaf)) {
    return ` A write target is one element name, not a path; write to \`${leaf}\`.`;
  }
  const match = read.get(ELEMENT_CLOSE_MATCH, target);
  return match ? ` Did you mean \`${match}\`?` : undefined;
};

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
      return [
        {
          kind: "diagnostic" as const,
          from: node.from,
          to: node.to,
          code: WRITE_TARGET_CODE,
          severity: DiagnosticSeverity.Warning,
          message: {
            kind: "markdown" as const,
            value: `This writes to \`${fallback}\`, which the \`${lineTarget}\` layout does not hold, so it is written off screen. Escape with \`\\(\` for literal parentheses, or add \`${fallback}\` to the \`${lineTarget}\` layout.`,
          },
        },
      ];
    }
    return [];
  }
  const written = classified.target!.text;
  if (classified.baseTarget) emit(classified.baseTarget, true);
  if (classified.kind === "undeclared") {
    return [
      {
        kind: "diagnostic" as const,
        from: classified.target!.from,
        to: classified.target!.to,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown" as const,
          value: `No layout element is named \`${classified.baseTarget}\`, so this is read as a bare parenthetical.${hintFor(classified.baseTarget, read) ?? ` ${isBuiltInLineKind(classified.baseTarget) ? "Give it a layout element" : "Name a layout element after it"}, such as \`${elementTaking(classified.baseTarget)}\`.`}`,
        },
      },
    ];
  }
  if (classified.kind === "empty-write") {
    return [
      {
        kind: "diagnostic" as const,
        from: node.from,
        to: node.to,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown" as const,
          value: `\`(write ${written})\` has no text to write. Use \`(erase ${written})\` to empty \`${written}\`, or add text after \`${written}\`.`,
        },
      },
    ];
  }
  if (classified.kind === "erase-with-body" && classified.body) {
    const lead = classified.bodyText.length - classified.bodyText.trimStart().length;
    const trail = classified.bodyText.length - classified.bodyText.trimEnd().length;
    return [
      {
        kind: "diagnostic" as const,
        from: classified.body.from + lead,
        to: classified.body.to - trail,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown" as const,
          value: `\`(erase ${written})\` takes no text after \`${written}\`, so this stays text. Remove the extra text to erase \`${written}\`, or use \`(write ${written} ...)\` to write to it.`,
        },
      },
    ];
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
    const hint = hintFor(target, read);
    if (!hint) {
      return [validationDiagnostic(report(diagnostics["undeclared-line-target"], { target }), from, from + written.length)];
    }
    return [
      {
        kind: "diagnostic",
        from,
        to: from + written.length,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `No layout element is named \`${target}\`, so this line draws nothing.${hint}`,
        },
      },
    ];
  },
};
