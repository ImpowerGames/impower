import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { SparkProgram } from "../../types/SparkProgram";
import type { DefinitionDeclaration } from "../../utils/definitionDeclarationAt";
import type { FieldSources } from "../../utils/definitionFieldSources";

export interface DefinitionPoint {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export interface InspectDefinitionParams extends DefinitionPoint {
  type: string;
}

export type DefinitionTarget = DefinitionDeclaration & {
  inherited?: Record<string, unknown>;
  fields?: FieldSources;
  diagnostic?: string;
  hint?: string;
  unresolved?: true;
  projectRevision?: number;
  scripts?: Record<string, number>;
};

type DefinitionCompilation<T extends DefinitionTarget> = { target: T | null; compileUri: string };

export type DefinitionLookupResult<T extends DefinitionTarget = DefinitionTarget> =
  | T
  | null
  | DefinitionCompilation<T>
  | undefined;

export interface InspectDefinitionResponse<T extends DefinitionTarget = DefinitionTarget> {
  target: T | null;
  compileUri?: string;
  rejected?: true;
}

export type DefinitionResolver = (program: SparkProgram, binding: string) => Record<string, unknown> | undefined;

export function definitionLookupResult<T extends DefinitionTarget>(
  { target, compileUri, rejected }: InspectDefinitionResponse<T>,
): DefinitionLookupResult<T> {
  if (rejected) return undefined;
  return compileUri ? { target, compileUri } : target;
}

export const InspectDefinitionMessage = new MessageProtocolRequestType<
  "compiler/inspectDefinition",
  InspectDefinitionParams,
  InspectDefinitionResponse
>("compiler/inspectDefinition");
