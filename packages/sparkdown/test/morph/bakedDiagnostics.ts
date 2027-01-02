import type { MorphArtifact } from "../../src/morph/types";
import { coded } from "../reportText";

export const bakedDiagnostics = ({ diagnostics }: Pick<MorphArtifact, "diagnostics">) =>
  diagnostics.map(({ report: { code, severity, values }, ...place }) => ({ ...place, code, severity, values, message: coded(code, values) }));
