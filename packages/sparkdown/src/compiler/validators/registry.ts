import type { DerivedTable, StatementValidator } from "./contracts";
import { REFERENCE_VALIDATOR } from "./referenceValidator";
import { CHARACTER_ALIAS_TABLE, CHARACTER_NAME_OWNERS } from "./tables/characterNames";
import {
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  POSSIBLE_STRING_IDENTIFIERS,
  SCHEMA_SCALAR_TYPES,
} from "./tables/declarationExpectations";
import { LAYER_NAME, SPARKLE_LAYER_NAMES, STRUCT_LAYER_NAMES } from "./tables/layerNames";
import { CALLABLE, CLOSE_MATCH, RESOLVED_SELECTOR } from "./tables/lookups";
import { IMAGE_OWNER, PICTURED_CHARACTER, PICTURE_OWNERS } from "./tables/pictureOwners";

export const STATEMENT_VALIDATORS: readonly StatementValidator<any, any>[] = [REFERENCE_VALIDATOR];

export const DERIVED_TABLES: readonly DerivedTable<any, any>[] = [
  CALLABLE,
  CHARACTER_ALIAS_TABLE,
  CHARACTER_NAME_OWNERS,
  CLOSE_MATCH,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  IMAGE_OWNER,
  LAYER_NAME,
  PICTURE_OWNERS,
  PICTURED_CHARACTER,
  POSSIBLE_STRING_IDENTIFIERS,
  RESOLVED_SELECTOR,
  SCHEMA_SCALAR_TYPES,
  SPARKLE_LAYER_NAMES,
  STRUCT_LAYER_NAMES,
];
