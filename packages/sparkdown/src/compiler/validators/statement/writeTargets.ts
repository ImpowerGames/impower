import { classifyTextDirective } from "../../syntax/directives";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { ELEMENT_CLOSE_MATCH, ELEMENT_NAMED, ELEMENT_OF_CLASS } from "../tables/layoutElements";

export const WRITE_TARGET_CODE = "write-target";

const hintFor = (target: string, read: ProjectReadView): string => {
  const declared = read.get(ELEMENT_OF_CLASS, target);
  if (declared) {
    return ` \`${declared}\` makes an element of class \`${target}\`, not one named \`${target}\`; name it \`${target} { text }\` to write to it.`;
  }
  const leaf = target.split(".").at(-1) ?? "";
  if (leaf !== target && read.get(ELEMENT_NAMED, leaf)) {
    return ` A write target is one element name, not a path; write to \`${leaf}\`.`;
  }
  const match = read.get(ELEMENT_CLOSE_MATCH, target);
  return match ? ` Did you mean \`${match}\`?` : ` Name a layout element after it, such as \`${target} { text }\`.`;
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
  const written = classified.target.text;
  if (classified.baseTarget) emit(classified.baseTarget, true);
  if (classified.kind === "undeclared") {
    return [
      {
        kind: "diagnostic" as const,
        from: classified.target.from,
        to: classified.target.to,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown" as const,
          value: `No layout element is named \`${classified.baseTarget}\`, so this stays text.${hintFor(classified.baseTarget, read)}`,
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
    if (target) emit(target, true);
    if (!target || read.get(ELEMENT_NAMED, target)) return [];
    const from = node.from + text.indexOf(written);
    return [
      {
        kind: "diagnostic",
        from,
        to: from + written.length,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `No layout element is named \`${target}\`, so this line draws nothing.${hintFor(target, read)}`,
        },
      },
    ];
  },
};
