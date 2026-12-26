export class CompilerRestartedError extends Error {
  override name = "CompilerRestartedError";
  constructor() {
    super("The compiler's worker was restarted before it answered");
  }
}

export const unlessRestarted = (e: unknown) => {
  if (!(e instanceof CompilerRestartedError)) {
    throw e;
  }
};
