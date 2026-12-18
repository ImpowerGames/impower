import { DiagnosticSeverity, type SparkDiagnostic } from "../types/SparkDiagnostic";
import { LANGUAGE_NAME } from "./languageName";

export const assetCollisionDiagnostic = (
  otherUri: string,
  type: string,
  name: string,
): SparkDiagnostic => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return {
    range,
    severity: DiagnosticSeverity.Warning,
    message: {
      value: `Asset name collision: \`${name}\` (${type}) is provided by more than one file. Asset names are shared across the project, so a script that references \`${name}\` is ambiguous — rename or remove one of the files.`,
      kind: "markdown",
    },
    relatedInformation: [{ location: { uri: otherUri, range }, message: `also provides \`${name}\`` }],
    source: LANGUAGE_NAME,
  };
};
