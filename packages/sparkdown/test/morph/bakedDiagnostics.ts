import type { MorphArtifact } from "../../src/morph/types";
import { coded } from "../reportText";

export const bakedDiagnostics = ({ diagnostics }: Pick<MorphArtifact, "diagnostics">) =>
  diagnostics.map(({ report, code: _code, severity: _severity, message: _message, ...place }) => {
    const { code, severity, values } = report!;
    return { ...place, code, severity, values, message: coded(code, values) };
  });
