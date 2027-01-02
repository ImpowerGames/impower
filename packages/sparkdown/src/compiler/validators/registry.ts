import { PROJECT_DECIDED_CODES } from "../diagnostics/loweringDiagnostics";
import type { DerivedTable, GroupValidator, LocalSyntaxRule, ProjectCheck, ScriptRule, StatementValidator } from "./contracts";
import { REFERENCE_VALIDATOR } from "./referenceValidator";
import { CHARACTER_ALIAS_TABLE, CHARACTER_NAME_OWNERS } from "./tables/characterNames";
import {
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  SCHEMA_SCALAR_TYPES,
  WRITTEN_VALUE_TYPE,
} from "./tables/declarationExpectations";
import { LAYER_NAME, SPARKLE_LAYER_NAMES, STRUCT_LAYER_NAMES } from "./tables/layerNames";
import { CALLABLE, CLOSE_MATCH, RESOLVED_SELECTOR } from "./tables/lookups";
import { IMAGE_OWNER, PICTURED_CHARACTER, PICTURE_OWNERS } from "./tables/pictureOwners";
import { BUILTIN_GLOBAL_NAMES } from "./script/builtinGlobalNames";
import { CONFIG_UI_SCALING } from "./script/configUiScaling";
import { FRONT_MATTER_LINES } from "./script/frontMatterLines";
import { FRONT_MATTER_TYPECHECK_MODE } from "./script/frontMatterTypecheckMode";
import { MISPLACED_DECLARATIONS } from "./script/misplacedDeclarations";
import { OPEN_BLOCKS } from "./script/openBlocks";
import { OPEN_MARK_IN_TABLE } from "./script/openMarkInTable";
import { SCENE_STRUCTURE } from "./script/sceneStructure";
import { START_SCENE_PARAMETERS } from "./script/startSceneParameters";
import { AMEND_TARGETS } from "./statement/amendTargets";
import { AT_RULE_LISTS, BREAKPOINTS } from "./statement/atRuleLists";
import { CLEAR_ANIMATIONS } from "./statement/clearAnimations";
import { CLEAR_TARGETS } from "./statement/clearTargets";
import { CUTSCENE_PLACE } from "./statement/cutscenePlace";
import { DEFINE_KINDS } from "./statement/defineKinds";
import { DEFINITION_PROPERTIES } from "./statement/definitionProperties";
import { DEFINITION_VALUES } from "./statement/definitionValues";
import { INITIAL_LAYOUTS } from "./statement/initialLayouts";
import { MORPH_CLAUSES } from "./statement/morphClauses";
import { PICTURE_CYCLES, PICTURE_DEFINES, PICTURE_LOOK, PICTURE_LOOK_FINDINGS, PICTURE_REFERENCES, PICTURE_VOCABULARY } from "./statement/pictureLooks";
import { UNREFERENCED_COLLISIONS } from "./project/assetCollisions";
import { COMPONENT_USES, ENTRY_TEMPLATES, KIND_NAMES, KIND_PROPS, LAYOUT_VARIANT_CLAIMS, LAYOUT_VARIANT_LIMITS, MAIN_DOUBLES, SPEAKER_NAMES, SWAP_PLACES, VARIANT_LAYOUTS } from "./project/layoutChecks";
import { OPEN_PATHS } from "./statement/openPaths";
import { DEFINITION_HEADERS, REDEFINITIONS } from "./statement/redefinitions";
import { SHOWING_NAMES } from "./statement/showingNames";
import { SLOT_CYCLES, SLOT_KINDS } from "./statement/slotLists";
import { START_SCENE, SCENE_DECLARED } from "./statement/startScene";
import { STORY_TAGS } from "./statement/storyTags";
import { STYLE_IMAGE_HOLDERS } from "./statement/styleImageHolders";
import { PART_STYLES, STYLE_USES } from "./statement/styleNames";
import { TYPEWRITER_EFFECTS } from "./statement/typewriterEffects";
import { NAME_USES, UNIQUE_NAMES } from "./statement/uniqueNames";
import { UNSEEN_HIDES } from "./statement/unseenHides";
import { USING_LINES } from "./statement/usingLines";
import { WRITE_TARGETS } from "./statement/writeTargets";
import { ALIAS_FORM } from "./syntax/aliasForm";
import { AMEND_HEADER_FORM } from "./syntax/amendHeaderForm";
import { BARE_GLUED_VALUES } from "./syntax/bareGluedValues";
import { BUILTIN_TYPE_CONFLICT } from "./syntax/builtinTypeConflict";
import { CHARACTER_NAMED_NONE } from "./syntax/characterNamedNone";
import { CUE_VARIANTS } from "./syntax/cueVariants";
import { DIRECTIVE_ILLEGAL_CHAR, DIRECTIVE_SYNTAX, UNCLOSED_DIRECTIVE } from "./syntax/directiveSyntax";
import { HYPHENATED_NAMES } from "./syntax/hyphenatedNames";
import { IGNORED_ANNOTATIONS } from "./syntax/ignoredAnnotations";
import { MISSPELT_PICTURES } from "./syntax/misspeltPictures";
import { MORPH_CLAUSE_FORM } from "./syntax/morphClauseForm";
import { NAMED_OPTION_TEXT } from "./syntax/namedOptionText";
import { SELECTOR_SYNTAX } from "./syntax/selectorSyntax";
import { SHOWING_POSITION } from "./syntax/showingPosition";
import { SPARKLE_PROP_SYNTAX, SPARKLE_TREE_SYNTAX } from "./syntax/sparkleSyntax";
import { STORE_SYNTAX } from "./syntax/storeSyntax";
import { HEADER_TRAILING_TEXT, STORY_TAG_SYNTAX, UNCLOSED_BLOCK_COMMENT, UNCLOSED_FRONT_MATTER } from "./syntax/storyTextSyntax";
import { STRAY_CLAUSES } from "./syntax/strayClauses";
import { TEXT_AFTER_KEYWORD } from "./syntax/keywordLines";
import { UNFINISHED_PICTURE_OPTION } from "./syntax/unfinishedPictureOption";
import { UNNAMED_CLEAR } from "./syntax/unnamedClear";
import { USING_LINE_FORM } from "./syntax/usingLineForm";
import { KIND_REACHED, TYPES_OF_NAME } from "./tables/defineKinds";
import { KNOWN_PROPERTIES, PROPERTY_PATHS, RECURSIVE_TYPES } from "./tables/definitionProperties";
import { CONTENT_NAMED, ELEMENT_CLOSE_MATCH, ELEMENT_LABEL, ELEMENT_NAMED, ELEMENT_OF_CLASS, LAYOUT_KINDS, LAYOUT_NAMED, LINE_ELEMENT_NAMED, LINE_NAMES, REACHED_COMPONENTS, SHOWING_NAMED, SPARKLE_ELEMENTS, STRUCT_ELEMENTS, UNUSED_BUILTIN_COMPONENTS } from "./tables/layoutElements";
import { CLEARS_NO_STREAM, CUTSCENE_HOLDS_IMAGE, IMAGE_HOLDERS, LINE_LAYOUT_HOLDS_ELEMENT, SUBJECT_HOLDS_IMAGE, TEXT_FALLBACK } from "./tables/layoutTrees";
import { NAME_KINDS } from "./tables/nameKinds";
import { PART_HOLDERS } from "./tables/partHolders";
import { PICTURE_SPEECH, SPEECH_MORPH } from "./tables/pictureSpeech";
import {
  LAYOUT_LIST,
  LAYOUT_LIST_CYCLE,
  LAYOUT_PATHS,
  LAYOUT_PATHS_TO,
  LAYOUTS_LISTING,
  LAYOUTS_REACHED,
  LAYOUTS_SHOWN_WITH,
} from "./tables/slotLists";

export const LOCAL_SYNTAX_RULES: readonly LocalSyntaxRule[] = [
  ALIAS_FORM,
  AMEND_HEADER_FORM,
  BARE_GLUED_VALUES,
  BUILTIN_TYPE_CONFLICT,
  CHARACTER_NAMED_NONE,
  CUE_VARIANTS,
  DIRECTIVE_ILLEGAL_CHAR,
  DIRECTIVE_SYNTAX,
  HEADER_TRAILING_TEXT,
  HYPHENATED_NAMES,
  IGNORED_ANNOTATIONS,
  MISSPELT_PICTURES,
  MORPH_CLAUSE_FORM,
  NAMED_OPTION_TEXT,
  SELECTOR_SYNTAX,
  SHOWING_POSITION,
  SPARKLE_PROP_SYNTAX,
  SPARKLE_TREE_SYNTAX,
  STORE_SYNTAX,
  STORY_TAG_SYNTAX,
  STRAY_CLAUSES,
  TEXT_AFTER_KEYWORD,
  UNCLOSED_BLOCK_COMMENT,
  UNCLOSED_DIRECTIVE,
  UNCLOSED_FRONT_MATTER,
  UNFINISHED_PICTURE_OPTION,
  UNNAMED_CLEAR,
  USING_LINE_FORM,
];

export const SCRIPT_RULES: readonly ScriptRule[] = [
  BUILTIN_GLOBAL_NAMES,
  CONFIG_UI_SCALING,
  FRONT_MATTER_LINES,
  FRONT_MATTER_TYPECHECK_MODE,
  MISPLACED_DECLARATIONS,
  OPEN_BLOCKS,
  OPEN_MARK_IN_TABLE,
  SCENE_STRUCTURE,
  START_SCENE_PARAMETERS,
];

export const STATEMENT_VALIDATORS: readonly StatementValidator<any, any>[] = [
  REFERENCE_VALIDATOR,
  AMEND_TARGETS,
  AT_RULE_LISTS,
  CLEAR_ANIMATIONS,
  CLEAR_TARGETS,
  CUTSCENE_PLACE,
  DEFINE_KINDS,
  DEFINITION_HEADERS,
  DEFINITION_PROPERTIES,
  DEFINITION_VALUES,
  INITIAL_LAYOUTS,
  MORPH_CLAUSES,
  NAME_USES,
  OPEN_PATHS,
  PICTURE_DEFINES,
  PICTURE_REFERENCES,
  SHOWING_NAMES,
  SLOT_CYCLES,
  START_SCENE,
  STORY_TAGS,
  STYLE_IMAGE_HOLDERS,
  STYLE_USES,
  TYPEWRITER_EFFECTS,
  UNSEEN_HIDES,
  USING_LINES,
  WRITE_TARGETS,
];

export const PROJECT_CHECKS: readonly ProjectCheck<any>[] = [PICTURE_VOCABULARY, VARIANT_LAYOUTS, SPEAKER_NAMES, ENTRY_TEMPLATES, COMPONENT_USES, KIND_NAMES, KIND_PROPS, MAIN_DOUBLES, SWAP_PLACES, UNREFERENCED_COLLISIONS];

export const GROUP_VALIDATORS: readonly GroupValidator<any>[] = [PART_STYLES, PICTURE_CYCLES, REDEFINITIONS, SLOT_KINDS, UNIQUE_NAMES];

export const PASS_SUPPRESSES: Readonly<Record<string, readonly string[]>> = {
  validateMorphs: [...PROJECT_DECIDED_CODES],
};

export const DERIVED_TABLES: readonly DerivedTable<any, any>[] = [
  BREAKPOINTS,
  CALLABLE,
  CHARACTER_ALIAS_TABLE,
  CHARACTER_NAME_OWNERS,
  CLEARS_NO_STREAM,
  CLOSE_MATCH,
  CONTENT_NAMED,
  CUTSCENE_HOLDS_IMAGE,
  ELEMENT_CLOSE_MATCH,
  ELEMENT_LABEL,
  ELEMENT_NAMED,
  ELEMENT_OF_CLASS,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  IMAGE_HOLDERS,
  IMAGE_OWNER,
  KIND_REACHED,
  KNOWN_PROPERTIES,
  LAYER_NAME,
  LAYOUT_LIST,
  LAYOUT_LIST_CYCLE,
  LAYOUT_PATHS,
  LAYOUT_PATHS_TO,
  LAYOUT_VARIANT_CLAIMS,
  LAYOUT_VARIANT_LIMITS,
  LAYOUT_KINDS,
  LAYOUT_NAMED,
  LAYOUTS_LISTING,
  LAYOUTS_REACHED,
  LAYOUTS_SHOWN_WITH,
  LINE_ELEMENT_NAMED,
  LINE_LAYOUT_HOLDS_ELEMENT,
  LINE_NAMES,
  NAME_KINDS,
  PART_HOLDERS,
  PICTURED_CHARACTER,
  PICTURE_LOOK,
  PICTURE_LOOK_FINDINGS,
  PICTURE_OWNERS,
  PICTURE_SPEECH,
  PROPERTY_PATHS,
  RECURSIVE_TYPES,
  REACHED_COMPONENTS,
  RESOLVED_SELECTOR,
  SCENE_DECLARED,
  SCHEMA_SCALAR_TYPES,
  SHOWING_NAMED,
  SPARKLE_ELEMENTS,
  SPARKLE_LAYER_NAMES,
  SPEECH_MORPH,
  STRUCT_ELEMENTS,
  STRUCT_LAYER_NAMES,
  SUBJECT_HOLDS_IMAGE,
  TEXT_FALLBACK,
  TYPES_OF_NAME,
  UNUSED_BUILTIN_COMPONENTS,
  WRITTEN_VALUE_TYPE,
];
