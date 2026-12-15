import type { ProgramAddress } from "../compiler/types/ProgramAddress";
import type { ConditionTaken } from "./VmRunning";

export interface Diagnostic {
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly address: ProgramAddress | null;
}

export interface DeclarationDiagnostic extends Diagnostic {
  readonly declaration: ProgramAddress;
  readonly global: number;
}

export interface Declared {
  readonly diagnostics: readonly DeclarationDiagnostic[];
  readonly conditions: readonly ConditionTaken[];
}
