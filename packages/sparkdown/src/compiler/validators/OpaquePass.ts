import type { SparkProgram } from "../types/SparkProgram";

export interface OpaquePass {
  name: string;
  run(program: SparkProgram): { evaluated: number; reused: number };
  suppresses?: readonly string[];
}
