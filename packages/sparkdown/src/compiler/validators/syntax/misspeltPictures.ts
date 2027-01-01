import { report } from "../../diagnostics/defineDiagnostics.ts";
import valueDiagnostics from "../../lower/define/configDefineEval.diagnostics.ts";
import luauSyntaxDiagnostics from "../../syntax/luauSyntax.diagnostics.ts";
import { misspeltPicture } from "../../syntax/misspeltPicture";
import { LOWERING_CODE, SYNTAX_ERROR_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./misspeltPictures.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const SUPERSEDED: readonly string[] = [
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  ...Object.keys(luauSyntaxDiagnostics),
  valueDiagnostics["logic-in-property-string"].code,
  valueDiagnostics["logic-in-property-text"].code,
  valueDiagnostics["invalid-property-reference"].code,
];

export const MISSPELT_PICTURES: LocalSyntaxRule = {
  name: "misspeltPictures",
  nodes: ["LuauAccessPath"],
  check(node, _script, place) {
    const reference = node.inTree((tree) => misspeltPicture(tree, place.documentText(), (from, to) => place.noteRead(from, to)) ?? null);
    if (reference === null) return [];
    return [
      {
        ...validationDiagnostic(report(diagnostics["picture-without-kind"], { reference }), node.from, node.from + reference.length),
        supersedes: SUPERSEDED,
      },
    ];
  },
};
