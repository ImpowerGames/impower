import { report } from "../../diagnostics/defineDiagnostics.ts";
import { misspeltPicture } from "../../syntax/misspeltPicture";
import { LOWERING_CODE, SYNTAX_ERROR_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";
import diagnostics from "./misspeltPictures.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const MISSPELT_PICTURES: LocalSyntaxRule = {
  name: "misspeltPictures",
  nodes: ["LuauAccessPath"],
  check(node, _script, place) {
    if (!node.text().includes(":")) return [];
    const reference = node.inTree((tree) => misspeltPicture(tree, place.documentText(), (from, to) => place.noteRead(from, to)) ?? null);
    if (reference === null) return [];
    return [
      {
        ...validationDiagnostic(report(diagnostics["picture-without-kind"], { reference }), node.from, node.from + reference.length),
        supersedes: [LOWERING_CODE, SYNTAX_ERROR_CODE],
      },
    ];
  },
};
