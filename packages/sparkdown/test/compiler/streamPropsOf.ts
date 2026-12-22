import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { viewStreams } from "../../src/compiler/syntax/viewStreams";

export const streamPropsOf = (program: SparkProgram, view: string): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(viewStreams(program.sparkle, view)[0]!.props).map(([name, prop]) => [
      name,
      prop.kind === "literal" ? prop.value : prop.kind,
    ]),
  );
