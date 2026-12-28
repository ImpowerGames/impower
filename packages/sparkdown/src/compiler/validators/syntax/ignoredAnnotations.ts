import { report } from "../../diagnostics/defineDiagnostics.ts";
import { amendRejection } from "../../syntax/amendHeaders";
import { definitionAnnotations, isRepeatedOpenType, untypedDefinitionKind } from "../../syntax/definitionAnnotations";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./ignoredAnnotations.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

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
      const type = written.trim();
      const ignored = kind ? report(diagnostics["type-in-untyped-definition"], { kind, type }) : report(diagnostics["repeated-open-type"], { type });
      return validationDiagnostic(ignored, from, from + type.length);
    });
  },
};
