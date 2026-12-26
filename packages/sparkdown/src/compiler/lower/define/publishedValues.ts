import type { LibraryConstant } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/LibraryConstant";
import type { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import {
  holdsContextVariable,
  ResolvedContextValue,
  resolveContextVariables,
  withReadValues,
} from "../../syntax/contextEntries";

export const publishedStruct = (written: object): unknown => {
  const value = withReadValues(written);
  return holdsContextVariable(value) ? resolveContextVariables(value, () => undefined) : value;
};

export const publishedConstant = (value: string | number | boolean, library: LibraryConstant | null): unknown =>
  library ? new ResolvedContextValue(value, () => !library.hidden) : value;

export const publishedReference = (reference: DefinitionReference): unknown =>
  new ResolvedContextValue(reference.definitionName, () => reference.namesDefinition);
