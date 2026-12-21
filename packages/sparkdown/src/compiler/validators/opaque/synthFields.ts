import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import type { SparkProgram } from "../../types/programTypes";

export interface SynthFieldsHost {
  passWork: PassWorkCounter;
  profilerId: string | undefined;
  validateSynthFields(program: SparkProgram): void;
}

export function checkSynthFields(host: SynthFieldsHost, program: SparkProgram): void {
  const uri = program.uri;
  profile("start", host.profilerId, "validateSynthFields", uri);
  host.passWork.pass("validateSynthFields", "keys").evaluated += program.defineBindings?.size ?? 0;
  host.validateSynthFields(program);
  profile("end", host.profilerId, "validateSynthFields", uri);
}
