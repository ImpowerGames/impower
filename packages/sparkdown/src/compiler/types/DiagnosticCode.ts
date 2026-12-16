export const LOWERING_CODE = "lowering";
export const VALIDATION_CODE = "validation";
export const SYNTAX_ERROR_CODE = "SyntaxError";
export const STORE_VARARGS_CODE = "store-varargs";
export const UNCLOSED_BLOCK_CODE = "unclosed-block";
export const DUPLICATE_NAME_CODE = "duplicate-name";

export const UNRESOLVED_VARIABLE_CODE = "unresolved-variable";
export const UNRESOLVED_PATH_CODE = "unresolved-path";
export const KEYFRAMES_MIXED_CODE = "keyframes-mixed";

export const TOP_LEVEL_STATEMENT_CODE = "top-level-statement";
export const DECLARATION_PLACEMENT_CODE = "declaration-placement";
export const NO_START_SCENE_CODE = "no-start-scene";
export const START_SCENE_PARAMETERS_CODE = "start-scene-parameters";

export const UNRESOLVED_NAME_CODES: ReadonlySet<string> = new Set([UNRESOLVED_VARIABLE_CODE, UNRESOLVED_PATH_CODE]);

export const PLACEMENT_CODES: ReadonlySet<string> = new Set([TOP_LEVEL_STATEMENT_CODE, DECLARATION_PLACEMENT_CODE]);

export const START_SCENE_CODES: ReadonlySet<string> = new Set([NO_START_SCENE_CODE, START_SCENE_PARAMETERS_CODE]);

export interface UnresolvedNameData {
  unresolved: string;
}

export const unresolvedNameOf = (data: unknown): string | undefined => {
  const name = (data as Partial<UnresolvedNameData> | null | undefined)?.unresolved;
  return typeof name === "string" ? name : undefined;
};
