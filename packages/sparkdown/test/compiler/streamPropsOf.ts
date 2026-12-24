import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { layoutStreams } from "../../src/compiler/syntax/layoutStreams";

export const streamPropsOf = (program: SparkProgram, layout: string): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(layoutStreams(program.sparkle, layout)[0]!.props).map(([name, prop]) => [
      name,
      prop.kind === "literal" ? prop.value : prop.kind,
    ]),
  );
