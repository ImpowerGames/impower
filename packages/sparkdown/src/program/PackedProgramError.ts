export type PackedProgramProblem =
  | "not-a-packed-program"
  | "unknown-version"
  | "truncated"
  | "malformed"
  | "out-of-range"
  | "wrong-base"
  | "unpackable";

export class PackedProgramError extends Error {
  constructor(
    readonly problem: PackedProgramProblem,
    message: string,
  ) {
    super(message);
    this.name = "PackedProgramError";
  }
}
