import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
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

export const WRITE_TARGETS: StatementValidator<NodeView, true> = {
  name: "write-targets",
  items: { nodes: ["WriteTarget"] },
  check(node, read, emit) {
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
