import { readTextDirectiveNode } from "../../syntax/directives";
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
  const parts = readTextDirectiveNode(node, (from, to) =>
    full.slice(from - node.from, to - node.from),
  );
  if (!parts) return [];
  const written = parts.target.text;
  const target = written.split("#")[0] ?? "";
  if (target) emit(target, true);
  if (!target || !read.get(ELEMENT_NAMED, target)) {
    return [
      {
        kind: "diagnostic" as const,
        from: parts.target.from,
        to: parts.target.to,
        code: WRITE_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown" as const,
          value: `No layout element is named \`${target}\`, so this stays text.${hintFor(target, read)}`,
        },
      },
    ];
  }
  if (parts.control.text === "write") {
    const bodyText = parts.body
      ? full.slice(parts.body.from - node.from, parts.body.to - node.from)
      : "";
    if (!bodyText.trim()) {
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
  } else if (parts.control.text === "erase" && parts.body) {
    const bodyText = full.slice(parts.body.from - node.from, parts.body.to - node.from);
    if (bodyText.trim()) {
      const lead = bodyText.length - bodyText.trimStart().length;
      const trail = bodyText.length - bodyText.trimEnd().length;
      return [
        {
          kind: "diagnostic" as const,
          from: parts.body.from + lead,
          to: parts.body.to - trail,
          code: WRITE_TARGET_CODE,
          severity: DiagnosticSeverity.Warning,
          message: {
            kind: "markdown" as const,
            value: `\`(erase ${written})\` takes no text after \`${written}\`, so this stays text. Remove the extra text to erase \`${written}\`, or use \`(write ${written} ...)\` to write to it.`,
          },
        },
      ];
    }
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
