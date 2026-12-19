import { SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";

export interface SparkdownConfiguration extends SparkdownCompilerConfig {
  editor?: { autoRenameFiles?: boolean };
}
