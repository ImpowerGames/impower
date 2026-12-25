import type { LibraryConstant } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/LibraryConstant";
import type { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import { ResolvedContextValue } from "../../syntax/contextEntries";

export const publishedConstant = (value: string | number | boolean, library: LibraryConstant | null): unknown =>
  library ? new ResolvedContextValue(value, () => !library.hidden) : value;

export const publishedReference = (reference: DefinitionReference): unknown =>
  new ResolvedContextValue(reference.definitionName, () => reference.namesDefinition);
