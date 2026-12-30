import { MORPH_PICK_NONE } from "../../../morph/types";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { pictureNamesOf } from "../../syntax/directives";
import { isBuiltinMorphName, morphClauseOf } from "../../syntax/directives";
import { readSourceDirective, type SourceDirective } from "../../syntax/directives";
import directiveDiagnostics from "../../syntax/directives.diagnostics.ts";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { pictureNamed, PICTURE_SPEECH, SPEECH_MORPH, type PictureKey } from "../tables/pictureSpeech";
import { viewReader } from "../viewReader";
import diagnostics from "./morphClauses.diagnostics.ts";

const picturesOf = (directive: SourceDirective, read: ProjectReadView): PictureKey[] =>
  directive.names.flatMap((word) => {
    const names = pictureNamesOf(word.text);
    const filtered = names?.filtered === undefined ? undefined : pictureNamed(read, names.filtered);
    const picture = filtered ?? (names ? pictureNamed(read, names.base) : undefined);
    return picture ? [picture] : [];
  });

export const MORPH_CLAUSES: StatementValidator<NodeView> = {
  name: "morph-clauses",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    const value = directive && morphClauseOf(directive)?.value;
    if (!directive || !value) return [];
    const name = value.text;
    if (name === MORPH_PICK_NONE || name === "=" || isBuiltinMorphName(name)) return [];
    if (!read.has("morph", name)) {
      return [validationDiagnostic(report(directiveDiagnostics["morph-clause-unknown"], { name }), value.from, value.to)];
    }
    if (!read.get(SPEECH_MORPH, name)) return [validationDiagnostic(report(diagnostics["morph-clause-not-speech"], { name }), value.from, value.to)];
    if (picturesOf(directive, read).some((picture) => read.get(PICTURE_SPEECH, picture).includes(name))) return [];
    return [validationDiagnostic(report(diagnostics["morph-clause-unplayed"], { name }), value.from, value.to)];
  },
};
