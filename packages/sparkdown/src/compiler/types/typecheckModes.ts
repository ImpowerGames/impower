export const TYPECHECK_MODE_NAMES = ["nonstrict", "strict", "nocheck"] as const;

export type TypecheckModeName = (typeof TYPECHECK_MODE_NAMES)[number];
