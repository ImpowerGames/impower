import type { File } from "./programTypes";
import type { StartingValues } from "../../program/startingValueLiterals";
import type { SourceMetadata } from "../../runtime/Error";
import type { StructDefinitionTable } from "../../runtime/StructDefinition";

export interface SparkdownCompilerConfig {
  definitions?: SparkdownCompilerDefinitions;
  files?: File[];
  skipValidation?: boolean;
  useBuiltinsPrelude?: boolean;
  seedBuiltinsIntoStory?: boolean;
  stripImageData?: boolean;
  workspace?: string;
  mainScriptFilename?: string;
  uriPathsAsWritten?: boolean;
  startFrom?: { file: string; line: number };
  startingValues?: StartingValues;
}

export interface SparkdownCompilerDefinitions {
  builtins?: {
    [type: string]: {
      [name: string]: any;
    };
  };
  optionals?: {
    [type: string]: {
      [name: string]: any;
    };
  };
  schemas?: {
    [type: string]: {
      [name: string]: any;
    };
  };
  descriptions?: {
    [type: string]: {
      [name: string]: any;
    };
  };
}

export interface SparkdownCompilerState {
  defaultDefinitions?: { [type: string]: any };
  produced?: boolean;
  structDefinitions?: StructDefinitionTable;
  projectScripts?: string[];
  sparkleDeclaredAt?: Map<string, { uri: string; source: SourceMetadata }>;
  fileResolutionState?: {
    currentParentUri: string;
    runStack?: string[];
    runDeclared?: Set<string>;
    runFiles?: Map<string, string>;
  };
}

export interface SparkdownRuntimeFormat {
  root?: any;
  structDefs?: { [type: string]: { [name: string]: any } };
}
