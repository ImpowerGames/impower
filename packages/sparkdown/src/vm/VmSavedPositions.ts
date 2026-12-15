import type { ProgramAddress } from "../compiler/types/ProgramAddress";

export interface VmSavedPositions {
  savedInstruction(address: ProgramAddress): string | null;
  placeSavedInstruction(saved: string): ProgramAddress | null;
  placedInstructions(addresses: readonly ProgramAddress[]): ProgramAddress[];
  savedStatement(address: ProgramAddress): string | null;
  placeSavedStatement(saved: string): ProgramAddress | null;
}
