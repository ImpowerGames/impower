import { MORPH_PICK_NONE } from "../../../morph/types";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { pictureNamesOf } from "../../utils/directivePictures";
import { isBuiltinMorphName, morphClauseOf, unknownMorphMessage } from "../../utils/morphClause";
import { readSourceDirective, type SourceDirective } from "../../utils/readDirective";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { pictureNamed, PICTURE_SPEECH, SPEECH_MORPH, type PictureKey } from "../tables/pictureSpeech";
import { viewReader } from "../viewReader";

export const MORPH_CLAUSE_CODES = {
  unknown: "morph-clause-unknown",
  notSpeech: "morph-clause-not-speech",
  unplayed: "morph-clause-unplayed",
} as const;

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
    const report = (code: string, severity: DiagnosticSeverity, message: string) => [
      { kind: "diagnostic" as const, from: value.from, to: value.to, code, severity, message: { kind: "markdown" as const, value: message } },
    ];
    if (!read.has("morph", name)) {
      return report(
        MORPH_CLAUSE_CODES.unknown,
        DiagnosticSeverity.Error,
        unknownMorphMessage(name),
      );
    }
    if (!read.get(SPEECH_MORPH, name)) {
      return report(
        MORPH_CLAUSE_CODES.notSpeech,
        DiagnosticSeverity.Error,
        `\`${name}\` is not a speech morph: a \`morph\` clause picks only among morphs with \`trigger = "speech"\`.`,
      );
    }
    if (picturesOf(directive, read).some((picture) => read.get(PICTURE_SPEECH, picture).includes(name))) return [];
    return report(
      MORPH_CLAUSE_CODES.unplayed,
      DiagnosticSeverity.Warning,
      `\`${name}\` plays on no image in this directive: it does not fit them, or its \`when\` or \`unless\` keeps it off their looks.`,
    );
  },
};
