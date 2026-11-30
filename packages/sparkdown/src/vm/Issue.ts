import type { ProgramAddress } from "../compiler/types/ProgramAddress";

export interface Issue {
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly address: ProgramAddress | null;
}

export interface DeclarationIssue extends Issue {
  readonly declaration: ProgramAddress;
  readonly global: number;
}

export interface Declared {
  readonly issues: readonly DeclarationIssue[];
}
