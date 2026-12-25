import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { amendRejection } from "../../syntax/amendHeaders";
import { definitionAnnotations, isRepeatedOpenType, untypedDefinitionKind } from "../../syntax/definitionAnnotations";
import { DiagnosticSeverity, IGNORED_ANNOTATION_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";

export const IGNORED_ANNOTATIONS: LocalSyntaxRule = {
  name: "ignoredAnnotations",
  nodes: ["LuauDefine"],
  check(node) {
    if (node.inTree(amendRejection)) return [];
    const kind = node.inTree(untypedDefinitionKind);
    const annotations = definitionAnnotations(node, (from, to) => node.text().slice(from - node.from, to - node.from));
    return (kind ? annotations : annotations.filter(isRepeatedOpenType)).map((annotation) => {
      const written = annotation.text();
      const from = annotation.from + (written.length - written.trimStart().length);
      return {
        kind: "diagnostic",
        from,
        to: from + written.trim().length,
        code: IGNORED_ANNOTATION_CODE,
        severity: DiagnosticSeverity.Warning,
        message: diagnosticMarkup(
          kind
            ? `A type does nothing in a ${kind}, because any property can be added to it. Remove \`${written.trim()}\`.`
            : `A \`...\` above already gives a type to the properties added here, so this one does nothing. Remove \`...${written.trim()}\`.`,
        ),
      };
    });
  },
};
