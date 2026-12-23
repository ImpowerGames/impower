import type { SparkProgram } from "../types/programTypes";

export interface OpaquePass {
  name: string;
  run(program: SparkProgram): { evaluated: number; reused: number };
  suppresses?: readonly string[];
}
