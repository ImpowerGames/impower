import type { ProgramAddress } from "../compiler/types/ProgramAddress";
import type { ImageId } from "./VmImages";

export type Verdict =
  | {
      readonly kind: "condition";
      readonly site: ProgramAddress;
      readonly value: boolean;
    }
  | {
      readonly kind: "choice";
      readonly site: ProgramAddress;
      readonly choice: ProgramAddress;
    };

export interface SiteCursor {
  readonly site: ProgramAddress;
  readonly taken: number;
}

export interface DecisionCursors {
  readonly taken: number;
  readonly conditions: readonly SiteCursor[];
  readonly choices: readonly SiteCursor[];
}

export interface VmSearch {
  setDecisions(verdicts: readonly Verdict[]): void;
  extendDecisions(verdicts: readonly Verdict[]): void;
  decisionCursors(): DecisionCursors;
  imageDigest(image: ImageId): string | null;
}
