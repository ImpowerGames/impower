import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { definitionAnnotations, untypedDefinitionKind } from "../../syntax/definitionAnnotations";
import { DiagnosticSeverity, IGNORED_ANNOTATION_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";

export const IGNORED_ANNOTATIONS: LocalSyntaxRule = {
  name: "ignoredAnnotations",
  nodes: ["LuauDefine"],
  check(node) {
    const kind = node.inTree(untypedDefinitionKind);
    if (!kind) return [];
    return definitionAnnotations(node, (from, to) => node.text().slice(from - node.from, to - node.from)).map((annotation) => {
      const written = annotation.text();
      const from = annotation.from + (written.length - written.trimStart().length);
      return {
        kind: "diagnostic",
        from,
        to: from + written.trim().length,
        code: IGNORED_ANNOTATION_CODE,
        severity: DiagnosticSeverity.Warning,
        message: diagnosticMarkup(
          `A type does nothing in a ${kind}, because any property can be added to it. Remove \`${written.trim()}\`.`,
        ),
      };
    });
  },
};
