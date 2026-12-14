import type { DerivedTable, LocalSyntaxRule, ScriptRule, StatementValidator } from "./contracts";
import { REFERENCE_VALIDATOR } from "./referenceValidator";
import { CHARACTER_ALIAS_TABLE, CHARACTER_NAME_OWNERS } from "./tables/characterNames";
import {
  ASSIGNED_VALUE_TYPE,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  SCHEMA_SCALAR_TYPES,
} from "./tables/declarationExpectations";
import { LAYER_NAME, SPARKLE_LAYER_NAMES, STRUCT_LAYER_NAMES } from "./tables/layerNames";
import { CALLABLE, CLOSE_MATCH, RESOLVED_SELECTOR } from "./tables/lookups";
import { IMAGE_OWNER, PICTURED_CHARACTER, PICTURE_OWNERS } from "./tables/pictureOwners";
import { BUILTIN_GLOBAL_NAMES } from "./script/builtinGlobalNames";
import { FRONT_MATTER_TYPECHECK_MODE } from "./script/frontMatterTypecheckMode";
import { MISPLACED_DECLARATIONS } from "./script/misplacedDeclarations";
import { SCENE_STRUCTURE } from "./script/sceneStructure";
import { START_SCENE_PARAMETERS } from "./script/startSceneParameters";
import { ALIAS_FORM } from "./syntax/aliasForm";
import { BARE_GLUED_VALUES } from "./syntax/bareGluedValues";
import { BUILTIN_TYPE_CONFLICT } from "./syntax/builtinTypeConflict";
import { CUE_VARIANTS } from "./syntax/cueVariants";
import { MORPH_CLAUSE_FORM } from "./syntax/morphClauseForm";
import { SHOWING_POSITION } from "./syntax/showingPosition";
import { STRAY_CLAUSES } from "./syntax/strayClauses";
import { UNNAMED_CLEAR } from "./syntax/unnamedClear";

export const LOCAL_SYNTAX_RULES: readonly LocalSyntaxRule[] = [
  ALIAS_FORM,
  BARE_GLUED_VALUES,
  BUILTIN_TYPE_CONFLICT,
  CUE_VARIANTS,
  MORPH_CLAUSE_FORM,
  SHOWING_POSITION,
  STRAY_CLAUSES,
  UNNAMED_CLEAR,
];

export const SCRIPT_RULES: readonly ScriptRule[] = [
  BUILTIN_GLOBAL_NAMES,
  FRONT_MATTER_TYPECHECK_MODE,
  MISPLACED_DECLARATIONS,
  SCENE_STRUCTURE,
  START_SCENE_PARAMETERS,
];

export const STATEMENT_VALIDATORS: readonly StatementValidator<any, any>[] = [REFERENCE_VALIDATOR];

export const DERIVED_TABLES: readonly DerivedTable<any, any>[] = [
  ASSIGNED_VALUE_TYPE,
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
  RESOLVED_SELECTOR,
  SCHEMA_SCALAR_TYPES,
  SPARKLE_LAYER_NAMES,
  STRUCT_LAYER_NAMES,
];
