import { CompilerRestartedError } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";

export const reportUnlessRestarted = (e: unknown) => {
  if (!(e instanceof CompilerRestartedError)) {
    console.error(e);
  }
};
