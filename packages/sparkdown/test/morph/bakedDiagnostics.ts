import { wordedCode, wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";
import type { MorphArtifact } from "../../src/morph/types";

export const bakedDiagnostics = ({ diagnostics }: Pick<MorphArtifact, "diagnostics">) =>
  diagnostics.map((diagnostic) => {
    const { report, code: _code, severity: _severity, message: _message, ...place } = diagnostic;
    return { ...place, code: wordedCode(diagnostic), severity: (report ?? diagnostic).severity!, message: wordedText(diagnostic) };
  });
